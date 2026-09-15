"""Capture read-only, quiescent database/WAL snapshots for explicit validation.

This is not a continuous backup protocol: an active source causes a retry/failure.
"""
from pathlib import Path
import struct
from .sqlcipher import committed_wal, wal_checksum


def read_stable_snapshot(path, attempts=3):
    path = Path(path)
    if not 1 <= attempts <= 5:
        raise ValueError('Invalid snapshot retry limit')
    wal_path, shm_path = Path(str(path) + '-wal'), Path(str(path) + '-shm')

    def read():
        database = path.read_bytes()
        wal = wal_path.read_bytes() if wal_path.exists() else b''
        if shm_path.exists():
            with shm_path.open('rb') as file:
                shm = file.read(96)
        else:
            shm = b''
        return database, wal, shm

    for _ in range(attempts):
        first, second = read(), read()
        if first != second:
            continue
        database, wal, shm = second
        _, _, report = committed_wal(wal)
        if shm:
            if len(shm) != 96 or shm[:48] != shm[48:]:
                continue
            if wal_checksum(shm[:40]) != struct.unpack_from('<II', shm, 40):
                continue
            version, = struct.unpack_from('<I', shm)
            frame_count, = struct.unpack_from('<I', shm, 16)
            if version != 3007000 or shm[12] != 1:
                continue
            if frame_count != report['committed_frames']:
                continue
            if frame_count and (not wal or shm[32:40] != wal[16:24]):
                continue
        return database, wal, {'double_read_stable': True, 'wal_index_checked': bool(shm),
                               'wal_index_frames': report['committed_frames'] if shm else None}
    raise ValueError('Could not capture a stable current database snapshot')
