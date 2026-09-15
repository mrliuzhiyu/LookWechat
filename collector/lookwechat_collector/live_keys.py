"""Bounded, read-only Windows WeChat key discovery. Keys never leave this process."""
import ctypes
from ctypes import wintypes
import hashlib
import hmac
import json
from pathlib import Path
import re
import struct
import subprocess
import time

from .records import CollectorError
import sys


def main_processes():
    if sys.platform != 'win32':
        return []
    script = "$p=Get-CimInstance Win32_Process -Filter \"Name='Weixin.exe' OR Name='WeChat.exe'\"; @($p | Where-Object {$_.CommandLine -notmatch '--type='} | ForEach-Object { @{pid=$_.ProcessId;version=(Get-Process -Id $_.ProcessId).MainModule.FileVersionInfo.FileVersion} }) | ConvertTo-Json -Compress"
    try:
        result = subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',script],
                                capture_output=True,timeout=15,creationflags=0x08000000)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise CollectorError('PROCESS_QUERY_FAILED','微信进程查询未完成，请重试') from error
    if result.returncode:
        raise CollectorError('PROCESS_QUERY_FAILED','无法确认微信主进程')
    value = json.loads(result.stdout.decode('utf-8-sig').strip() or '[]')
    return value if isinstance(value,list) else [value]


def hmac_key(key, salt):
    return hashlib.pbkdf2_hmac('sha512',key,bytes(b ^ 0x3a for b in salt),2,32)


def page_valid(page, number, key, salt):
    if len(page) != 4096 or len(key) != 32 or len(salt) != 16 or not 1 <= number <= 0xffffffff:
        return False
    begin = 16 if number == 1 else 0
    digest = hmac.new(hmac_key(key,salt), page[begin:4032]+struct.pack('<I',number), hashlib.sha512).digest()
    return hmac.compare_digest(digest,page[4032:4096])


def discover_keys(pids, seconds=50, broad=False, visitor=None):
    if sys.platform != 'win32':
        raise CollectorError('PLATFORM_UNSUPPORTED','此诊断仅支持 Windows')
    if not 0 < seconds <= 120 or len(pids) > 8:
        raise CollectorError('INVALID_REQUEST','诊断范围超出限制')
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    class MemoryInfo(ctypes.Structure):
        _fields_ = [('BaseAddress',ctypes.c_void_p),('AllocationBase',ctypes.c_void_p),
                    ('AllocationProtect',wintypes.DWORD),('PartitionId',wintypes.WORD),
                    ('RegionSize',ctypes.c_size_t),('State',wintypes.DWORD),
                    ('Protect',wintypes.DWORD),('Type',wintypes.DWORD)]
    kernel.OpenProcess.argtypes=[wintypes.DWORD,wintypes.BOOL,wintypes.DWORD]
    kernel.OpenProcess.restype=wintypes.HANDLE
    kernel.VirtualQueryEx.argtypes=[wintypes.HANDLE,ctypes.c_void_p,ctypes.POINTER(MemoryInfo),ctypes.c_size_t]
    kernel.VirtualQueryEx.restype=ctypes.c_size_t
    kernel.ReadProcessMemory.argtypes=[wintypes.HANDLE,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_size_t,ctypes.POINTER(ctypes.c_size_t)]
    kernel.ReadProcessMemory.restype=wintypes.BOOL
    kernel.CloseHandle.argtypes=[wintypes.HANDLE]
    pattern=re.compile(rb"[xX]'([0-9a-fA-F]{64}(?:[0-9a-fA-F]{32})?)'")
    wide_pattern=re.compile(rb"[xX]\x00'\x00((?:[0-9a-fA-F]\x00){64}(?:(?:[0-9a-fA-F]\x00){32})?)'\x00")
    if broad:
        pattern=re.compile(rb'(?<![0-9a-fA-F])([0-9a-fA-F]{64,192})(?![0-9a-fA-F])')
    found, reports=set(),[]
    for pid in pids:
        report=dict(pid=pid,read_bytes=0,regions=0,read_failures=0,timed_out=False,accessible=False,candidate_limit=False)
        reports.append(report)
        handle=kernel.OpenProcess(0x0400|0x0010,False,int(pid))
        if not handle:
            continue
        report['accessible']=True
        started=time.monotonic()
        try:
            address=0
            info=MemoryInfo()
            regions=[]
            while kernel.VirtualQueryEx(handle,address,ctypes.byref(info),ctypes.sizeof(info)):
                start,size=info.BaseAddress or 0,info.RegionSize
                if not size or start+size<=address:
                    break
                address=start+size
                if info.State==0x1000 and not info.Protect & 0x100 and info.Protect & 0xff in (2,4,8,0x20,0x40,0x80):
                    regions.append((info.Type != 0x20000,start,size))
            # Heap/private pages first; do not spend the deadline on executable mappings.
            for _, start,size in sorted(regions):
                report['regions']+=1
                overlap=b''
                for offset in range(0,size,1024*1024):
                    if time.monotonic()-started > seconds:
                        report['timed_out']=True
                        break
                    amount=min(1024*1024,size-offset)
                    buffer=ctypes.create_string_buffer(amount)
                    read=ctypes.c_size_t()
                    ok=kernel.ReadProcessMemory(handle,start+offset,buffer,amount,ctypes.byref(read))
                    report['read_bytes']+=read.value
                    if not ok:
                        report['read_failures']+=1
                    data=overlap+buffer.raw[:read.value]
                    if visitor is not None:
                        def remote_read(pointer, length):
                            if not 0x10000 <= pointer < 0x7fffffffffff or not 0 < length <= 4096:
                                return b''
                            value=ctypes.create_string_buffer(length)
                            size_read=ctypes.c_size_t()
                            kernel.ReadProcessMemory(handle,pointer,value,length,ctypes.byref(size_read))
                            return value.raw[:size_read.value]
                        visitor(start+offset-len(overlap),data,remote_read)
                    else:
                        for match in pattern.finditer(data):
                            raw=match.group(1)
                            if len(raw)%2==0:
                                value=bytes.fromhex(raw.decode('ascii'))
                                found.add(value[:48] if len(value)==48 else value[:32])
                        for match in wide_pattern.finditer(data):
                            found.add(bytes.fromhex(match.group(1).decode('utf-16-le')))
                    overlap=data[-202:]
                    if len(found) >= 8192:
                        report['candidate_limit']=True
                        break
                if report['timed_out'] or report['candidate_limit']:
                    break
        finally:
            kernel.CloseHandle(handle)
        report['elapsed_seconds']=round(time.monotonic()-started,2)
    return found,reports


def verified_keys(candidates, paths):
    matched={}
    for path in paths:
        with path.open('rb') as file:
            page=file.read(4096)
        if len(page)!=4096 or page.startswith(b'SQLite format 3\x00'):
            continue
        salt=page[:16]
        for candidate in candidates:
            if len(candidate)==48 and candidate[32:]!=salt:
                continue
            if page_valid(page,1,candidate[:32],salt):
                matched[path]=candidate[:32]
                break
    return matched


def discover_wcdb_keys(pid, paths):
    """Read WCDB cipher configuration, retaining only page-authenticated keys.

    Layout reference: wechatauto-replica db.py, revision 798989c9.
    Version-specific observations are treated as untrusted candidates.
    """
    marker = b'com.Tencent.WCDB.Config.Cipher'
    mask = bytes.fromhex('d2c7442458020000004889442450488b450048844c2448488944254048584c24')
    addresses = set()

    def locate(base, data, read):
        offset = data.find(marker)
        while offset >= 0:
            addresses.add(base + offset)
            offset = data.find(marker, offset + 1)

    _, first = discover_keys([pid], seconds=60, visitor=locate)
    pairs = [struct.pack('<QQ', pointer, len(marker)) for pointer in addresses]
    candidates = set()
    objects = set()

    def inspect(base, data, read):
        for pair in pairs:
            offset = data.find(pair)
            while offset >= 0:
                node = read(base + offset, 32)
                if len(node) == 32:
                    config = struct.unpack_from('<Q', node, 24)[0]
                    if config not in objects:
                        objects.add(config)
                        field = read(config + 0x88, 24)
                        if len(field) == 24:
                            pointer, length = struct.unpack_from('<QQ', field, 8)
                            if 0 < length <= 1024:
                                blob = read(pointer, length)
                                decoded = bytes(v ^ mask[i % len(mask)] for i, v in enumerate(blob))
                                for match in re.finditer(rb"[xX]'([0-9a-fA-F]{64,192})'", decoded):
                                    run = match.group(1)
                                    for start in range(0, len(run) - 63, 32):
                                        candidates.add(bytes.fromhex(run[start:start+64].decode('ascii')))
                offset = data.find(pair, offset + 1)

    _, second = discover_keys([pid], seconds=60, visitor=inspect)
    verified = verified_keys(candidates, paths)
    return verified, {'marker_count': len(addresses), 'config_count': len(objects),
                      'candidate_count': len(candidates), 'verified_count': len(verified),
                      'scans': first + second}


def discover_image_config(pid, account_directory_name):
    """Produce account-matched image key candidates; callers must decode/validate.

    Config layout and derivation observed in wechatauto-replica revision 798989c9.
    No account name or secret is emitted by this function.
    """
    candidates = set()
    seen = set()

    def inspect(base, data, read):
        offset = data.find(b'global_config')
        while offset >= 0:
            address = base + offset
            if address not in seen:
                seen.add(address)
                header = read(address, 32)
                if len(header) == 32 and struct.unpack_from('<QQ', header, 16) == (13, 15):
                    for back in (0x138, 0x130):
                        pointer = read(address + 16 - back, 8)
                        if len(pointer) != 8:
                            continue
                        child = read(struct.unpack('<Q', pointer)[0] + 0x68, 8)
                        if len(child) != 8:
                            continue
                        config = struct.unpack('<Q', child)[0]
                        identity = read(config + 0x48, 32)
                        number = read(config + 0x40, 4)
                        if len(identity) != 32 or len(number) != 4:
                            continue
                        length, capacity = struct.unpack_from('<QQ', identity, 16)
                        if not 1 <= length <= 128 or capacity < length:
                            continue
                        raw = identity[:length] if capacity <= 15 else read(struct.unpack_from('<Q', identity)[0], length)
                        try:
                            account = raw.decode('utf-8')
                        except UnicodeError:
                            continue
                        if not account or not (account_directory_name == account or account_directory_name.startswith(account + '_')):
                            continue
                        value = struct.unpack('<I', number)[0]
                        key = hashlib.md5((str(value) + account).encode()).hexdigest()[:16].encode('ascii')
                        candidates.add((key, value & 255))
            offset = data.find(b'global_config', offset + 1)

    _, reports = discover_keys([pid], seconds=60, visitor=inspect)
    return candidates, {'landmarks': len(seen), 'account_matched_candidates': len(candidates), 'scans': reports}
