import hashlib
import hmac
import struct
import unittest

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from lookwechat_collector.sqlcipher import decrypt_page, decrypt_snapshot, committed_wal, wal_checksum
from lookwechat_collector.media_crypto import decrypt_dat_v2

KEY = bytes(range(32))
SALT = bytes(range(16))


def encrypt_page(plain, number):
    start = 16 if number == 1 else 0
    iv = bytes([number]) * 16
    enc = Cipher(algorithms.AES(KEY), modes.CBC(iv)).encryptor()
    body = (SALT if number == 1 else b'') + enc.update(plain[start:4016]) + enc.finalize() + iv
    mac_key = hashlib.pbkdf2_hmac('sha512', KEY, bytes(b ^ 0x3a for b in SALT), 2, 32)
    return body + hmac.new(mac_key, body[start:] + struct.pack('<I', number), 'sha512').digest()


def authored_page(number):
    result = bytearray((i * 13 + number) % 256 for i in range(4096))
    result[4016:] = bytes(80)
    if number == 1:
        result[:16] = b'SQLite format 3\0'
        result[18:20] = b'\x01\x01'
        result[20] = 80
    return bytes(result)


def make_wal(frames, endian='<'):
    salt = b'wal-test'
    header = struct.pack('>IIII', 0x377f0682 if endian == '<' else 0x377f0683, 3007000, 4096, 1) + salt
    checksum = wal_checksum(header, endian=endian)
    output = header + struct.pack('>II', *checksum)
    for number, commit, page in frames:
        prefix = struct.pack('>II', number, commit)
        checksum = wal_checksum(prefix + page, checksum, endian)
        output += prefix + salt + struct.pack('>II', *checksum) + page
    return output


class CryptoTests(unittest.TestCase):
    def test_authenticated_page_roundtrip_and_corruption(self):
        for number in (1, 2):
            plain = authored_page(number)
            encrypted = encrypt_page(plain, number)
            self.assertEqual(decrypt_page(encrypted, number, KEY, SALT), plain)
            for changed in (encrypted[:-1], encrypted[:100] + bytes([encrypted[100] ^ 1]) + encrypted[101:]):
                with self.assertRaises(ValueError):
                    decrypt_page(changed, number, KEY, SALT)
            with self.assertRaises(ValueError):
                decrypt_page(encrypted, number, bytes(32), SALT)
            with self.assertRaises(ValueError):
                decrypt_page(encrypted, number + 1, KEY, SALT)

    def test_wal_ignores_uncommitted_tail_and_applies_last_committed_page(self):
        database = encrypt_page(authored_page(1), 1) + encrypt_page(authored_page(2), 2)
        committed = bytearray(authored_page(2)); committed[100] = 99
        pending = bytearray(committed); pending[100] = 100
        wal = make_wal([(2, 2, encrypt_page(committed, 2)), (2, 0, encrypt_page(pending, 2))])
        plain, report = decrypt_snapshot(database, wal, KEY)
        self.assertEqual(plain[4096:], committed)
        self.assertEqual(report['committed_frames'], 1)
        self.assertEqual(report['valid_frames'], 2)

    def test_wal_rejects_bad_header_and_stops_at_old_or_torn_frames(self):
        page = encrypt_page(authored_page(1), 1)
        for endian in ('<', '>'):
            wal = make_wal([(1, 1, page), (1, 1, page)], endian)
            damaged = bytearray(wal); damaged[32 + 4120 + 8] ^= 1
            pages, size, report = committed_wal(damaged)
            self.assertEqual((size, report['committed_frames']), (1, 1))
            self.assertEqual(pages[1], page)
            self.assertEqual(committed_wal(wal[:-1])[2]['committed_frames'], 1)
            damaged = bytearray(wal); damaged[32 + 4120 + 99] ^= 1
            self.assertEqual(committed_wal(damaged)[2]['committed_frames'], 1)
            damaged = bytearray(wal); damaged[24] ^= 1
            with self.assertRaises(ValueError): committed_wal(damaged)

    def test_wal_truncate_database_and_reject_missing_page(self):
        first = encrypt_page(authored_page(1), 1)
        second = encrypt_page(authored_page(2), 2)
        plain, _ = decrypt_snapshot(first + second, make_wal([(1, 1, first)]), KEY)
        self.assertEqual(len(plain), 4096)
        with self.assertRaises(ValueError):
            decrypt_snapshot(first, make_wal([(1, 3, first)]), KEY)

    def test_dat_lengths_padding_empty_xor_and_segments(self):
        key = b'artificial-key16'
        for aes_size in (0, 1, 16, 31, 100):
            for tail in (b'', b'tail bytes'):
                plain = bytes(range(aes_size))
                pad = 16 - aes_size % 16
                enc = Cipher(algorithms.AES(key), modes.ECB()).encryptor()
                body = enc.update(plain + bytes([pad]) * pad) + enc.finalize()
                data = b'\x07\x08V2\x08\x07' + struct.pack('<II', aes_size, len(tail)) + b'\0' + body + b'middle' + bytes(b ^ 42 for b in tail)
                self.assertEqual(decrypt_dat_v2(data, key, 42), plain + b'middle' + tail)
                with self.assertRaises(ValueError): decrypt_dat_v2(data, bytes(16), 42)
                with self.assertRaises(ValueError): decrypt_dat_v2(data[:20], key, 42)
                malformed = data[:10] + struct.pack('<I', len(data)) + data[14:]
                with self.assertRaises(ValueError): decrypt_dat_v2(malformed, key, 42)

    def test_checksum_known_vector(self):
        self.assertEqual(wal_checksum(struct.pack('<IIII', 1, 2, 3, 4)), (7, 14))


if __name__ == '__main__':
    unittest.main()
