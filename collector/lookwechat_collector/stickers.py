"""Read-only sticker recovery. Only the host persists the resulting images."""
import base64
import hashlib
import re
import sqlite3
import time
from pathlib import Path
from contextlib import closing
from urllib.parse import urlsplit, urlunsplit, urljoin
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request
from urllib.error import HTTPError
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from .live_import import content_text, xml_root

STICKER_HOSTS = {'wxapp.tc.qq.com', 'vweixinf.tc.qq.com', 'mmbiz.qpic.cn', 'snsvideo.c2c.wechat.com'}
MAX_BYTES = 14_000_000

def read_sticker(request):
    from .live_keys import main_processes
    from .windows_accounts import mapped_accounts
    from .records import CollectorError
    from .visuals import visual_key
    roots = mapped_accounts([p['pid'] for p in main_processes()])
    if len(roots) != 1 or roots[0].name != request.get('account_id'):
        raise CollectorError('ACCOUNT_UNAVAILABLE', '请登录此内容对应的电脑微信账号')
    raw = request.get('content')
    if isinstance(raw, dict):
        raw = base64.b64decode(raw.get('base64', ''), validate=True)
    item = sticker_metadata(content_text(raw))
    if not item:
        raise CollectorError('ASSET_MISSING', '这条表情没有可验证的来源')
    locator = 'sticker/' + item['md5'].lower()
    try:
        picture = fetch_sticker(item)
    except Exception:
        raise CollectorError('ASSET_UNAVAILABLE', '表情源暂不可达或已失效') from None
    return {**picture, 'key':visual_key(roots[0].name, locator), 'account_id':roots[0].name,
            'locator':locator, 'signature':'sticker-v1:' + item['md5'].lower(), 'status':'ready'}

def sticker_url(value, source_http=False):
    p = urlsplit(value)
    if p.scheme not in ('http', 'https') or p.hostname not in STICKER_HOSTS or p.username or p.password or p.port not in (None, 80, 443):
        raise ValueError('Sticker origin not permitted')
    # Some historical vweixinf URLs are served only over HTTP (its TLS certificate
    # does not cover this hostname). Use only the protocol recorded by WeChat;
    # never disable TLS verification or downgrade an HTTPS source/redirect.
    scheme = 'http' if source_http and p.scheme == 'http' and p.hostname == 'vweixinf.tc.qq.com' else 'https'
    return urlunsplit((scheme, p.hostname, p.path, p.query, ''))

def sticker_metadata(text):
    root = xml_root(text)
    emoji = root.find('.//emoji') if root is not None else None
    if emoji is None or not re.fullmatch('[0-9a-fA-F]{32}', emoji.get('md5', '')):
        return None
    return {key: emoji.get(key, '') for key in ('md5', 'aeskey', 'cdnurl', 'encrypturl')}

def library_stickers(path, account):
    """Use the host's committed library as a recovery queue, scoped to the active account."""
    if not path:
        return {}
    result = {}
    with closing(sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=3)) as connection:
        connection.execute('PRAGMA query_only=ON')
        rows = connection.execute("SELECT json_extract(payload,'$.details.raw.message_content') FROM records WHERE source='wechat' AND account_id=? AND json_extract(payload,'$.details.message_type')='sticker' ORDER BY occurred_at DESC", (account,))
        import json
        for (raw,) in rows:
            try:
                if isinstance(raw, str) and raw.startswith('{'):
                    raw = base64.b64decode(json.loads(raw)['base64'], validate=True)
                item = sticker_metadata(content_text(raw))
                if item and item['md5'].lower() not in result:
                    result[item['md5'].lower()] = item
            except (ValueError, KeyError, TypeError):
                continue
    return result

def repair_sticker_metadata(request, account, emit, acknowledge):
    """Upgrade committed historical sticker references without a second source scan.

    Preserve every stored field, raw value and record identity; the Rust host applies
    the batches. This runs after full sync, so it cannot replace a concurrent full import.
    """
    if not request.get('library_path'):
        return
    import json
    batches = {}
    with closing(sqlite3.connect(Path(request['library_path']).resolve().as_uri()+'?mode=ro',uri=True,timeout=3)) as connection:
        connection.execute('PRAGMA query_only=ON')
        rows = connection.execute("SELECT stream_id,payload FROM records WHERE source='wechat' AND account_id=? AND json_extract(payload,'$.details.message_type')='sticker' AND json_extract(payload,'$.details.sticker_md5') IS NULL",(account,))
        for stream, payload in rows:
            record = json.loads(payload)
            raw = record.get('details', {}).get('raw', {}).get('message_content')
            try:
                if isinstance(raw, dict):
                    raw = base64.b64decode(raw.get('base64',''),validate=True)
                item = sticker_metadata(content_text(raw))
                if not item:
                    continue
            except (ValueError, TypeError):
                continue
            record['details']['sticker_md5'] = item['md5'].lower()
            batches.setdefault(stream, []).append(record)
    # Close the read snapshot before ACK transactions, keeping the WAL bounded.
    for stream, records in batches.items():
        for offset in range(0,len(records),100):
            acknowledge(emit('batch',dict(schema_version=1,source='wechat',account_id=account,stream_id=stream,records=records[offset:offset+100])))

def verified_picture(data, item):
    from .visuals import decode_picture
    expected = item['md5'].lower()
    def check(plain):
        if hashlib.md5(plain).hexdigest() != expected:
            raise ValueError('Sticker identity mismatch')
        return decode_picture(plain)
    if hashlib.md5(data).hexdigest() == expected:
        return check(data)
    key = item.get('aeskey', '')
    if re.fullmatch('[0-9a-fA-F]{32}', key) and len(data) % 16 == 0:
        for mode in (modes.ECB(), modes.CBC(bytes(16))):
            decryptor = Cipher(algorithms.AES(bytes.fromhex(key)), mode).decryptor()
            plain = decryptor.update(data) + decryptor.finalize()
            pad = plain[-1] if plain else 0
            if 1 <= pad <= 16 and plain[-pad:] == bytes([pad]) * pad:
                plain = plain[:-pad]
            if hashlib.md5(plain).hexdigest() == expected:
                return check(plain)
    raise ValueError('Sticker identity mismatch')

def fetch_sticker(item):
    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None
    opener = build_opener(NoRedirect, ProxyHandler({}))
    for field in ('cdnurl', 'encrypturl'):
        try:
            url = sticker_url(item.get(field, ''), source_http=True)
            for _ in range(3):
                try:
                    with opener.open(Request(url, headers={'User-Agent': 'MicroMessenger'}), timeout=6) as response:
                        data = response.read(MAX_BYTES + 1)
                    if len(data) > MAX_BYTES:
                        raise ValueError('Sticker too large')
                    return verified_picture(data, item)
                except HTTPError as error:
                    if error.code not in (301, 302, 303, 307, 308):
                        raise
                    target = urljoin(url, error.headers.get('Location', ''))
                    url = sticker_url(target, source_http=url.startswith('http://'))
        except Exception:
            continue
    raise ValueError('Sticker source unavailable')

def restore_stickers(request, root, known, asset, emit):
    from concurrent.futures import ThreadPoolExecutor, as_completed
    from .visuals import visual_key
    sources = library_stickers(request.get('library_path'), root.name)
    pending = []
    now = time.time()
    for md5, item in sources.items():
        locator = 'sticker/' + md5
        signature = 'sticker-v1:' + md5
        cached = known.get(visual_key(root.name, locator), '')
        if cached == signature:
            continue
        if cached.startswith('retry-until:'):
            try:
                if float(cached.split(':', 1)[1]) > now:
                    continue
            except ValueError:
                pass
        pending.append((locator, signature, item))
    # Bounded rounds leave time for ordinary photos; later rounds continue the queue.
    start = time.monotonic()
    restored = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for offset in range(0, len(pending), 4):
            if time.monotonic() - start > 75:
                break
            futures = {pool.submit(fetch_sticker, item): (locator, signature) for locator, signature, item in pending[offset:offset+4]}
            for future in as_completed(futures):
                locator, signature = futures[future]
                try:
                    picture = future.result()
                except Exception:
                    asset(locator, signature, error='表情源暂不可达或已失效', retry_after=int(time.time()) + 1800)
                else:
                    asset(locator, signature, picture)
                    restored += 1
                emit('status', dict(state='reading', message=f'正在恢复表情 · 本轮 {restored} 项可查看', scanned=restored, unavailable=0))
