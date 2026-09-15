"""Resolve recorded attachments inside the currently logged-in account, read-only."""
import base64
import io
import mimetypes
from pathlib import Path
from .live_keys import main_processes,discover_image_config
from .windows_accounts import mapped_accounts
from .media_crypto import decrypt_dat_v2,wxgf_hevc_stream
from .records import CollectorError


def checked_path(root, locator):
    if not isinstance(locator,str) or not locator or Path(locator).is_absolute():
        raise CollectorError('INVALID_ASSET','附件路径无效')
    target=(root/locator).resolve()
    if not target.is_relative_to(root.resolve()) or not target.relative_to(root.resolve()).parts or target.relative_to(root.resolve()).parts[0] not in ('msg','cache','favorite','resource'):
        raise CollectorError('INVALID_ASSET','附件不在已授权的数据目录中')
    if not target.is_file():
        raise CollectorError('ASSET_MISSING','本机未找到原件')
    return target


def read_asset(request):
    pids=[p['pid'] for p in main_processes()]
    # Use live SQLite mappings, as the watcher does. Restart Manager can block
    # for minutes while registering all historical databases on each click.
    roots=mapped_accounts(pids)
    if len(roots)!=1 or roots[0].name!=request.get('account_id'):
        raise CollectorError('ACCOUNT_UNAVAILABLE','请登录此内容对应的电脑微信账号')
    root=roots[0]
    locators=request.get('locators',[])
    if not isinstance(locators,list) or not 1<=len(locators)<=24:
        raise CollectorError('ASSET_MISSING','这条内容尚未关联到本机原件')
    keys=None
    last_error=None
    for locator in locators:
        try:
            path=checked_path(root,locator)
            if path.suffix.lower()!='.dat':
                # Return an authenticated local path; host decides which file types may open.
                result=dict(path=str(path),name=path.name,mime=mimetypes.guess_type(path.name)[0] or 'application/octet-stream',size=path.stat().st_size,thumbnail='_t.' in path.name)
                if path.suffix.lower() in ('.jpg','.jpeg','.png','.gif','.heic') and result['size']<=50_000_000:
                    try:
                        from PIL import Image
                        if path.suffix.lower()=='.heic':
                            import pillow_heif
                            pillow_heif.register_heif_opener()
                        with Image.open(path) as image:
                            image.thumbnail((2400,2400))
                            output=io.BytesIO();image.convert('RGB').save(output,format='JPEG',quality=90)
                        result['preview_data']=base64.b64encode(output.getvalue()).decode()
                    except Exception:
                        pass
                return result
            if path.stat().st_size>50_000_000:
                continue
            if keys is None:keys,_=discover_image_config(pids[0],root.name)
            for key,xor in keys:
                try:
                    plain=decrypt_dat_v2(path.read_bytes(),key,xor)
                    original=plain
                    extension='jpg' if plain.startswith(b'\xff\xd8') else 'png' if plain.startswith(b'\x89PNG') else 'gif' if plain.startswith(b'GIF8') else 'heic' if plain[4:8]==b'ftyp' else 'wxgf' if plain.startswith(b'wxgf') else ''
                    if not extension:continue
                    from PIL import Image
                    if extension=='wxgf':
                        import av
                        with av.open(io.BytesIO(wxgf_hevc_stream(plain)),format='hevc') as container:
                            container.streams.video[0].codec_context.thread_count=1
                            frame=next(container.decode(video=0),None)
                            if frame is None:continue
                            image=frame.to_image()
                    else:
                        if extension=='heic':
                            import pillow_heif
                            pillow_heif.register_heif_opener()
                        image=Image.open(io.BytesIO(plain));image.load()
                    image.thumbnail((2400,2400))
                    output=io.BytesIO();image.convert('RGB').save(output,format='JPEG',quality=90)
                    return dict(data=base64.b64encode(original).decode(),extension=extension,
                        preview_data=base64.b64encode(output.getvalue()).decode(),mime='image/jpeg',
                        name=path.stem+'.'+extension,thumbnail='_t.' in path.name,size=len(original),first_frame=extension=='wxgf')
                except Exception:
                    continue
        except CollectorError as error:
            last_error=error
            continue
    if last_error is not None:
        raise last_error
    raise CollectorError('ASSET_UNREADABLE','附件暂无法读取，原始消息已保留')
