import json
import subprocess
import sys
import tempfile
from pathlib import Path

from pypdf import PdfReader


ROOT = Path(__file__).resolve().parents[1]
GENERATOR = ROOT / "scripts" / "cv_document_generator.py"


def main() -> int:
    content = {
        "filename_stem": "sample-uae-cv",
        "name": "Sample Candidate Жанна",
        "target_role": "Compliance & KYC Analyst",
        "contact": {
            "location": "Dubai, UAE",
            "linkedin": "example.com/profile",
            "website": "candidate.example.org",
            "phone": "+971 000 000 000",
            "email": "sample@example.com",
        },
        "summary": ["Compliance professional with R&D <methods> & two years of documented KYC review experience."],
        "experience": [
            "Reviewed customer identity records and supported case documentation.",
        ],
        "education": ["Bachelor's degree in Business Administration."],
        "certifications": ["None supplied."],
        "skills": ["KYC", "Customer Due Diligence", "Record Review"],
    }
    with tempfile.TemporaryDirectory() as directory:
        output = Path(directory)
        input_file = output / "sample.json"
        input_file.write_text(json.dumps(content), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(GENERATOR), "--input", str(input_file), "--output-dir", str(output)],
            check=True,
            capture_output=True,
            text=True,
        )
        files = json.loads(result.stdout)
        pdf = Path(files["pdf"])
        docx = Path(files["docx"])
        assert pdf.exists() and pdf.stat().st_size > 1000
        assert docx.exists() and docx.stat().st_size > 1000

        reader = PdfReader(str(pdf))
        page = reader.pages[0]
        assert abs(float(page.mediabox.width) - 595.28) < 1
        assert abs(float(page.mediabox.height) - 841.89) < 1
        text = "\n".join(page.extract_text() or "" for page in reader.pages)
        for phrase in ("Sample Candidate", "Compliance & KYC Analyst", "Professional Experience", "Skills"):
            assert phrase in text
        assert "R&D" in text
        assert "<methods>" in text
        assert "&" in text

        from docx import Document
        document = Document(str(docx))
        section = document.sections[0]
        assert abs(section.page_width.mm - 210) < 0.1
        assert abs(section.page_height.mm - 297) < 0.1
        docx_text = "\n".join(
            paragraph.text
            for paragraph in document.paragraphs
        )
        for phrase in ("Жанна", "example.com/profile", "candidate.example.org"):
            assert phrase in text and phrase in docx_text
        assert any("/FontFile2" in font.get_object()["/FontDescriptor"]
                   for font in page["/Resources"]["/Font"].values()
                   if "/FontDescriptor" in font.get_object())
        report = output / "workflow.json"
        report.write_text("previous", encoding="utf-8")
        success = subprocess.run([sys.executable, str(ROOT / "scripts/cv_workflow.py"),
                        "--approved-json", str(input_file), "--output-dir", directory],
                       check=True, env={}, capture_output=True)
        both = json.loads(success.stdout)
        assert Path(both["pdf"]).is_file() and Path(both["docx"]).is_file()
        assert "pdf_error" not in both
        arabic = 'السيرة الذاتية'
        input_file.write_text(json.dumps({**content, 'name': arabic}), encoding='utf-8')
        for script in ('cv_document_generator.py', 'cv_workflow.py'):
            flag = '--input' if script == 'cv_document_generator.py' else '--approved-json'
            destination = output / script
            response = subprocess.run([sys.executable, str(ROOT / 'scripts' / script),
                                       flag, str(input_file), '--output-dir', str(destination)],
                                      check=True, env={}, capture_output=True)
            recovery = json.loads(response.stdout)
            assert recovery['pdf'] is None
            assert 'Download DOCX' in recovery['pdf_error']
            assert arabic in '\n'.join(p.text for p in Document(recovery['docx']).paragraphs)
            assert not list(destination.glob('*.pdf'))
        assert report.read_text(encoding="utf-8") == "previous"
        assert "Sample Candidate" in docx_text
        assert "Professional Experience" in docx_text
        assert "<methods>" in docx_text
        assert "R&D" in docx_text
        headings = [paragraph for paragraph in document.paragraphs if paragraph.style.name.startswith("Heading")]
        assert headings and all(paragraph.style.name == "Heading 1" for paragraph in headings)
    print(json.dumps({"pdf": "generated", "docx": "generated", "pdf_text_verified": True, "docx_text_verified": True}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
