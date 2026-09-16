import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject
from lookwechat_collector.document_text import extract, read_document_text
from lookwechat_collector.records import CollectorError


def authored_pdf(pages=6, encrypted=False):
    writer = PdfWriter()
    for i in range(pages):
        page = writer.add_blank_page(300, 300)
        font = DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Helvetica')})
        page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):writer._add_object(font)})})
        stream = DecodedStreamObject()
        stream.set_data(f'BT /F1 12 Tf 10 280 Td (Authored report page {i+1}) Tj ET'.encode())
        page[NameObject('/Contents')] = writer._add_object(stream)
    if encrypted:
        writer.encrypt('authored-password')
    data = io.BytesIO();writer.write(data);return data.getvalue()


class DocumentTextTests(unittest.TestCase):
    def test_pdf_pages_keyword_coverage_and_changed_original(self):
        data=authored_pdf();first=extract(data,'pdf')
        self.assertEqual(first['scanned_pages'],[1,2,3,4]);self.assertTrue(first['has_more'])
        self.assertEqual(first['next_page'],5);self.assertEqual(first['pages'][0]['page'],1)
        last=extract(data,'pdf',5,0,'page 6',first['sha256'])
        self.assertEqual(last['scanned_pages'],[5,6]);self.assertEqual(last['pages'][0]['page'],6);self.assertFalse(last['has_more'])
        with self.assertRaises(CollectorError):extract(data+b'\n','pdf',5,0,'',first['sha256'])

    def test_txt_unicode_encodings_long_text_and_snippets(self):
        text='人工中文合同正文。'*1500
        first=extract(text.encode('gb18030'),'txt')
        self.assertEqual(first['pages'][0]['text'],text[:6000]);self.assertEqual(first['next_offset'],6000)
        second=extract(text.encode('gb18030'),'txt',1,6000)
        self.assertEqual(second['pages'][0]['text'],text[6000:12000])
        self.assertEqual(extract('人工文档'.encode('utf-16'),'md')['pages'][0]['text'],'人工文档')
        hit=extract('标题\n签订合同并付款\n结尾'.encode(),'txt',query='合同')
        self.assertIn('合同',hit['pages'][0]['text'])
        with self.assertRaises(CollectorError):extract(b'\x00\x00','txt')

    def test_blank_and_encrypted_pdf_do_not_invent_content(self):
        w=PdfWriter();w.add_blank_page(100,100);buf=io.BytesIO();w.write(buf)
        result=extract(buf.getvalue(),'pdf');self.assertEqual(result['pages'],[]);self.assertEqual(result['empty_pages'],[1])
        with self.assertRaises(CollectorError) as error:extract(authored_pdf(1,True),'pdf')
        self.assertEqual(error.exception.code,'DOCUMENT_ENCRYPTED')

    @patch('lookwechat_collector.live_assets.main_processes',return_value=[{'pid':1}])
    def test_protocol_authenticates_account_path_and_sanitizes_parse_errors(self,_):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)/'authored-account';(root/'msg').mkdir(parents=True)
            path=root/'msg'/'test.pdf';data=authored_pdf(1);path.write_bytes(data)
            request={'account_id':root.name,'locators':['msg/test.pdf']}
            with patch('lookwechat_collector.live_assets.mapped_accounts',return_value=[root]):
                self.assertEqual(read_document_text(request)['total_pages'],1)
                self.assertEqual(path.read_bytes(),data)
                for locators in [['../outside.pdf'],[str(path.resolve())]]:
                    with self.assertRaises(CollectorError):read_document_text({**request,'locators':locators})
                with self.assertRaises(CollectorError):read_document_text({**request,'account_id':'other'})
                path.write_bytes(b'%PDF-PRIVATE_AUTHORED_DIAGNOSTIC')
                with self.assertRaises(CollectorError) as error:read_document_text(request)
                self.assertNotIn('PRIVATE_AUTHORED',str(error.exception))
            with patch('lookwechat_collector.live_assets.mapped_accounts',return_value=[]):
                with self.assertRaises(CollectorError):read_document_text(request)


if __name__=='__main__':unittest.main()
