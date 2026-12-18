const path=require('node:path');
const API='https://odkmedia.io/odx/api/v3';
const {text}=require('./title-text.cjs');
function cleanName(s){let value=text(s)
 .replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/\s+/g,' ').replace(/[. ]+$/g,'').trim();
 if(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value))value='_'+value;
 return value||'제목 없음';
}
function episodeFileName(ep) {
  const date=String(ep.date || '').match(/^(\d{4})[-.](\d{2})[-.](\d{2})/);
  return cleanName(ep.title)+(date?` (${date[1]}.${date[2]}.${date[3]})`:'');
}

function downloadArgs(url, file, ffmpeg, concurrent=8) {
  const count=Math.min(8,Math.max(1,Math.floor(Number(concurrent)||8)));
  return ['--ignore-config', '--proxy=', '--no-playlist', '--downloader', 'm3u8:native', '-N',String(count),
    '--no-plugin-dirs','--plugin-dirs',path.join(__dirname,'plugins'),'--use-postprocessor','ODKBoundedFragments:when=before_dl',
    '--socket-timeout','20','--fragment-retries','10','--retry-sleep','fragment:exp=1:5',
    '--abort-on-unavailable-fragments','--no-keep-fragments', '--retries', '3', '--continue', '--newline', '--no-colors', '--progress-delta', '1',
    '--progress-template', 'download:PROGRESS %(progress._percent_str)s | %(progress._speed_str)s | ETA %(progress._eta_str)s',
    '--ffmpeg-location', path.dirname(ffmpeg), '--remux-video', 'mp4', '--output', file, url];
}
module.exports={cleanName,episodeFileName,downloadArgs,...require("./api.cjs")};
