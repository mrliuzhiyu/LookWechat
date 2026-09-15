"""Local WeChat DAT decoding; padding and lengths are strictly checked.

DAT has no authentication tag. A decoded output still requires format validation.
"""
import struct
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes


def decrypt_dat_v2(data, key, xor_key):
    if len(data) < 31 or data[:6] != b'\x07\x08V2\x08\x07':
        raise ValueError('Unsupported or truncated DAT')
    if len(key) != 16 or not 0 <= xor_key <= 255:
        raise ValueError('Invalid DAT key parameters')
    aes_size, xor_size = struct.unpack_from('<II', data, 6)
    cipher_size = (aes_size // 16 + 1) * 16
    boundary = 15 + cipher_size
    if boundary > len(data) or xor_size > len(data) - boundary:
        raise ValueError('Invalid DAT segment lengths')
    decryptor = Cipher(algorithms.AES(key), modes.ECB()).decryptor()
    decrypted = decryptor.update(data[15:boundary]) + decryptor.finalize()
    padding = 16 - aes_size % 16
    if decrypted[-padding:] != bytes([padding]) * padding:
        raise ValueError('DAT padding validation failed')
    split = len(data) - xor_size
    return decrypted[:-padding] + data[boundary:split] + bytes(b ^ xor_key for b in data[split:])


def wxgf_hevc_stream(data):
    """Locate a base-layer VPS/SPS/PPS sequence, ignoring lookalike container bytes.

    Returns a decoder input, not a guarantee that all animation frames are present.
    """
    if not data.startswith(b'wxgf'):
        raise ValueError('Unsupported image container')
    marker = b'\x00\x00\x00\x01'
    offset = data.find(marker + b'\x40\x01')
    while offset >= 0:
        sps = data.find(marker + b'\x42\x01', offset + 6)
        pps = data.find(marker + b'\x44\x01', sps + 6) if sps >= 0 else -1
        if 0 < sps - offset < 65536 and 0 < pps - sps < 65536:
            return data[offset:]
        offset = data.find(marker + b'\x40\x01', offset + 6)
    raise ValueError('No supported HEVC parameter sequence')
