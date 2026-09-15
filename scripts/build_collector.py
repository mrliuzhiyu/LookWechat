"""Build an isolated Python sidecar for the current Rust target, without shell interpolation."""
from pathlib import Path
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
rustc = subprocess.check_output(["rustc", "-vV"], text=True)
target = next(line.split(": ", 1)[1] for line in rustc.splitlines() if line.startswith("host:"))
build = root / "collector" / ".build" / "onedir"
subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--onedir", "--console",
    "--name", "lookwechat-collector", "--paths", str(root / "collector"),
    "--distpath", str(build / "dist"), "--workpath", str(build / "work"),
    "--specpath", str(build), str(root / "collector/entry.py")], check=True)
ext = ".exe" if sys.platform == "win32" else ""
destination = root / "src-tauri/binaries"
destination.mkdir(parents=True, exist_ok=True)
bundle = build / "dist" / "lookwechat-collector"
shutil.copytree(bundle / "_internal", destination / "_internal", dirs_exist_ok=True)
shutil.copy2(bundle / f"lookwechat-collector{ext}", destination / f"lookwechat-collector-{target}{ext}")
print(f"Sidecar ready: {target}")
