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
        "name": "Sample Candidate",
        "target_role": "Compliance & KYC Analyst",
        "contact": {
            "location": "Dubai, UAE",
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
        text = "\n".join(page.extract_text() or "" for page in reader.pages)
        for phrase in ("Sample Candidate", "Compliance & KYC Analyst", "Professional Experience", "Skills"):
            assert phrase in text
        assert "R&D" in text
        assert "<methods>" in text
        assert "&" in text

        from docx import Document
        document = Document(str(docx))
        docx_text = "\n".join(
            paragraph.text
            for paragraph in document.paragraphs
        )
        assert "Sample Candidate" in docx_text
        assert "Professional Experience" in docx_text
        assert "<methods>" in docx_text
        assert "R&D" in docx_text
    print(json.dumps({"pdf": "generated", "docx": "generated", "pdf_text_verified": True, "docx_text_verified": True}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
