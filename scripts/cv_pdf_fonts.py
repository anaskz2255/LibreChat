"""Font selection for searchable CV PDFs. Complex RTL text requires a shaping renderer."""
import unicodedata

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont, TTFError, TTFOpenFile

PDF_TEXT_ERROR = "PDF cannot reliably preserve some characters in this draft. Download DOCX instead."


class PDFTextError(ValueError):
    pass


def register_fonts():
    for name in ('DejaVuSans', 'DejaVuSans-Bold'):
        try:
            _, font = TTFOpenFile(name + '.ttf')
            with font:
                face = TTFont(name, font)
        except (OSError, ValueError, TTFError) as exc:
            raise PDFTextError(
                'Install DejaVu Sans regular and bold fonts (fonts-dejavu-core on Debian/Ubuntu) '
                'or add their directory to ReportLab TTFSearchPath.'
            ) from exc
        pdfmetrics.registerFont(face)
    pdfmetrics.registerFont(UnicodeCIDFont('HeiseiMin-W3'))


def choose_font(text, primary):
    codepoints = [ord(c) for c in text if not c.isspace()]
    if any(unicodedata.bidirectional(chr(cp)) in {'R', 'AL', 'AN', 'RLE', 'RLO', 'RLI'} for cp in codepoints):
        raise PDFTextError(PDF_TEXT_ERROR)
    cmap = pdfmetrics.getFont(primary).face.charToGlyph
    missing = [cp for cp in codepoints if not cmap.get(cp)]
    if not missing:
        return primary
    # Adobe Japan1 CID font; verify its searchable text after construction.
    if all(0x3000 <= cp <= 0x30ff or 0x4e00 <= cp <= 0x9faf for cp in missing) and all(cp <= 0xffff for cp in codepoints):
        return 'HeiseiMin-W3'
    raise PDFTextError(PDF_TEXT_ERROR)


def verify_japanese(output, expected):
    if not expected:
        return
    from pypdf import PdfReader

    try:
        output.seek(0)
        actual = ''.join(
            ''.join((page.extract_text() or '').split())
            for page in PdfReader(output).pages
        )
    except Exception as exc:
        raise PDFTextError(PDF_TEXT_ERROR) from exc
    cursor = 0
    for value in expected:
        normalized = ''.join(value.split())
        start = actual.find(normalized, cursor)
        if start < 0:
            raise PDFTextError(PDF_TEXT_ERROR)
        cursor = start + len(normalized)
