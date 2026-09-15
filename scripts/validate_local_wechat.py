"""Explicit local validation. Emits aggregates, never keys, account IDs or content.

Run from the project root with its virtualenv. This does not import into the app.
The optional PID is a diagnostic convenience; Restart Manager still checks ownership.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3

from lookwechat_collector.live_keys import main_processes, discover_wcdb_keys
from lookwechat_collector.snapshot import read_stable_snapshot
from lookwechat_collector.sqlcipher import decrypt_snapshot
from lookwechat_collector.windows_accounts import active_accounts


def validate_database(path, key):
    result = {'database': path.name, 'decrypted': False}
    try:
        source, wal, capture = read_stable_snapshot(path)
        plain, stats = decrypt_snapshot(source, wal, key)
        result.update(capture)
        result.update(stats)
        result['decrypted'] = True
        if path.name.endswith('_fts.db'):
            import apsw
            conn = apsw.Connection(':memory:')
            calls = [0]

            def unavailable_factory(connection, args):
                def unavailable(*args):
                    calls[0] += 1
                    raise RuntimeError('WeChat search tokenization is not implemented')
                return unavailable

            try:
                conn.register_fts5_tokenizer('MMFtsTokenizer', unavailable_factory)
                conn.deserialize('main', plain)
                conn.execute('PRAGMA query_only=ON')
                tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE '%VIRTUAL TABLE%'")]
                result['physical_tables'] = len(tables)
                result['physical_integrity_ok'] = all(list(conn.execute('PRAGMA integrity_check("' + t.replace('"', '""') + '")')) == [('ok',)] for t in tables)
                result['tokenizer_calls'] = calls[0]
                result['search_semantics_verified'] = False
            finally:
                conn.close()
        else:
            conn = sqlite3.connect(':memory:')
            try:
                conn.deserialize(plain)
                conn.execute('PRAGMA query_only=ON')
                result['integrity_ok'] = conn.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
                if not result['integrity_ok']:
                    return result
                tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")]
                result['tables'] = len(tables)
                result['message_rows'] = 0
                result['named_table_rows'] = {}
                for table in tables:
                    count = conn.execute('SELECT COUNT(*) FROM "' + table.replace('"', '""') + '"').fetchone()[0]
                    if table.startswith('Msg_'):
                        result['message_rows'] += count
                    elif table in ('contact', 'Contact', 'VoiceInfo', 'SnsTimeLine', 'fav_item', 'FavoriteItem', 'SessionTable'):
                        result['named_table_rows'][table] = count
            finally:
                conn.close()
    except Exception as error:
        result['error_type'] = type(error).__name__
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pid', type=int)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    processes = [{'pid': args.pid}] if args.pid else main_processes()
    pids = [p['pid'] for p in processes]
    roots = active_accounts(pids)
    report = {'captured_at': datetime.now(timezone.utc).isoformat(), 'accounts': len(roots), 'databases': []}
    for root in roots:
        paths = list((root / 'db_storage').rglob('*.db'))
        keys = {}
        for pid in pids:
            found, scan = discover_wcdb_keys(pid, paths)
            keys.update(found)
        for path in paths:
            result = validate_database(path, keys[path]) if path in keys else {'database': path.name, 'decrypted': False, 'error_type': 'KeyUnavailable'}
            report['databases'].append(result)
            print(json.dumps(result), flush=True)
    report['database_count'] = len(report['databases'])
    report['decrypted_count'] = sum(r['decrypted'] for r in report['databases'])
    report['message_rows'] = sum(r.get('message_rows', 0) for r in report['databases'])
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({k: v for k, v in report.items() if k != 'databases'}), flush=True)
    return 0 if report['database_count'] and all(r.get('integrity_ok') or r.get('physical_integrity_ok') for r in report['databases']) else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({'ok': False, 'error_type': type(error).__name__}), flush=True)
        raise SystemExit(1) from None
