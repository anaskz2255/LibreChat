#!/usr/bin/env python3

import argparse
import json
import sys
from pathlib import Path
from typing import Iterable
from xml.sax.saxutils import escape


def require(value: str | None, name: str) -> str:
    if not value or not value.strip():
        raise ValueError(f"{name} is required")
    value = value.strip()
    if any(ord(char) < 32 and char not in "\t\n\r" for char in value):
        raise ValueError(f"{name} contains unsupported control characters")
    return value


def add_bullets(document, bullets: Iterable[str]) -> None:
    for bullet in bullets:
        if bullet.strip():
            if any(ord(char) < 32 and char not in "\t\n\r" for char in bullet):
                raise ValueError("CV text contains unsupported control characters")
            document.add_paragraph(bullet.strip(), style="List Bullet")


def add_section(document, title: str, items: Iterable[str]) -> None:
    document.add_heading(title, level=1)
    add_bullets(document, items)


def generate_docx(content: dict, output: Path) -> Path:
    try:
        from docx import Document
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.shared import Cm, Mm
    except ImportError as error:
        raise RuntimeError("python-docx is required: pip install python-docx") from error

    name = require(content.get("name"), "name")
    target = content.get("target_role")
    if target is not None and not isinstance(target, str):
        raise ValueError("target_role must be a string")
    if target is not None and not isinstance(target, str):
        raise ValueError("target_role must be a string")
    contact = content.get("contact") or {}
    summary = content.get("summary") or []
    experience = content.get("experience") or []
    education = content.get("education") or []
    certifications = content.get("certifications") or []
    skills = content.get("skills") or []

    document = Document()
    section = document.sections[0]
    section.page_width = Mm(210)
    section.page_height = Mm(297)
    section.top_margin = Cm(1.8)
    section.bottom_margin = Cm(1.8)
    section.left_margin = Cm(1.8)
    section.right_margin = Cm(1.8)

    title = document.add_heading(name, level=0)
    title.alignment = WD_ALIGN_PARAGRAPH.LEFT
    if target:
        paragraph = document.add_paragraph(target)
        paragraph.style = document.styles["Subtitle"]

    contact_parts = [
        str(contact.get(key)).strip()
        for key in dict.fromkeys(["location", "phone", "email", *contact])
        if str(contact.get(key) or "").strip()
    ]
    if contact_parts:
        document.add_paragraph(" | ".join(contact_parts))

    if summary:
        add_section(document, "Professional Summary", summary)
    if experience:
        add_section(document, "Professional Experience", experience)
    if education:
        add_section(document, "Education", education)
    if certifications:
        add_section(document, "Certifications", certifications)
    if skills:
        add_section(document, "Skills", skills)

    output.parent.mkdir(parents=True, exist_ok=True)
    document.save(str(output))
    return output


def generate_pdf(content: dict, output: Path) -> Path:
    try:
        from reportlab.lib import colors
        from reportlab.lib.enums import TA_LEFT
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
        from reportlab.lib.units import mm
        from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, ListFlowable, ListItem
    except ImportError as error:
        raise RuntimeError("ReportLab is required: pip install reportlab") from error

    name = require(content.get("name"), "name")
    target = content.get("target_role")
    contact = content.get("contact") or {}

    output.parent.mkdir(parents=True, exist_ok=True)
    document = SimpleDocTemplate(
        str(output),
        pagesize=A4,
        rightMargin=18 * mm,
        leftMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"{name} CV",
        author=name,
    )
    from cv_pdf_fonts import choose_font, register_fonts, verify_japanese
    register_fonts()
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(
        name="CVName",
        parent=styles["Title"],
        alignment=TA_LEFT,
        fontName="DejaVuSans-Bold",
        fontSize=20,
        leading=24,
        spaceAfter=4,
    ))
    styles.add(ParagraphStyle(
        name="CVHeading",
        parent=styles["Heading1"],
        fontName="DejaVuSans-Bold",
        fontSize=11,
        leading=14,
        textColor=colors.HexColor("#263238"),
        spaceBefore=8,
        spaceAfter=4,
    ))
    styles.add(ParagraphStyle(
        name="CVBody",
        parent=styles["BodyText"],
        fontName="DejaVuSans",
        fontSize=9,
        leading=12,
        spaceAfter=2,
    ))

    japanese = []
    def paragraph(value, style):
        font = choose_font(value, style.fontName)
        if font != style.fontName:
            japanese.append(value)
            style = ParagraphStyle("Japanese", parent=style, fontName=font, wordWrap="CJK")
        return Paragraph(escape(value), style)

    flowables = [paragraph(name, styles["CVName"])]
    if target:
        flowables.append(paragraph(str(target), styles["CVBody"]))

    contact_parts = [
        str(contact.get(key)).strip()
        for key in dict.fromkeys(["location", "phone", "email", *contact])
        if str(contact.get(key) or "").strip()
    ]
    if contact_parts:
        flowables.append(paragraph(" | ".join(contact_parts), styles["CVBody"]))
    flowables.append(Spacer(1, 3 * mm))

    sections = (
        ("Professional Summary", content.get("summary") or []),
        ("Professional Experience", content.get("experience") or []),
        ("Education", content.get("education") or []),
        ("Certifications", content.get("certifications") or []),
        ("Skills", content.get("skills") or []),
    )
    for title, items in sections:
        clean_items = [str(item).strip() for item in items if str(item).strip()]
        if not clean_items:
            continue
        flowables.append(paragraph(title, styles["CVHeading"]))
        flowables.append(ListFlowable(
            [ListItem(paragraph(item, styles["CVBody"])) for item in clean_items],
            bulletType="bullet",
            leftIndent=8 * mm,
            bulletFontName="DejaVuSans",
            bulletFontSize=5,
        ))

    import io
    # Validate before publishing bytes to the target path.
    stream = io.BytesIO()
    document.filename = stream
    document.build(flowables)
    verify_japanese(stream, japanese)
    output.write_bytes(stream.getvalue())
    return output


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate factual CV PDF and DOCX files")
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()

    content = json.loads(args.input.read_text(encoding="utf-8"))
    stem = content.get("filename_stem") or "professional-cv"
    stem = "".join(char if char.isalnum() or char in "-_" else "-" for char in stem).strip("-")
    stem = stem or "professional-cv"

    from cv_pdf_fonts import PDFTextError
    docx = generate_docx(content, args.output_dir / f"{stem}.docx")
    result = {"pdf": None, "docx": str(docx)}
    try:
        result["pdf"] = str(generate_pdf(content, args.output_dir / f"{stem}.pdf"))
    except PDFTextError as error:
        result["pdf_error"] = str(error)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, RuntimeError, json.JSONDecodeError) as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        raise SystemExit(1)
