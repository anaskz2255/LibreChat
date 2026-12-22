import base64
import io
import unittest

from docx import Document
from openpyxl import Workbook
from pypdf import PdfReader
from cv_workspace import extract, render


def read(kind, data):
    return extract(kind, base64.b64encode(data))


class WorkspaceTest(unittest.TestCase):
    def setUp(self):
        self.job = dict(approved=True, page='A4', accent='174655', size=11,
                        text='# Éva Example\nExperience\n' + '- Review KYC & R<D>\n'*90 +
                        'Service\tUnits\nAudit\t42\nLast line')

    def test_pdf(self):
        data = render(dict(self.job, format='pdf'))
        pages = PdfReader(io.BytesIO(data)).pages
        self.assertGreater(len(pages), 1)
        for n, page in enumerate(pages, 1):
            self.assertAlmostEqual(float(page.mediabox.width), 595.28, places=1)
            self.assertIn(str(n), page.extract_text().splitlines())
        text = read('pdf', data)
        self.assertEqual(text.count('KYC & R<D>'), 90)
        self.assertIn('Éva Example', text)
        self.assertIn('Last line', text)

    def test_word(self):
        data = render(dict(self.job, format='docx', page='Letter'))
        doc = Document(io.BytesIO(data))
        self.assertAlmostEqual(doc.sections[0].page_width.inches, 8.5)
        self.assertIn('PAGE', doc.sections[0].footer._element.xml)
        self.assertIn('Audit\t42\nLast line', read('docx', data))

    def test_spreadsheets(self):
        book = Workbook()
        book.active.append(['KYC', 0])
        buf = io.BytesIO()
        book.save(buf)
        self.assertIn('KYC\t0', read('xlsx', buf.getvalue()))
        self.assertEqual(read('csv', b'"one,two",3'), 'one,two\t3')
        self.assertEqual(read('txt', b'skills'), 'skills')

    def test_wide_xlsx_import_and_corrected_exports(self):
        book = Workbook()
        book.active.append([f'cell{i:02}' for i in range(11)])
        buf = io.BytesIO()
        book.save(buf)
        draft = read('xlsx', buf.getvalue())
        self.assertIn('cell10', draft)
        # Split the imported row without dropping the last value.
        draft = draft.replace('cell09\tcell10', 'cell09\ncell10')
        for fmt in ('pdf', 'docx'):
            export = render(dict(self.job, text=draft, format=fmt))
            result = read(fmt, export)
            self.assertIn('cell00', result)
            self.assertIn('cell10', result)

    def test_docx_stories_and_printer_settings(self):
        import zipfile
        doc = Document()
        doc.sections[0].header.paragraphs[0].text = 'Header contact'
        doc.sections[0].footer.paragraphs[0].text = 'Footer website'
        doc.add_section()
        cell = doc.add_table(1, 1).cell(0, 0)
        cell.text = 'Before'
        cell.add_table(1, 1).cell(0, 0).text = 'Nested education'
        cell.add_paragraph('After')
        data = io.BytesIO()
        doc.save(data)
        with zipfile.ZipFile(data, 'a') as archive:
            archive.writestr('word/printerSettings/printerSettings1.bin', b'printer')
        result = read('docx', data.getvalue())
        self.assertEqual(result.count('Header contact'), 1)
        self.assertEqual(result.count('Footer website'), 1)
        self.assertRegex(result, r'Before\s+Nested education\s+After')
        with zipfile.ZipFile(data, 'a') as archive:
            archive.writestr('word/vbaProject.BIN', b'blocked')
        with self.assertRaises(ValueError):
            read('docx', data.getvalue())

    def test_pdf_searchable_scripts(self):
        for sample in ('Кредит', 'Éva résumé', '履歴書 東京'):
            with self.subTest(sample=sample):
                data = render(dict(self.job, format='pdf', text=sample))
                self.assertIn(sample, read('pdf', data))
        from cv_pdf_fonts import PDFTextError
        with self.assertRaisesRegex(PDFTextError, 'Download DOCX'):
            render(dict(self.job, format='pdf', text='السيرة الذاتية'))
        self.assertIn('السيرة الذاتية', read('docx', render(
            dict(self.job, format='docx', text='السيرة الذاتية'))))

    def test_standalone_font_prerequisite(self):
        from unittest.mock import patch
        from reportlab.pdfbase.ttfonts import TTFError
        from cv_pdf_fonts import register_fonts, PDFTextError
        with patch('cv_pdf_fonts.TTFOpenFile', side_effect=TTFError('missing')):
            with self.assertRaisesRegex(PDFTextError, 'Install DejaVu Sans.*TTFSearchPath'):
                register_fonts()

    def test_merged_cells_and_inherited_active_stories(self):
        doc = Document()
        first = doc.sections[0]
        first.header.paragraphs[0].text = 'Visible contact'
        first.first_page_header.paragraphs[0].text = 'First page story'
        first.even_page_header.paragraphs[0].text = 'Hidden even header'
        first.even_page_footer.paragraphs[0].text = 'Hidden even footer'
        table = doc.add_table(2, 2)
        table.cell(0, 0).merge(table.cell(1, 1)).text = 'One merged cell'
        def imported():
            buf = io.BytesIO()
            doc.save(buf)
            return read('docx', buf.getvalue())
        text = imported()
        self.assertNotIn('First page story', text)
        self.assertNotIn('Hidden even', text)
        self.assertEqual(text.count('One merged cell'), 1)
        doc.add_section().different_first_page_header_footer = True
        text = imported()
        self.assertEqual(text.count('First page story'), 1)
        self.assertEqual(text.count('Visible contact'), 1)
        self.assertNotIn('Hidden even', text)

    def test_invalid(self):
        with self.assertRaises(ValueError):
            render(dict(self.job, approved=False, format='pdf'))
        for kind, data in [('txt', b'\x00'), ('txt', b'a'*60001), ('pdf', b'not pdf'), ('../txt', b'a')]:
            with self.assertRaises(ValueError):
                read(kind, data)


if __name__ == '__main__':
    unittest.main()
