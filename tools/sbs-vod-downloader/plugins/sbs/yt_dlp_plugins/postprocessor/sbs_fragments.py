"""Bounded fragment scheduling for the bundled yt-dlp 2026.12.12 only.

Use the native downloader for HLS parsing, retries, decryption and remuxing.
Limit its ordered executor's outstanding results, and checkpoint atomically.
"""
import concurrent.futures
import collections
import json
import os
import re
import time

from yt_dlp.postprocessor.common import PostProcessor
from yt_dlp.utils import PostProcessingError, DownloadError
from yt_dlp.version import __version__
import yt_dlp.downloader.fragment as _fragment

__all__ = ['SBSBoundedFragmentsPP']


class _WindowedExecutor(concurrent.futures.ThreadPoolExecutor):
    def map(self, fn, *iterables, timeout=None, chunksize=1, buffersize=None):
        # Let idle workers fetch a few more segments while an earlier one
        # is slow. Worker count still limits the number of HTTP requests.
        workers = min(16, self._max_workers)
        mode = os.environ.get('SBS_PREFETCH')
        window = workers
        if workers > 1 and mode == '2':
            # Keep up to four batches in flight, capped even on a slow disk.
            # The pool still limits actual HTTP requests to the selected -N.
            window = min(32, workers * 4)
        elif workers > 1 and mode == '1':
            window += min(workers, 8)  # 0.4.1 comparison fixture
        if buffersize is not None:
            if buffersize < 1:
                raise ValueError('buffersize must be positive')
            window = min(window, buffersize)
        source, pending = iter(zip(*iterables)), collections.deque()
        deadline = None if timeout is None else time.monotonic() + timeout
        try:
            for _ in range(window):
                args = next(source, None)
                if args is None:
                    break
                pending.append(self.submit(fn, *args))
            while pending:
                future = pending.popleft()
                remaining = None if deadline is None else max(0, deadline - time.monotonic())
                result = future.result(timeout=remaining)
                yield result
                # The consumer appends/deletes this fragment before requesting
                # the next result. A delayed first fragment cannot create an
                # unbounded pile of later fragments or Future objects.
                del result, future
                args = next(source, None)
                if args is not None:
                    pending.append(self.submit(fn, *args))
        finally:
            for future in pending:
                future.cancel()


class _Facade:
    def __init__(self, original, **overrides):
        self._original = original
        self.__dict__.update(overrides)

    def __getattr__(self, name):
        return getattr(self._original, name)


def _write_checkpoint(self, ctx):
    destination = ctx.get('dest_stream')
    if destination is not None and destination.closed:
        # A failing worker can close the shared output while the consumer is
        # appending an earlier result. Keep the last successful checkpoint.
        return
    index = ctx.get('_sbs_committing_index', ctx['fragment_index'])
    if destination is not None and ctx.get('_sbs_expected_bytes') is not None:
        if destination.tell() != ctx['_sbs_expected_bytes']:
            return
    downloader = {'current_fragment': {'index': index}}
    for key in ('extra_state', 'fragment_count'):
        if ctx.get(key) is not None:
            downloader[key] = ctx[key]
    if destination is not None and not destination.closed:
        downloader['sbs_committed_bytes'] = destination.tell()
    elif ctx['fragment_index'] == 0:
        downloader['sbs_committed_bytes'] = 0
    target = self.ytdl_filename(ctx['filename'])
    stream, temporary = self.sanitize_open(target + '.tmp', 'w')
    with stream:
        json.dump({'downloader': downloader}, stream)
    os.replace(temporary, target)


def _recover_tail(self, ctx, original):
    target = self.ytdl_filename(ctx['filename'])
    partial = self.temp_name(ctx['filename'])
    if self.params.get('continuedl', True) and os.path.isfile(target) and os.path.isfile(partial):
        try:
            with open(target, encoding='utf-8') as stream:
                checkpoint = json.load(stream)['downloader']
            offset = checkpoint.get('sbs_committed_bytes')
            if offset is not None:
                if type(offset) is not int or offset < 0 or os.path.getsize(partial) < offset:
                    raise DownloadError('SBS checkpoint/partial file mismatch; partial files were retained')
                # A process can stop after appending bytes but before the atomic
                # checkpoint replacement. Roll back only that uncommitted tail.
                if os.path.getsize(partial) > offset:
                    with open(partial, 'r+b') as stream:
                        stream.truncate(offset)
        except (ValueError, KeyError):
            # Let the native downloader diagnose older/malformed checkpoints.
            pass
    return original(self, ctx)


class SBSBoundedFragmentsPP(PostProcessor):
    def run(self, info):
        if __version__ != '2026.12.12':
            raise PostProcessingError('SBS fragment manager requires the bundled yt-dlp 2026.12.12')
        cls = _fragment.FragmentFD
        if not getattr(cls, '_sbs_bounded', False):
            for name in ('download_and_append_fragments', '_write_ytdl_file', '_prepare_frag_download', '_download_fragment', '_append_fragment'):
                if not hasattr(cls, name):
                    raise PostProcessingError('Unsupported fragment downloader; no unbounded fallback was used')
            _fragment.concurrent = _Facade(concurrent, futures=_Facade(
                concurrent.futures, ThreadPoolExecutor=_WindowedExecutor))
            original_prepare = cls._prepare_frag_download
            original_download = cls._download_fragment
            original_append = cls._append_fragment
            def prepare(self, ctx):
                result = _recover_tail(self, ctx, original_prepare)
                ctx['_sbs_bytes'] = 0
                ctx['_sbs_last_report'] = time.monotonic()
                self.to_screen('[SBS_COMMIT] 0')
                return result

            cls._prepare_frag_download = prepare
            def download(self, ctx, *args, **kwargs):
                # ctx.copy() can inherit a previous consumer filename. Never
                # treat that stale name as the result of a failed new request.
                ctx.pop('fragment_filename_sanitized', None)
                return original_download(self, ctx, *args, **kwargs)
            def append(self, ctx, content):
                # Progress callbacks from other workers may change the shared
                # fragment_index. The appended filename identifies the actual
                # ordered fragment; checkpoint that index and its byte offset.
                match = re.search(r'-Frag(\d+)$', ctx.get('fragment_filename_sanitized', ''))
                if not match:
                    raise DownloadError('SBS fragment identity missing; partial files were retained')
                ctx['_sbs_committing_index'] = int(match.group(1))
                stream = ctx['dest_stream']
                if not stream.closed:
                    ctx['_sbs_expected_bytes'] = stream.tell() + len(content)
                try:
                    result = original_append(self, ctx, content)
                    if not stream.closed and stream.tell() == ctx.get('_sbs_expected_bytes'):
                        ctx['_sbs_bytes'] += len(content)
                        now = time.monotonic()
                        if now - ctx['_sbs_last_report'] >= 1:
                            self.to_screen('[SBS_COMMIT] %d' % ctx['_sbs_bytes'])
                            ctx['_sbs_last_report'] = now
                    return result
                finally:
                    ctx.pop('_sbs_committing_index', None)
                    ctx.pop('_sbs_expected_bytes', None)
            cls._download_fragment = download
            cls._append_fragment = append
            cls._write_ytdl_file = _write_checkpoint
            cls._sbs_bounded = True
        self.to_screen('Bounded ordered fragments with atomic resume checkpoints')
        return [], info
