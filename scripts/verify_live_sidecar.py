"""Read-only packaged watch acceptance; output contains aggregate timings only.

ACKs acknowledge receipt in this isolated diagnostic, never persisted progress.
The real application remains the only writer of records and cursors.
"""
import json
import os
from pathlib import Path
import queue
import sqlite3
import subprocess
import threading
import time

root = Path(__file__).resolve().parents[1]
database = Path(os.environ['APPDATA']) / 'local.lookwechat.desktop/lookwechat.sqlite3'
with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True) as connection:
    cursors = {f'{account}|{stream}': position for account, stream, position in
               connection.execute("SELECT account_id,stream_id,MAX(position) FROM cursors WHERE source IN ('wechat','wechat:watch') GROUP BY account_id,stream_id")}
binary = root / 'src-tauri/binaries/lookwechat-collector-x86_64-pc-windows-msvc.exe'
process = subprocess.Popen([str(binary)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, creationflags=0x08000000)
received = queue.Queue()
def read():
    for line in process.stdout:
        received.put(line)
    received.put(None)
threading.Thread(target=read, daemon=True).start()
def send(data):
    process.stdin.write((json.dumps(data) + '\n').encode())
    process.stdin.flush()
started = time.monotonic()
send(dict(protocol_version=2, id='watch-acceptance', method='watch_live',
          cursors=cursors, duration_seconds=30))
seq = 0
records = 0
cycles = []
try:
    while len(cycles) < 2:
        line = received.get(timeout=max(1, 180 - (time.monotonic() - started)))
        if not line:
            raise RuntimeError('Packaged watch stopped before ready')
        event = json.loads(line)
        seq += 1
        if (event.get('protocol_version'), event.get('id'), event.get('seq')) != (2, 'watch-acceptance', seq):
            raise RuntimeError('Invalid watch protocol sequence')
        if event['event'] == 'batch':
            records += len(event['result']['records'])
            send(dict(protocol_version=2, id='watch-acceptance', seq=seq, ok=True))
        elif event['event'] == 'status' and event['result']['state'] == 'watching':
            cycles.append(event['result']['cycle_ms'])
        elif event['event'] in ('error', 'end'):
            raise RuntimeError('Packaged watch did not remain available')
    print(json.dumps(dict(packaged=True, elapsed_ms=round((time.monotonic()-started)*1000),
                          received_records=records, cycle_ms=cycles)))
finally:
    process.stdin.close()
    process.terminate()
    process.wait(timeout=10)
