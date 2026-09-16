"""Bounded, read-only text extraction from authenticated recorded attachments. No OCR."""
import hashlib
import io
import logging
from pathlib import Path
from pypdf import apply_configuration
from .live_assets import read_asset
from .records import CollectorError


def integer(value, default, maximum):
    if value is None:
        return default
    if type(value) is not int or not 0 <= value <= maximum:
        raise CollectorError('DOCUMENT_ARGUMENT', '文档页码或位置无效')
    return value


def decode_text(data):
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        return data.decode('utf-16')
    for encoding in ('utf-8-sig', 'gb18030'):
        try:
            text = data.decode(encoding)
            if '\x00' in text:
                break
            return text
        except UnicodeError:
            continue
    raise CollectorError('DOCUMENT_ENCODING', '文本编码不支持或内容不是纯文本，未做乱码替换')


@apply_configuration(zlib_maximum_output_length=4*1024*1024, lzw_maximum_output_length=4*1024*1024,
                     run_length_maximum_output_length=4*1024*1024, array_based_stream_maximum_output_length=4*1024*1024)
def extract(data, extension, page=1, offset=0, query='', expected_hash=''):
    """Pure extraction for authored tests; the protocol never accepts arbitrary paths/bytes."""
    digest = hashlib.sha256(data).hexdigest()
    if expected_hash and expected_hash != digest:
        raise CollectorError('DOCUMENT_CHANGED', '原件已变化，请从第一页重新读取')
    if page < 1:
        raise CollectorError('DOCUMENT_ARGUMENT', '文档页码从 1 开始')
    reader = None
    if extension == 'pdf':
        from pypdf import PdfReader
        # Content stream decompression has an explicit ceiling, in addition to the host timeout.
        reader = PdfReader(io.BytesIO(data), strict=True)
        if reader.is_encrypted:
            raise CollectorError('DOCUMENT_ENCRYPTED', 'PDF 已加密，暂不支持读取正文')
        total = len(reader.pages)
        if total > 2000:
            raise CollectorError('DOCUMENT_TOO_LARGE', 'PDF 超过 2000 页，请先拆分文件')
    else:
        text = decode_text(data)
        total = 1
    if page > total:
        raise CollectorError('DOCUMENT_ARGUMENT', '页码超过文档范围')
    parts = []
    scanned = []
    empty = []
    budget = 6000
    next_page, next_offset = page, offset
    for number in range(page, min(total, page + 3) + 1):
        if reader:
            current = reader.pages[number - 1]
            content = current.get_contents()
            if content and len(content.get_data()) > 4 * 1024 * 1024:
                raise CollectorError('DOCUMENT_COMPLEX', '该 PDF 页面过于复杂，请使用阅读器查看')
            text = current.extract_text() or ''
        if len(text) > 2_000_000:
            raise CollectorError('DOCUMENT_COMPLEX', '该页文字过多，请拆分后读取')
        start = offset if number == page else 0
        if start > len(text):
            raise CollectorError('DOCUMENT_ARGUMENT', '正文位置超过当前页长度')
        scanned.append(number)
        if not text.strip():
            empty.append(number)
        if query:
            # str.find offsets stay tied to the original Unicode characters.
            while budget > 0:
                if budget < len(query):
                    break
                match = text.find(query, start)
                if match < 0:
                    start = len(text)
                    break
                left = max(start, match - min(120, budget - len(query)))
                right = min(len(text), match + len(query) + 360, left + budget)
                parts.append(dict(page=number,start=left,end=right,text=text[left:right]))
                budget -= right - left
                start = right
        else:
            end = min(len(text), start + budget)
            if end > start:
                parts.append(dict(page=number,start=start,end=end,text=text[start:end]))
                budget -= end - start
            start = end
        if start < len(text):
            next_page, next_offset = number, start
            break
        next_page, next_offset = number + 1, 0
        if budget <= 0:
            break
    more = next_page <= total
    return dict(extension=extension,sha256=digest,pages=parts,total_pages=total,
                scanned_pages=scanned,empty_pages=empty,has_more=more,
                next_page=next_page if more else None,next_offset=next_offset if more else None,
                scope='仅本次扫描页面；空页可能为扫描图片，未执行 OCR；PDF 排版与表格顺序可能有偏差')


def read_document_text(request):
    page = integer(request.get('page'), 1, 2000)
    offset = integer(request.get('offset'), 0, 2_000_000)
    query = request.get('text', '')
    expected_hash = request.get('document_hash', '')
    if not isinstance(query, str) or len(query) > 200 or not isinstance(expected_hash, str) or len(expected_hash) > 64:
        raise CollectorError('DOCUMENT_ARGUMENT', '文档检索参数无效')
    asset = read_asset(request)  # Enforces current unique login and the stored relative locator.
    path = Path(asset['path'])
    extension = path.suffix.lower().lstrip('.')
    if extension not in ('pdf', 'txt', 'md'):
        raise CollectorError('DOCUMENT_FORMAT', 'AI 正文读取目前仅支持 PDF、TXT、Markdown')
    limit = (32 if extension == 'pdf' else 2) * 1024 * 1024
    previous = logging.root.manager.disable
    try:
        with path.open('rb') as handle:
            data = handle.read(limit + 1)
        if len(data) > limit:
            raise CollectorError('DOCUMENT_TOO_LARGE', '文档超过正文读取上限（PDF 32 MiB、文本 2 MiB）')
        logging.disable(logging.CRITICAL)
        return extract(data, extension, page, offset, query, expected_hash)
    except CollectorError:
        raise
    except Exception:
        # Parser diagnostics may contain document text; never return raw exception strings.
        raise CollectorError('DOCUMENT_PARSE', '文档正文解析失败，原件未修改；可用阅读器查看') from None
    finally:
        logging.disable(previous)
