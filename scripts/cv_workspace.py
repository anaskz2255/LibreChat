"""Single request worker. No user paths, shared state or files on disk."""
import base64
import csv
import io
import json
import re
import resource
import sys
import zipfile
from itertools import islice
from xml.sax.saxutils import escape

MAX_TEXT = 60000


def extract(kind, encoded):
    raw = base64.b64decode(encoded, validate=True)
    if not 0 < len(raw) <= 2 * 1024 * 1024:
        raise ValueError
    stream = io.BytesIO(raw)
    if kind in ('docx', 'xlsx'):
        with zipfile.ZipFile(stream) as archive:
            if len(archive.infolist()) > 1000 or sum(f.file_size for f in archive.infolist()) > 16000000:
                raise ValueError
            for entry in archive.namelist():
                if '..' in entry.split('/') or entry.startswith('/') or '\\' in entry:
                    raise ValueError
                if entry.lower().endswith('.bin') and not re.fullmatch(
                    r'(?:word|xl)/printerSettings/printerSettings[0-9]+\.bin', entry
                ):
                    raise ValueError
    if kind == 'docx':
        from docx import Document
        from docx.table import Table
        def contents(container, depth=0):
            if depth > 24:
                raise ValueError
            for item in container.iter_inner_content():
                if isinstance(item, Table):
                    seen = set()
                    for row in item.rows:
                        values = []
                        for cell in row.cells:
                            if cell._tc in seen:
                                continue
                            seen.add(cell._tc)
                            values.append('\n'.join(contents(cell, depth+1)).strip('\n'))
                        if values:
                            yield '\t'.join(values)
                else:
                    yield item.text

        doc = Document(stream)
        def stories(kind):
            inherited = {}
            emitted = set()
            for section in doc.sections:
                active = {''}
                if section.different_first_page_header_footer:
                    active.add('first_page_')
                if doc.settings.odd_and_even_pages_header_footer:
                    active.add('even_page_')
                for prefix in ('', 'first_page_', 'even_page_'):
                    story = getattr(section, prefix + kind)
                    if not story.is_linked_to_previous:
                        inherited[prefix] = story
                    resolved = inherited.get(prefix)
                    if prefix in active and resolved is not None and resolved.part not in emitted:
                        emitted.add(resolved.part)
                        yield from contents(resolved)

        text = '\n'.join([*stories('header'), *contents(doc), *stories('footer')])
    elif kind == 'pdf':
        from pypdf import PdfReader
        if not raw.startswith(b'%PDF-'):
            raise ValueError
        pdf = PdfReader(stream)
        if pdf.is_encrypted or len(pdf.pages) > 50:
            raise ValueError
        text = '\n'.join(page.extract_text() for page in pdf.pages)
    elif kind == 'xlsx':
        from openpyxl import load_workbook
        book = load_workbook(stream, read_only=True, data_only=True, keep_links=False)
        lines = []
        for sheet in book.worksheets:
            lines.append(sheet.title)
            if (sheet.max_column or 0) > 100 or (sheet.max_row or 0) > 2000:
                raise ValueError
            for row in islice(sheet.values, 2001):
                if len(lines) > 2000 or len(row) > 100:
                    raise ValueError
                lines.append('\t'.join('' if v is None else str(v) for v in row))
        book.close()
        text = '\n'.join(lines)
    elif kind in ('csv', 'txt'):
        text = raw.decode('utf-8-sig')
        if kind == 'csv':
            text = '\n'.join('\t'.join(row) for row in csv.reader(io.StringIO(text), strict=True))
    else:
        raise ValueError
    if not text.strip() or len(text) > MAX_TEXT or re.search(r'[\x00-\x08\x0b-\x0c\x0e-\x1f]', text):
        raise ValueError
    return text


def blocks(text):
    rows = []
    for line in text.splitlines():
        if '\t' in line:
            row = line.split('\t')
            if len(row) > 10 or max(map(len, row)) > 300:
                raise ValueError
            rows.append(row)
            continue
        if rows:
            yield 'table', rows
            rows = []
        line = line.strip()
        if not line:
            continue
        if line.startswith('# ') or re.fullmatch(r'(professional )?(summary|experience|education|skills|certifications|achievements|projects|objective)', line, re.I):
            yield 'heading', line.removeprefix('# ')
        elif line.startswith(('- ', '• ')):
            yield 'bullet', line[2:]
        else:
            yield 'body', line
    if rows:
        yield 'table', rows


def render(job):
    text = job['text']
    if job.get('approved') is not True or not text.strip() or len(text) > MAX_TEXT or len(text.splitlines()) > 2500:
        raise ValueError
    output = io.BytesIO()
    width, height = (210, 297) if job['page'] == 'A4' else (215.9, 279.4)
    accent = job['accent']
    size = job['size']
    if job['format'] == 'docx':
        from docx import Document
        from docx.shared import Mm, Pt, RGBColor
        from docx.oxml import OxmlElement
        from docx.oxml.ns import qn
        doc = Document()
        section = doc.sections[0]
        section.page_width, section.page_height = Mm(width), Mm(height)
        section.top_margin = section.bottom_margin = section.left_margin = section.right_margin = Mm(20)
        normal = doc.styles['Normal']
        normal.font.name, normal.font.size = 'Calibri', Pt(size)
        normal.paragraph_format.line_spacing = 1.2
        doc.styles['Heading 1'].font.color.rgb = RGBColor.from_string(accent)
        field = OxmlElement('w:fldSimple')
        field.set(qn('w:instr'), 'PAGE')
        section.footer.paragraphs[0]._p.append(field)
        for kind, value in blocks(text):
            if kind == 'table':
                table = doc.add_table(rows=0, cols=max(map(len, value)))
                table.style = 'Table Grid'
                for row in value:
                    for cell, item in zip(table.add_row().cells, row):
                        cell.text = item
            elif kind == 'heading':
                doc.add_heading(value, 1)
            else:
                doc.add_paragraph(value, 'List Bullet' if kind == 'bullet' else 'Normal')
        doc.save(output)
    else:
        pdf(output, text, width, height, accent, size)
    return output.getvalue()


def pdf(output, text, width, height, accent, size):
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Table
    from cv_pdf_fonts import choose_font, register_fonts, verify_japanese
    register_fonts()
    doc = SimpleDocTemplate(output, pagesize=(width * mm, height * mm),
                            leftMargin=20*mm, rightMargin=20*mm, topMargin=20*mm, bottomMargin=20*mm)
    body = ParagraphStyle('body', fontName='DejaVuSans', fontSize=size, leading=size*1.4, spaceAfter=5)
    heading = ParagraphStyle('heading', parent=body, fontName='DejaVuSans-Bold', fontSize=14,
                             leading=18, spaceBefore=8, textColor='#'+accent, keepWithNext=True)
    story = []
    japanese = []
    def paragraph(value, style):
        font = choose_font(value, style.fontName)
        if font != style.fontName:
            japanese.append(value)
            style = ParagraphStyle('Japanese', parent=style, fontName=font, wordWrap='CJK')
        return Paragraph(escape(value), style)
    for kind, value in blocks(text):
        if kind == 'table':
            columns = max(map(len, value))
            cells = [[paragraph(c, body) for c in row] for row in value]
            story.append(Table(cells, colWidths=[(doc.width-14)/columns]*columns, splitInRow=1,
                               style=[('GRID', (0, 0), (-1, -1), 0.4, '#9DA9B6'), ('VALIGN',(0,0),(-1,-1),'TOP')]))
        else:
            prefix = '• ' if kind == 'bullet' else ''
            story.append(paragraph(prefix+value, heading if kind == 'heading' else body))

    def number(canvas, document):
        canvas.setFont('DejaVuSans', 9)
        canvas.drawRightString((width-20)*mm, 10*mm, str(document.page))
    doc.build(story, onFirstPage=number, onLaterPages=number)
    verify_japanese(output, japanese)


if __name__ == '__main__':
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from cv_pdf_fonts import PDFTextError
    resource.setrlimit(resource.RLIMIT_AS, (512*1024**2,)*2)
    resource.setrlimit(resource.RLIMIT_CPU, (12,)*2)
    try:
        request = json.load(sys.stdin)
        if request['action'] == 'extract':
            print(json.dumps({'text': extract(request['kind'], request['data'])}))
        else:
            sys.stdout.buffer.write(render(request))
    except PDFTextError:
        sys.exit(3)
    except Exception:
        sys.exit(1)
