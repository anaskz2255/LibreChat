#!/usr/bin/env python3

import argparse
import json
import os
import subprocess
import sys
import urllib.request
import urllib.error
from pathlib import Path
from typing import Callable


STAGES = (
    ("extract", "CV extraction and analysis"),
    ("ats", "ATS auditing"),
    ("matcher", "UAE job-market optimization"),
    ("rewrite", "Professional CV rewriting"),
    ("verify", "Accuracy and factual verification"),
    ("format", "Professional formatting"),
    ("quality", "Final document quality check"),
)
CONTACT_FIELDS = ("location", "phone", "email", "linkedin", "website")


class ProviderError(RuntimeError):
    pass


def validate_cv_content(content: object) -> dict:
    if not isinstance(content, dict):
        raise ProviderError("CV content must be a JSON object")
    if not isinstance(content.get("name"), str) or not content["name"].strip():
        raise ProviderError("CV content requires a non-empty name")
    for field in ("name", "target_role", "filename_stem"):
        value = content.get(field)
        if value is not None and not isinstance(value, str):
            raise ProviderError(f"CV content field '{field}' must be a string")
    list_fields = ("summary", "experience", "education", "certifications", "skills")
    for field in list_fields:
        value = content.get(field, [])
        if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
            raise ProviderError(f"CV content field '{field}' must be a list of strings")
    contact = content.get("contact", {})
    if not isinstance(contact, dict):
        raise ProviderError("CV content field 'contact' must be an object")
    unsupported = sorted(set(contact) - set(CONTACT_FIELDS))
    if unsupported:
        raise ProviderError(f"Unsupported CV contact field '{unsupported[0]}'")
    if not all(isinstance(value, str) for value in contact.values()):
        raise ProviderError("CV contact values must be strings")
    for value in [content["name"], *(content.get(field, []) for field in list_fields), content.get("target_role", ""), content.get("filename_stem", ""), *contact.values()]:
        if not isinstance(value, list):
            values = [value]
        else:
            values = value
        for text in values:
            if isinstance(text, str) and any(ord(char) < 32 and char not in "\t\n\r" for char in text):
                raise ProviderError("CV content contains unsupported control characters")
    return content


def call_openai(model: str, api_key: str, prompt: str) -> str:
    request = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=json.dumps({
            "model": model,
            "input": prompt,
            "temperature": 0.2,
        }).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            data = json.loads(response.read().decode("utf-8"))
    except json.JSONDecodeError as error:
        raise ProviderError("OpenAI returned invalid JSON") from error
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError) as error:
        raise ProviderError("OpenAI request failed") from error
    if not isinstance(data, dict):
        raise ProviderError("OpenAI returned an invalid response object")
    output = data.get("output_text")
    if output is not None and not isinstance(output, str):
        raise ProviderError("OpenAI returned an invalid output_text field")
    if not output:
        text_parts = []
        output_blocks = data.get("output", [])
        if not isinstance(output_blocks, list):
            raise ProviderError("OpenAI returned invalid output")
        for block in output_blocks:
            if not isinstance(block, dict) or block.get("type") != "message":
                continue
            block_content = block.get("content", [])
            if not isinstance(block_content, list):
                raise ProviderError("OpenAI returned invalid message content")
            for content in block_content:
                if not isinstance(content, dict):
                    raise ProviderError("OpenAI returned invalid output content")
                if content.get("type") == "output_text":
                    text = content.get("text")
                    if not isinstance(text, str):
                        raise ProviderError("OpenAI returned invalid output text")
                    text_parts.append(text)
        output = "".join(text_parts)
    if not output:
        raise ProviderError("OpenAI returned no text output")
    return output


def call_anthropic(model: str, api_key: str, prompt: str) -> str:
    request = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps({
            "model": model,
            "max_tokens": 4096,
            "temperature": 0.2,
            "messages": [{"role": "user", "content": prompt}],
        }).encode("utf-8"),
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            data = json.loads(response.read().decode("utf-8"))
    except json.JSONDecodeError as error:
        raise ProviderError("Anthropic returned invalid JSON") from error
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError) as error:
        raise ProviderError("Anthropic request failed") from error
    if not isinstance(data, dict):
        raise ProviderError("Anthropic returned an invalid response object")
    content_blocks = data.get("content")
    if not isinstance(content_blocks, list):
        raise ProviderError("Anthropic returned invalid content")
    text = "".join(
        block.get("text", "")
        for block in content_blocks
        if isinstance(block, dict)
        and block.get("type") == "text"
        and isinstance(block.get("text"), str)
    )
    if not text:
        raise ProviderError("Anthropic returned no text output")
    return text


def resolve_provider(stage: str) -> tuple[str, Callable[[str, str], str]]:
    provider = os.getenv(f"CV_{stage.upper()}_PROVIDER", "").strip().lower()
    if not provider:
        provider = os.getenv("CV_DEFAULT_PROVIDER", "openai").strip().lower()
    if provider == "openai":
        model = os.getenv("OPENAI_CV_MODEL", "gpt-4o-mini").strip()
        key = os.getenv("OPENAI_API_KEY", "").strip()
        if not key or key == "user_provided":
            raise ProviderError("OPENAI_API_KEY is required for the OpenAI stages")
        return model, lambda selected_model, prompt: call_openai(selected_model, key, prompt)
    if provider == "anthropic":
        model = os.getenv("ANTHROPIC_CV_MODEL", "claude-sonnet-4-5").strip()
        key = os.getenv("ANTHROPIC_API_KEY", "").strip()
        if not key or key == "user_provided":
            raise ProviderError("ANTHROPIC_API_KEY is required for the Anthropic stages")
        return model, lambda selected_model, prompt: call_anthropic(selected_model, key, prompt)
    raise ProviderError(f"Unsupported CV provider '{provider}'")


def stage_prompt(stage: str, cv_text: str, job_text: str, previous: str) -> str:
    instructions = {
        "extract": "Extract the CV facts, sections, dates, employers, roles, qualifications, and measurable achievements. Preserve uncertainty and do not infer missing facts.",
        "ats": "Audit the extracted CV for ATS risks, headings, chronology, formatting, consistency, and supported keywords. Return questions for missing facts.",
        "matcher": "Compare the CV facts with the supplied job description. Label each requirement supported, partially supported, not evidenced, or unclear. Do not invent experience.",
        "rewrite": "Rewrite only supported, factually accurate CV content for a professional UAE-market CV. Preserve all dates and scope. Return structured JSON.",
        "verify": "Verify every claim against the source CV and the previous stages. Remove unsupported claims, preserve uncertainty, and return structured JSON.",
        "format": "Convert the approved CV content into structured JSON with keys name, target_role, contact (string values using only location, phone, email, linkedin, and website), summary, experience, education, certifications, skills, and filename_stem. Do not change facts.",
        "quality": "Perform a final A4-document quality check for factual accuracy, heading consistency, ATS readability, and no invented details. Return only the final structured JSON.",
    }
    return (
        f"{instructions[stage]}\n\n"
        f"Target job description:\n{job_text or '[No job description supplied]'}\n\n"
        f"Source CV:\n{cv_text}\n\n"
        f"Previous stage output:\n{previous or '[None]'}\n\n"
        "Return no markdown fence."
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Run an authenticated, staged CV workflow")
    parser.add_argument("--cv", type=Path)
    parser.add_argument("--job", type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--approved-json", type=Path)
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    if not args.approved_json:
        if not args.cv:
            parser.error('--cv is required unless --approved-json is supplied')
        cv_text = args.cv.read_text(encoding="utf-8")
        job_text = args.job.read_text(encoding="utf-8") if args.job else ""
        previous = ""
        stage_outputs = {}

        for stage, label in STAGES:
            model, caller = resolve_provider(stage)
            output = caller(model, stage_prompt(stage, cv_text, job_text, previous))
            stage_outputs[stage] = {"label": label, "model": model, "output": output}
            previous = output

        draft_path = args.output_dir / "draft-cv.json"
        workflow_path = args.output_dir / "workflow.json"
        workflow_path.write_text(
            json.dumps(stage_outputs, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    if args.approved_json:
        content_path = args.approved_json
        try:
            content = validate_cv_content(json.loads(content_path.read_text(encoding="utf-8")))
        except json.JSONDecodeError as error:
            raise ProviderError("Approved CV JSON is invalid") from error
    else:
        try:
            content = validate_cv_content(json.loads(previous))
        except json.JSONDecodeError as error:
            raise ProviderError("Final quality stage did not return valid JSON") from error
        draft_path.write_text(json.dumps(content, indent=2, ensure_ascii=False), encoding="utf-8")
        print(json.dumps({"status": "approval_required", "draft": str(draft_path), "workflow": str(workflow_path)}))
        return 0

    generator = Path(__file__).with_name("cv_document_generator.py")
    generated = subprocess.run(
        [
            sys.executable,
            str(generator),
            "--input",
            str(content_path),
            "--output-dir",
            str(args.output_dir),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    try:
        generated_files = json.loads(generated.stdout)
        if not isinstance(generated_files, dict):
            raise ProviderError("Document generator returned an invalid result")
        if not isinstance(generated_files.get("docx"), str) or "pdf" not in generated_files:
            raise ProviderError("Document generator did not return a valid export result")
        pdf = generated_files["pdf"]
        if pdf is None:
            if not isinstance(generated_files.get("pdf_error"), str):
                raise ProviderError("Document generator did not explain why PDF was unavailable")
        elif not isinstance(pdf, str):
            raise ProviderError("Document generator returned an invalid PDF path")
    except json.JSONDecodeError as error:
        raise ProviderError("Document generator returned invalid JSON") from error
    print(json.dumps({
        "output_dir": str(args.output_dir),
        "workflow": None,
        "pdf": generated_files["pdf"],
        "docx": generated_files["docx"],
        **({"pdf_error": generated_files["pdf_error"]} if pdf is None else {}),
    }))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ProviderError, subprocess.CalledProcessError) as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        raise SystemExit(1)
