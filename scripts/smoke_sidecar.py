"""Exercise the packaged sidecar with authored fixtures; never read live messages."""
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
binary = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "src-tauri/binaries/lookwechat-collector-x86_64-pc-windows-msvc.exe"
for method in ["import_file", "probe"]:
    request = dict(protocol_version=1, id="packaged-smoke", method=method, path=str(root / "fixtures/demo.json"))
    completed = subprocess.run([str(binary)], input=json.dumps(request).encode(), capture_output=True, timeout=45, check=True)
    response = json.loads(completed.stdout)
    assert response["id"] == request["id"] and response["ok"], response.get("error")
    if method == "import_file":
        assert len(response["result"][0]["records"]) == 6
        assert response["result"][0]["source"] == "demo"
        print("Packaged collector: imported 6 authored fixture records")
    else:
        assert response["result"]["live_supported"] is False
        print("Packaged collector: version probe works; live collection remains disabled")
