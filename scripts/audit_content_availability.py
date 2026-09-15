"""Read-only active-account audit. Never emit names, identifiers, content or URLs."""
import collections
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'collector'))
from lookwechat_collector.live_keys import main_processes
from lookwechat_collector.windows_accounts import mapped_accounts
from lookwechat_collector.live_assets import checked_path

roots = mapped_accounts([p['pid'] for p in main_processes()])
report = {'active_accounts': len(roots), 'scope': 'committed_local_library'}
if len(roots) != 1:
    (Path(__file__).resolve().parents[1] / 'artifacts/content-availability-20260914.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report))
    sys.exit(0)
root = roots[0]
directory = Path(os.environ['APPDATA']) / 'local.lookwechat.desktop'
counts = collections.defaultdict(collections.Counter)
forward = collections.Counter()
cache = {}
def exists(path):
    key = str(path)
    if key not in cache:
        cache[key] = Path(path).is_file()
    return cache[key]
def original(attachments):
    for a in attachments:
        try:
            checked_path(root, a.get('locator'))
            return True
        except Exception:
            pass
    return False
def children(items):
    for item in items:
        kind = item.get('kind', 'other')
        if kind in ('file', 'video', 'audio', 'image'):
            forward[kind + '_items'] += 1
            forward[kind + '_with_original'] += original(item.get('attachments') or [])
        if item.get('items'):
            children(item['items'])

with sqlite3.connect((directory / 'lookwechat.sqlite3').as_uri() + '?mode=ro', uri=True) as connection:
    connection.execute('PRAGMA query_only=ON')
    connection.execute('BEGIN')
    visuals = {}
    for locator, payload in connection.execute('SELECT locator,payload FROM visuals WHERE account_id=?', (root.name,)):
        v = json.loads(payload)
        visuals[locator] = v
    for record_id, payload in connection.execute("SELECT id,payload FROM records WHERE account_id=? AND source='wechat'", (root.name,)):
        row = json.loads(payload)
        details = row.get('details') or {}
        kind = 'sticker' if details.get('message_type') == 'sticker' else row['kind']
        if kind not in ('image', 'sticker', 'video', 'audio', 'file', 'link', 'other'):
            continue
        count = counts[kind]
        count['records'] += 1
        attachments = details.get('attachments') or []
        if kind in ('file', 'image', 'video', 'audio'):
            count['with_existing_original'] += original(attachments)
        if kind in ('image', 'sticker'):
            locators = [a['locator'] for a in attachments if isinstance(a.get('locator'), str)]
            if details.get('sticker_md5'):
                locators.append('sticker/' + details['sticker_md5'])
            ready = [visuals[loc] for loc in locators if loc in visuals and visuals[loc].get('status') == 'ready']
            valid = [v for v in ready if v.get('preview_path') and exists(v['preview_path'])]
            count['with_existing_preview'] += bool(valid)
            count['only_thumbnail'] += bool(valid) and all(v.get('thumbnail') for v in valid)
            count['ready_but_missing_preview'] += bool(ready) and not valid
        if kind in ('audio', 'video'):
            key = 'media-v1-' + hashlib.sha256((record_id + ':[]').encode()).hexdigest()
            try:
                meta = json.loads((directory / 'assets' / (key + '.json')).read_text(encoding='utf-8'))
                extension = meta.get('extension')
                if extension in ('wav', 'mp4'):
                    path = directory / 'assets' / (key + '.' + extension)
                    count['with_playback_cache'] += exists(path) and path.stat().st_size == meta.get('size', -1)
            except (OSError, ValueError):
                pass
        if kind == 'link':
            count['without_http_url'] += not str(row.get('url') or '').startswith(('https://', 'http://'))
        rich = details.get('rich') or {}
        if rich.get('type') == 'forward':
            children(rich.get('items') or [])
report['kinds'] = {kind: dict(count) for kind, count in counts.items()}
report['forwarded'] = dict(forward)
output = Path(__file__).resolve().parents[1] / 'artifacts/content-availability-20260914.json'
output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(report, ensure_ascii=True))
