"""Authenticated SQLCipher 4 snapshots. No source writes or secret logging."""
import hashlib
import hmac
import struct

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from .live_keys import hmac_key

PAGE_SIZE = 4096


def decrypt_page(page, number, key, salt):
    if len(page) != PAGE_SIZE or len(key) != 32 or len(salt) != 16 or number < 1:
        raise ValueError('Invalid encrypted page parameters')
    if not any(page):
        return page  # Unallocated zero pages have no SQLCipher MAC.
    start = 16 if number == 1 else 0
    expected = hmac.new(hmac_key(key, salt), page[start:4032] + struct.pack('<I', number), hashlib.sha512).digest()
    if not hmac.compare_digest(expected, page[4032:]):
        raise ValueError('Encrypted page authentication failed')
    cipher = Cipher(algorithms.AES(key), modes.CBC(page[4016:4032])).decryptor()
    plain = cipher.update(page[start:4016]) + cipher.finalize()
    return (b'SQLite format 3\0' if number == 1 else b'') + plain + bytes(80)


def wal_checksum(data, state=(0, 0), endian='<'):
    if len(data) % 8:
        raise ValueError('Invalid WAL checksum block')
    a, b = state
    for x, y in struct.iter_unpack(endian + 'II', data):
        a = (a + x + b) & 0xffffffff
        b = (b + y + a) & 0xffffffff
    return a, b


def committed_wal(wal):
    """Validate SQLite WAL checksums and return only the last committed prefix.

    Old generation / torn tail terminates scanning as in SQLite recovery.
    """
    if not wal:
        return {}, None, {'valid_frames': 0, 'committed_frames': 0, 'tail_bytes': 0}
    if len(wal) < 32:
        raise ValueError('Truncated WAL header')
    magic, version, size = struct.unpack_from('>III', wal)
    if magic not in (0x377f0682, 0x377f0683) or version != 3007000 or size != PAGE_SIZE:
        raise ValueError('Unsupported WAL header')
    endian = '<' if magic == 0x377f0682 else '>'
    checksum = wal_checksum(wal[:24], endian=endian)
    if checksum != struct.unpack_from('>II', wal, 24):
        raise ValueError('Invalid WAL header checksum')
    salt = wal[16:24]
    frames = []
    committed = 0
    database_pages = None
    offset = 32
    while offset + 24 + PAGE_SIZE <= len(wal):
        header = wal[offset:offset+24]
        page = wal[offset+24:offset+24+PAGE_SIZE]
        number, commit_size = struct.unpack_from('>II', header)
        if header[8:16] != salt or not number:
            break
        next_checksum = wal_checksum(header[:8] + page, checksum, endian)
        if next_checksum != struct.unpack_from('>II', header, 16):
            break
        checksum = next_checksum
        frames.append((number, page))
        offset += 24 + PAGE_SIZE
        if commit_size:
            committed = len(frames)
            database_pages = commit_size
    pages = dict(frames[:committed])
    return pages, database_pages, {'valid_frames': len(frames), 'committed_frames': committed,
                                 'tail_bytes': len(wal) - offset}


class PageCache:
    """Bounded authenticated plaintext cache, owned by one in-memory session/file."""
    def __init__(self, max_pages=16384):
        self.identity = None
        self.pages = {}
        self.max_pages = max_pages

    def decode(self, page, number, key, salt):
        identity = (key, salt)
        if self.identity != identity:
            self.pages.clear()
            self.identity = identity
        digest = hashlib.sha256(page).digest()
        previous = self.pages.get(number)
        if previous and previous[0] == digest:
            return previous[1]
        plain = decrypt_page(page, number, key, salt)
        if number <= self.max_pages:
            self.pages[number] = (digest, plain)
        return plain


def decrypt_snapshot(database, wal, key, cache=None):
    if not database or len(database) % PAGE_SIZE:
        raise ValueError('Invalid database size')
    frames, committed_size, report = committed_wal(wal)
    salt = database[:16]
    base_size = len(database) // PAGE_SIZE
    total = base_size if committed_size is None else committed_size
    if total < 1 or total > base_size + len(frames):
        raise ValueError('Incomplete committed database')
    output = bytearray()
    for number in range(1, total + 1):
        page = frames.get(number, database[(number-1)*PAGE_SIZE:number*PAGE_SIZE])
        output.extend(cache.decode(page, number, key, salt) if cache else decrypt_page(page, number, key, salt))
    if output[:16] != b'SQLite format 3\0' or output[20] != 80:
        raise ValueError('Invalid decrypted SQLite header')
    # WAL is already incorporated. In-memory SQLite reads the standalone image.
    output[18:20] = b'\x01\x01'
    return output, {**report, 'pages': total}
