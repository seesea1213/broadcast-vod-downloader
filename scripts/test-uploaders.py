"""Use isolated profiles and subprocesses so identically named modules cannot mix."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile

base = Path(__file__).resolve().parents[1] / "tools"
parser = argparse.ArgumentParser()
parser.add_argument("--require-client", action="store_true", help="Fail if the File7 mock tests cannot run")
parser.add_argument("--station", choices=("mbc", "sbs", "ebs"), help="Run a single uploader")
args = parser.parse_args()
failed = False
for station in ([args.station] if args.station else ("mbc", "sbs", "ebs")):
    root = base / (station + "-year-uploader")
    print(f"\n=== {station.upper()} uploader ===", flush=True)
    if args.require_client and not any(p.is_file() for p in (root / 'client.zip', root / 'out/client.zip')):
        sys.exit(f"{station}: run build.py --client-only with the supported H-DISK client first")
    with tempfile.TemporaryDirectory(prefix=station + "-offline-") as temp:
        env = dict(os.environ, APPDATA=temp, LOCALAPPDATA=temp)
        result = subprocess.run(
            [sys.executable, "-I", "-B", "-X", "utf8", "-m", "unittest", "discover", "-s", ".", "-p", "test_local.py", "-v"],
            cwd=root, env=env, check=False,
        )
        failed |= result.returncode != 0
sys.exit(int(failed))
