# LibreChat CV workspace: zero-budget implementation and limits

This document describes repository-side configuration that costs no hosting
or provider charges until credentials and a paid provider request are used.

## Provider configuration

Set provider credentials through the hosting platform's secret manager or a
local untracked `.env` file:

```dotenv
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
GOOGLE_KEY=
DEEPSEEK_API_KEY=
DEEPSEEK_BASE_URL=https://api.deepseek.com/v1
```

Do not commit `.env` or provider keys. LibreChat exposes provider key entry to
users only when endpoints are configured for user-provided credentials.

For the staged CV script, route stages with:

```dotenv
CV_DEFAULT_PROVIDER=openai
CV_EXTRACT_PROVIDER=anthropic
CV_ATS_PROVIDER=anthropic
CV_MATCHER_PROVIDER=openai
CV_REWRITE_PROVIDER=anthropic
CV_FORMAT_PROVIDER=openai
OPENAI_CV_MODEL=
ANTHROPIC_CV_MODEL=
```

Only set model values that the corresponding account is authorized to call.
Claude Fable 5.2 (`claude-fable-5-2`) must not be used unless the Anthropic
account or Vertex provider confirms it is available. There is no free-access
claim for Fable 5.2.

## Staged workflow

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d5fd71c19827618a87801e61526cd9b71f0864b5bd8009e0e0d5493c8fffe518 -->

The Python CLI reads exported environment variables. If using a trusted, shell-compatible local `.env`, load it first in a private shell with tracing off:

```bash
set -a
. ./.env
set +a
```

Run the repository workflow. For already reviewed content, replace the CV and job arguments with `--approved-json /path/to/approved.json` to generate documents without provider calls:

<!-- /coderabbit-ai-generated:v1 -->

```bash
python scripts/cv_workflow.py \
  --cv /path/to/extracted-cv.txt \
  --job /path/to/job-description.txt \
  --output-dir /tmp/cv-output
```

The stages are extraction, ATS analysis, UAE job matching, rewriting, factual
verification, structured formatting, and final quality review. The script
stops for explicit user approval unless `--approved-json` is supplied. After
approval, the generator creates `professional-cv.pdf` and `professional-cv.docx`.
The script does not invent facts and rejects missing or incorrectly shaped
CV name and list fields.

## PDF and DOCX testing

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:21e35685d4e875abdf46d91d47c9d62a7fcab08bc595454d31799224309d7156 -->

Install the regular and bold DejaVu Sans system fonts (for example, `fonts-dejavu-core` on Debian or Ubuntu). To use a custom installation directory, add it to ReportLab’s `TTFSearchPath`. The generator checks for these fonts before writing a PDF. Create an isolated Python environment:

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:338c4db80be2eda32d9f5f071d461785ac30628e1a0a82a98d407bb3e34ce31b -->

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends fonts-dejavu-core
python -m venv /tmp/cv-venv
. /tmp/cv-venv/bin/activate
python -m pip install -r requirements-cv.txt
npm run test:cv
```

<!-- /coderabbit-ai-generated:v1 -->

The test checks skill frontmatter and verifies that a sample PDF and DOCX are
created, non-empty, readable, and contain the expected text.

## Code Interpreter

LibreChat v0.8.9 supports the separate official Code Interpreter API. The
official release must be pinned and run independently with Redis, file storage,
and an isolated sandbox. `KVM_ENABLED=false` uses shared-host-kernel NsJail and
is unsuitable for untrusted code; KVM/microVM isolation requires a `/dev/kvm`
host. The remote-bridge worker can make outbound-only execution possible from
an operator-controlled VM.

At minimum, configure these LibreChat variables after the isolated service is
deployed:

```dotenv
LIBRECHAT_CODE_API_KEY=
LIBRECHAT_CODE_BASEURL=https://code.example.com/v1
LIBRECHAT_CODE_BASEURL_STATEFUL=https://code.example.com/v1
```

Use unique generated secrets and never paste them into chat or commit them.

## Genuine free hosting limitation

No current common free-tier stack simultaneously provides:

- a continuously running LibreChat server,
- a managed persistent MongoDB database,
- persistent file/document storage,
- HTTPS,
- environment secrets,
- background execution,
- and a hardened isolated Code Interpreter.

The closest genuinely free infrastructure is Oracle Cloud Always Free:

- one or more qualifying AMD or ARM VM resources,
- 200 GB of block volume across Always Free resources,
- public IPv4 when available,
- Docker Compose deployment,
- MongoDB and LibreChat volumes,
- Caddy or Nginx plus Let's Encrypt HTTPS,
- and an isolated Code Interpreter VM when the account and region provide it.

Oracle can stop or reclaim capacity when an account is idle or limits are
changed. A custom domain or managed certificate can add cost. Availability is
not guaranteed and an account can require identity/payment verification. This
repository does not activate Oracle or any cloud account.

Other free services may run one LibreChat process but lack persistent storage,
sleep after inactivity, or require a paid database. They are unsuitable for
the complete requirements until persistent volumes and background execution are
proved available.
