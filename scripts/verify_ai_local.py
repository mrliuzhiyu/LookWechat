"""Read-only local AI query acceptance; output contains aggregate metrics only."""
import json
import os
from pathlib import Path
import subprocess
import sys


def main():
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root / "collector"))
    from lookwechat_collector.protocol import dispatch

    try:
        account = dispatch({"protocol_version": 1, "method": "active_account"})
    except Exception:
        print(json.dumps({"account_confirmed": False, "probe": "unavailable"}))
        return 1
    library = Path(os.environ["APPDATA"]) / "local.lookwechat.desktop" / "lookwechat.sqlite3"
    executable = root / "target/debug/examples/agent_read_probe.exe"
    if not library.is_file() or not executable.is_file():
        print(json.dumps({"account_confirmed": True, "probe": "library_or_binary_unavailable"}))
        return 1
    result = subprocess.run(
        [str(executable)],
        input=json.dumps({**account, "library_path": str(library)}),
        capture_output=True, encoding="utf-8", timeout=120,
        creationflags=0x08000000, check=False,
    )
    if result.returncode:
        print(json.dumps({"account_confirmed": True, "probe": "failed"}))
        return 1
    metrics = json.loads(result.stdout)
    # Allowlist output even if the probe changes later.
    allowed = ("read_only", "account_scoped", "total_records", "sample_records",
               "conversation_page", "more_conversations", "conversation_ms", "query_ms")
    print(json.dumps({"account_confirmed": True, **{key: metrics.get(key) for key in allowed}}))
    return 0


if __name__ == "__main__":
    try:
        result = main()
    except Exception:
        print(json.dumps({"probe": "failed", "details": "suppressed"}))
        result = 1
    raise SystemExit(result)
