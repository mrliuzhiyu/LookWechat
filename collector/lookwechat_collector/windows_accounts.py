"""Identify accounts whose databases are used by the selected WeChat processes."""
import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
import sys
import uuid


def account_for_mapping(filename, candidates):
    mapped = filename.casefold()
    if not mapped.endswith(('.db', '.db-shm', '.db-wal')):
        return None
    return next((root for prefix, root in candidates.items()
                 if mapped.startswith(prefix.casefold())), None)


def mapped_accounts(pids):
    """Confirm account ownership from live SQLite mappings; no cached ownership."""
    if sys.platform != 'win32' or not pids:
        return []
    directory = Path.home() / 'Documents' / 'xwechat_files'
    if not directory.is_dir():
        return []
    kernel = c.WinDLL('kernel32', use_last_error=True)

    class MemoryInfo(c.Structure):
        _fields_ = [('BaseAddress', c.c_void_p), ('AllocationBase', c.c_void_p),
                    ('AllocationProtect', w.DWORD), ('PartitionId', w.WORD),
                    ('RegionSize', c.c_size_t), ('State', w.DWORD),
                    ('Protect', w.DWORD), ('Type', w.DWORD)]

    kernel.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
    kernel.OpenProcess.restype = w.HANDLE
    kernel.CloseHandle.argtypes = [w.HANDLE]
    kernel.VirtualQueryEx.argtypes = [w.HANDLE, c.c_void_p, c.POINTER(MemoryInfo), c.c_size_t]
    kernel.VirtualQueryEx.restype = c.c_size_t
    kernel.K32GetMappedFileNameW.argtypes = [w.HANDLE, c.c_void_p, w.LPWSTR, w.DWORD]
    kernel.K32GetMappedFileNameW.restype = w.DWORD
    kernel.QueryDosDeviceW.argtypes = [w.LPCWSTR, w.LPWSTR, w.DWORD]
    kernel.QueryDosDeviceW.restype = w.DWORD
    device = c.create_unicode_buffer(32768)
    if not kernel.QueryDosDeviceW(directory.drive, device, len(device)):
        raise OSError('Account volume query failed')
    candidates = {}
    for root in directory.iterdir():
        if (root / 'db_storage').is_dir():
            prefix = device.value + str(root / 'db_storage')[len(root.drive):] + '\\'
            candidates[prefix.casefold()] = root
    active = set()
    for pid in pids:
        handle = kernel.OpenProcess(0x0400, False, pid)
        if not handle:
            continue
        try:
            address = 0
            info = MemoryInfo()
            filename = c.create_unicode_buffer(32768)
            while kernel.VirtualQueryEx(handle, c.c_void_p(address), c.byref(info), c.sizeof(info)):
                if info.State == 0x1000 and info.Type == 0x40000:
                    length = kernel.K32GetMappedFileNameW(handle, info.BaseAddress, filename, len(filename))
                    if 0 < length < len(filename):
                        root = account_for_mapping(filename.value, candidates)
                        if root is not None:
                            active.add(root)
                following = (info.BaseAddress or 0) + info.RegionSize
                if following <= address:
                    break
                address = following
        finally:
            kernel.CloseHandle(handle)
    return sorted(active)


def active_accounts(pids):
    if sys.platform != 'win32':
        return []
    directory = Path.home() / 'Documents' / 'xwechat_files'
    if not directory.is_dir():
        return []

    class Unique(c.Structure):
        _fields_ = [('pid', w.DWORD), ('start', w.FILETIME)]

    class Info(c.Structure):
        _fields_ = [('process', Unique), ('name', w.WCHAR * 256),
                    ('service', w.WCHAR * 64), ('type', c.c_int), ('status', w.ULONG),
                    ('session', w.DWORD), ('restartable', w.BOOL)]

    rm = c.WinDLL('Rstrtmgr')
    rm.RmStartSession.argtypes = [c.POINTER(w.DWORD), w.DWORD, w.LPWSTR]
    rm.RmRegisterResources.argtypes = [w.DWORD, w.UINT, c.POINTER(w.LPCWSTR), w.UINT, c.POINTER(Unique), w.UINT, c.POINTER(w.LPCWSTR)]
    rm.RmGetList.argtypes = [w.DWORD, c.POINTER(w.UINT), c.POINTER(w.UINT), c.POINTER(Info), c.POINTER(w.DWORD)]
    rm.RmEndSession.argtypes = [w.DWORD]
    active = []
    for root in directory.iterdir():
        if not (root / 'db_storage').is_dir():
            continue
        files = [str(p) for p in (root / 'db_storage').rglob('*.db')]
        if not files:
            continue
        session = w.DWORD()
        token = c.create_unicode_buffer(uuid.uuid4().hex, 33)
        if rm.RmStartSession(c.byref(session), 0, token):
            raise OSError('Account ownership query failed')
        try:
            args = (w.LPCWSTR * len(files))(*files)
            if rm.RmRegisterResources(session, len(files), args, 0, None, 0, None):
                raise OSError('Account ownership query failed')
            needed, count, reason = w.UINT(), w.UINT(), w.DWORD()
            result = rm.RmGetList(session, c.byref(needed), c.byref(count), None, c.byref(reason))
            if result == 0:
                continue
            if result != 234:
                raise OSError('Account ownership query failed')
            entries = (Info * needed.value)()
            count.value = needed.value
            result = rm.RmGetList(session, c.byref(needed), c.byref(count), entries, c.byref(reason))
            if result:
                raise OSError('Account ownership query changed; retry')
            if set(pids).intersection(entry.process.pid for entry in entries[:count.value]):
                active.append(root)
        finally:
            rm.RmEndSession(session)
    return active
