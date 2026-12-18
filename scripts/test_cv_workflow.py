import os
import sys
import io
import json
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(__file__))
import cv_workflow


def test_missing_provider_keys_fail_without_provider_calls():
    with patch.dict(os.environ, {"OPENAI_API_KEY": "user_provided", "ANTHROPIC_API_KEY": "user_provided"}, clear=True):
        try:
            cv_workflow.resolve_provider("extract")
        except cv_workflow.ProviderError as error:
            assert "OPENAI_API_KEY" in str(error)
        else:
            raise AssertionError("OpenAI provider should require a real key")


def test_stage_provider_routing():
    env = {
        "CV_DEFAULT_PROVIDER": "openai",
        "CV_EXTRACT_PROVIDER": "anthropic",
        "CV_ATS_PROVIDER": "anthropic",
        "CV_MATCHER_PROVIDER": "openai",
        "CV_REWRITE_PROVIDER": "anthropic",
        "CV_FORMAT_PROVIDER": "openai",
        "OPENAI_API_KEY": "test-key",
        "ANTHROPIC_API_KEY": "test-key",
        "OPENAI_CV_MODEL": "test-openai-model",
        "ANTHROPIC_CV_MODEL": "test-anthropic-model",
    }
    with patch.dict(os.environ, env, clear=True):
        model, _ = cv_workflow.resolve_provider("extract")
        assert model == "test-anthropic-model"
        model, _ = cv_workflow.resolve_provider("matcher")
        assert model == "test-openai-model"


def test_format_prompt_requires_structured_fields():
    prompt = cv_workflow.stage_prompt("format", "source cv", "target jd", "rewritten cv")
    for field in ("name", "target_role", "contact", "summary", "experience", "education", "certifications", "skills", "filename_stem"):
        assert field in prompt
    for field in cv_workflow.CONTACT_FIELDS:
        assert field in prompt


class MockResponse:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return io.BytesIO(json.dumps(self.payload).encode("utf-8"))

    def __exit__(self, exc_type, exc, traceback):
        return False


def test_openai_response_output_array():
    payload = {
        "output": [
            {
                "type": "message",
                "content": [
                    {"type": "output_text", "text": "Extraction complete"},
                ],
            }
        ]
    }
    with patch.object(cv_workflow.urllib.request, "urlopen", return_value=MockResponse(payload)):
        assert cv_workflow.call_openai("test-model", "test-key", "test prompt") == "Extraction complete"


def test_anthropic_response_text_blocks():
    payload = {
        "content": [
            {"type": "text", "text": "ATS audit complete"},
            {"type": "tool_use", "text": "ignored"},
        ]
    }
    with patch.object(cv_workflow.urllib.request, "urlopen", return_value=MockResponse(payload)):
        assert cv_workflow.call_anthropic("test-model", "test-key", "test prompt") == "ATS audit complete"


def test_cv_content_schema_validation():
    cv_workflow.validate_cv_content({
        "name": "Sample",
        "contact": {"linkedin": "https://example.com/profile", "website": "https://example.com"},
        "summary": [],
        "experience": [],
        "education": [],
        "certifications": [],
        "skills": [],
    })
    try:
        cv_workflow.validate_cv_content({"name": "Sample", "contact": {"github": "https://example.com"}})
    except cv_workflow.ProviderError as error:
        assert "Unsupported CV contact field" in str(error)
    else:
        raise AssertionError("Unsupported CV contact fields should fail validation")
    try:
        cv_workflow.validate_cv_content({"name": "", "summary": "invalid"})
    except cv_workflow.ProviderError:
        pass
    else:
        raise AssertionError("Invalid CV content should fail validation")

    try:
        cv_workflow.validate_cv_content({
            "name": "Sample",
            "target_role": {"invalid": "object"},
            "contact": {},
            "summary": [],
            "experience": [],
            "education": [],
            "certifications": [],
            "skills": [],
        })
    except cv_workflow.ProviderError:
        pass
    else:
        raise AssertionError("Non-string target_role should fail validation")


def test_provider_invalid_json_is_structured():
    class InvalidResponse:
        def __enter__(self):
            return io.BytesIO(b"not-json")

        def __exit__(self, exc_type, exc, traceback):
            return False

    with patch.object(cv_workflow.urllib.request, "urlopen", return_value=InvalidResponse()):
        try:
            cv_workflow.call_openai("test-model", "test-key", "test prompt")
        except cv_workflow.ProviderError as error:
            assert "invalid JSON" in str(error)
        else:
            raise AssertionError("Invalid OpenAI JSON should raise ProviderError")


def test_provider_malformed_output_and_network_errors():
    malformed = MockResponse({"output": None})
    with patch.object(cv_workflow.urllib.request, "urlopen", return_value=malformed):
        try:
            cv_workflow.call_openai("test-model", "test-key", "test prompt")
        except cv_workflow.ProviderError as error:
            assert "invalid output" in str(error)
        else:
            raise AssertionError("Malformed OpenAI output should raise ProviderError")

    with patch.object(
        cv_workflow.urllib.request,
        "urlopen",
        side_effect=cv_workflow.urllib.error.URLError("offline"),
    ):
        try:
            cv_workflow.call_anthropic("test-model", "test-key", "test prompt")
        except cv_workflow.ProviderError as error:
            assert "Anthropic request failed" in str(error)
        else:
            raise AssertionError("Network failure should raise ProviderError")


if __name__ == "__main__":
    test_missing_provider_keys_fail_without_provider_calls()
    test_stage_provider_routing()
    test_format_prompt_requires_structured_fields()
    test_openai_response_output_array()
    test_anthropic_response_text_blocks()
    test_cv_content_schema_validation()
    test_provider_invalid_json_is_structured()
    test_provider_malformed_output_and_network_errors()
    print("CV workflow routing tests passed")
