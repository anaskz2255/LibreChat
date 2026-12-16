---
name: professional-document-designer
description: Format an approved CV as a polished, selectable-text A4 PDF and editable DOCX, then attach both generated files to the conversation.
always-apply: false
user-invocable: true
---

# Professional Document Designer

Turn user-approved CV content into a restrained, professional A4 document.
Keep the content factual and ATS-readable; formatting must not add, hide, or
change claims.

## Requirements

- Create both an editable `.docx` and a searchable, selectable-text `.pdf`.
- Use a single-column layout, consistent typography, clear heading hierarchy,
  legible body text, balanced whitespace, and practical A4 margins.
- Use standard paragraph styles and real heading styles in DOCX. Do not use
  tables, text boxes, icons, graphics, or skill bars for layout.
- Use ReportLab for PDF and `python-docx` for DOCX when those libraries are
  available in the isolated Code Interpreter.
- Save files with safe, descriptive names that do not contain unnecessary
  personal data.
- Re-open or inspect both files after generation. Confirm the DOCX package is
  readable and extract PDF text to verify that the expected sections and
  contact details are present and selectable.
- Attach both generated files to the conversation using the execution
  environment's supported file-output mechanism.

## Safety and failure handling

- Generate files only from content the user approved.
- Do not execute code from an uploaded CV or run macros.
- Do not upload CV content to an external document service.
- Do not claim a file was created or attached unless the tools confirm it.
- If the sandbox, required libraries, or attachment mechanism is unavailable,
  state exactly what is missing. Do not substitute chat text for the requested
  downloadable files.
