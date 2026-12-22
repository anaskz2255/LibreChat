<!-- coderabbit-ai-generated:v1 -->

# CV and documents in LibreChat

Open **CV** in the chat header. Upload a text PDF, DOCX, UTF-8 TXT/CSV or XLSX (2 MiB, 60,000 characters) or paste a draft. Extraction is local to the API, with no RAG server, model, OCR or external storage required. Scanned PDFs need OCR first. Check the source, especially reading order, dates, table cells and cached spreadsheet values. Imports flatten formatting; images, embedded objects, macros and spreadsheet formulas are not preserved. Importing a new document or clearing the workspace keeps the previous draft, source and job as an in-session snapshot.

Paste target requirements and run the local ATS check. Coverage is the percentage of distinct job tokens found in the draft after filtering common words. It does not measure hiring probability, synonyms, chronology or layout fidelity. Check the missing terms against evidence. Each of 30 skills has an expandable instruction, input, example, result and validation rule. Existing deployment skills in `skill/` remain available to agents separately.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f79781454f81f944b6e4461c1b0d6c4543c97bda87f4934e681a6c6f32c07c6f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:70bcaffaf54478f33560ce308bc1070a899929433a6a8e3cd8a410599806f453 -->

Select Astra or Sol explicitly for one request, or Astra → Sol for a draft and an independent check against original evidence. Alternatively select one Cerebras model. Sending transmits the original, draft and job to the selected provider. No suggestion is applied automatically. Verify dates, titles, employers, qualifications, numbers and claims; answer open questions yourself. A model can still make mistakes. Save snapshots before changing direction. The workspace autosaves the draft, extracted source text, job description and up to ten snapshots to the signed-in user’s MongoDB record; it loads this saved state when reopened. The original uploaded file bytes are not retained by this autosave. Check the save status before leaving: an interruption, failed save or conflicting edit in another tab can leave changes unsaved, and mobile browsers may not display navigation warnings. Retry or resolve conflicts as prompted and keep a downloaded copy. Downloads stay on your device; workspace text is not posted as a chat message.

The CV model picker uses the signed-in user’s endpoint configuration. Each model must appear in the endpoint’s configured default list, and the endpoint must point to its official provider URL with a server credential. CV assistance is unavailable when model presets are enforced because the workspace cannot apply those presets. Assistance counts against the regular message limit; requesting both PiRouter models counts as one request and records two provider calls if both run. Each call reserves prompt and completion credits when balances are enabled and records usage under `cv_assist`. If a successful reply has no usage counts, the account is charged the conservative request budget.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3fd0fc94d3c6847d016b507f1cec418ae7ac4fe6af9a36beea96029046de8082 -->

Use `# ` for a heading, `- ` for a bullet and tabs for table cells (up to ten columns and 300 characters per cell). For example, paste invoice lines from a spreadsheet, add a title and payment terms, choose Letter or A4 and approve. The same free text editor supports applications, cover letters, resignation and explanation letters, emails, reports, proposals and certificates. Templates change the accent and type size in a shared single-column layout. These are not accounting or certification systems. Approve after checking the facts. Create PDF for preview or download, or create editable DOCX. Edits require fresh approval. PDF uses DejaVu Sans; review language-specific glyphs and complex scripts before sending. Use the original CLI generator for its structured JSON contract.

In a saved, non-temporary chat with a completed assistant reply, leave **Attach to the latest reply in this chat** checked to save the approved PDF or DOCX as a standard LibreChat file. Close the CV panel, open the attachment chip under that reply, and use **Download**. The file stays available after reload subject to conversation retention and storage. Treat it like any other file in that conversation when sharing it. Uncheck the option for a direct download or PDF preview. New chats and temporary chats have direct downloads only. This attachment flow does not save uploaded source bytes; workspace text and snapshots are saved separately in the user’s MongoDB record by autosave.

<!-- /coderabbit-ai-generated:v1 -->

## Local operation

Use an existing computer with Node and npm from the root manifests, MongoDB, Linux, Python 3.12+ and DejaVu fonts. Install with `npm ci`, `python3 -m venv .venv`, `.venv/bin/pip install -r requirements-cv.txt` and `npm run frontend`. Use a private `.env` based on `.env.example`, set `MONGO_URI`, `HOST`, `PORT`, both domain URLs and unique high-entropy `JWT_SECRET`, `JWT_REFRESH_SECRET`, `CREDS_KEY` (32 random bytes hex) and `CREDS_IV` (16 random bytes hex). Set `CV_PYTHON` and `CONFIG_PATH` to absolute paths for `.venv/bin/python` and `config/pirouter.yaml`. Start with `npm run backend`. Set `SCHEDULES_SINGLE_PROCESS=true` only for one API replica. Disable open registration after creating your account.

Alternatively, with a private `.env` and Docker Compose, run `docker compose -f docker-compose.cv.yml up --build -d` and access localhost on the configured port. The local profile builds this checkout and uses named volumes for MongoDB, ordinary uploads, images and app data. Back those up and preserve encryption keys. It binds loopback, leaves the Python interpreter off and needs no RAG or search service for workspace imports. To use an existing custom YAML, merge the PiRouter custom endpoint into that file instead of replacing other providers. Rebuild after code changes.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:a360f6ddd22ffb7b744d5b1e0dd279e306e19ed105d2ae0b7dfb20e3c2baa912 -->

## Production HTTPS on one host

Use a dedicated persistent Linux Docker host with Compose v2+, a DNS hostname pointing to it and inbound TCP 80/443. Caddy terminates TLS and proxies the UI, API and chat stream on one origin. Do not publish the application or MongoDB ports separately. MongoDB trusts the isolated database network; restrict Docker access to administrators. Use encrypted disks and a private host. This is a single-host configuration, without failover.

1. Check out the reviewed feature commit in a clean directory. Create a private mode 0600 file outside the checkout, for example /etc/librechat/cv.env. Set CV_DOMAIN to the hostname alone (no scheme, path or port). Generate separate random hex values in a password manager for JWT_SECRET, JWT_REFRESH_SECRET and CREDS_KEY (32 bytes each) and CREDS_IV (16 bytes). Store them securely across upgrades. Set CEREBRAS_API_KEY and/or PIROUTER_API_KEY in that file only for authorized provider use. Keep the shell clear of conflicting variables. Do not publish resolved Compose output.
2. From the repository root, use:

```sh
cv() { docker compose --env-file /etc/librechat/cv.env -f docker-compose.cv.production.yml "$@"; }
cv config --quiet
cv up -d --build
cv exec api npm run create-user
```

3. Create a verified owner in a private terminal using the interactive prompts and a strong unique password. Registration stays closed. Open https:// followed by your hostname in Safari. Confirm the certificate, sign in, test a streamed reply, then attach approved exports to the reply and reopen it. Original uploaded files are not archived by workspace autosave. Saved draft text and snapshots are stored in MongoDB, so include the database in encrypted backups and keep your own exported copies.
4. Back up MongoDB, uploads, images, data, Caddy volumes and the private settings separately with encryption. Take consistent offline snapshots during maintenance and test restores. Preserve the Compose project name and volumes on upgrade. Never remove volumes on shutdown. This stack starts fresh; migrate any earlier accounts and files explicitly before switching traffic.

## Cerebras

The backend uses https://api.cerebras.ai/v1 with gpt-oss-120b, inkling-2-small and qwen-3.8-27b in the CV panel. Run `node scripts/check-cerebras.mjs` for public listings. The optional `--live` argument uses the backend environment and consumes provider quota. CV assistance waits for a complete reply; streaming is tested separately for chat.

## PiRouter

<!-- /coderabbit-ai-generated:v1 -->

Set `PIROUTER_API_KEY` only in the backend secret environment. Both entries use the [chat completions route](https://pirouter.ai/docs) with bearer auth. The [public catalog](https://api.pirouter.ai/v1/models) lists `openai/gpt-6.2-astra` and `openai/gpt-6.2-sol`, with stream, tools and response_format. Catalog support does not verify account access. No native file upload, image, reasoning effort or other special capability is required by this workflow. Workspace suggestions use nonstreaming completions; ordinary chat uses LibreChat streaming. No model is ranked as preferred for CVs.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:941e7e46c7415eee766566e89e85fc4e39daf437eaf3c37919bfaa5d834655ba -->

`node scripts/check-pirouter.mjs` checks the public listings without using a key. With `PIROUTER_API_KEY` already loaded through a private environment and authorized inference credit, run `node scripts/check-pirouter.mjs --live` for bounded authentication and streaming checks on both IDs. The diagnostic tests rejection using a synthetic invalid key, then uses your key for the two streaming requests. It prints no keys, headers, response bodies or generated text. `--compare` adds synthetic reasoning, JSON, tool selection, long-document and CV calls and reports only timing, length and validation results; manual CV quality comparisons still need human review. Both requested entries have nonzero token pricing; no-key mode supports local document work only. A server key can fund requests from authenticated users with access to this panel.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:296ce63ec73e52c6e86a4edb33f9bd6ac9309658bc1c47d3dcee33c129f79245 -->

The production profile uses a direct `mongodb://` URI without OIDC. The installed MongoDB 6.x driver still has the [SRV validation](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c) and [OIDC host validation](https://github.com/advisories/GHSA-c5cf-gf4q-92vj) advisories. Keep these connection constraints until a patched driver upgrade passes compatibility tests.

PDF exports use embedded DejaVu for supported scripts and a Japanese CID font for supported Japanese text. Japanese display depends on the PDF viewer’s font substitution; the exporter checks searchable text. Export right-to-left drafts as DOCX because the PDF renderer does not reliably support their shaping and reading order.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:226d2fd2a5d2a0ff38daac5772d0de638f319c3846f377232473ca2b4b198822 -->

### Storage privacy and recovery

CV chat attachments are restricted to local storage or Azure Blob storage whose container passes the privacy check below. Firebase, CloudFront and S3 are rejected for CV attachments until their effective read access can be verified; other LibreChat file workflows are unchanged. Uncheck **Attach to the latest reply in this chat** to download a PDF or DOCX directly instead. Existing files are not made private or removed by this restriction.

For Azure CV attachments, use a private container and disable anonymous blob access at the storage account. The CV upload checks the container's actual access before writing and rejects public containers or missing permission to inspect their properties. Existing public containers are not modified by the application; review their access and any already uploaded files before using them for CVs.

An interrupted export whose write reports success or failure can be reclaimed through normal storage cleanup if no attachment was published. If the API process dies before releasing its provisioning claim, the pending record and write claim remain. Have an operator quiesce the writer and confirm there are no in-flight provider operations before reconciling the pending record and object. Do not clear a claim based only on its age.

Each document worker permits at most one in-flight job per account and two overall. Saturated workers return a retryable 429. CV document and assistance requests use independent per-user counters. Configure their limits in the YAML file selected by `CONFIG_PATH`:

```yaml
rateLimits:
  cvDocuments:
    userMax: 120
    userWindowInMinutes: 15
  cvAssist:
    userMax: 40
    userWindowInMinutes: 1
```

Both CV Compose profiles set `CONFIG_PATH` to `/app/config/pirouter.yaml` inside the image. Add this block to the checked-out `config/pirouter.yaml` and rebuild the API image with the appropriate profile, or mount an updated configuration at that path. Editing an unrelated `librechat.yaml` has no effect on these profiles. For a direct Node deployment, edit the file specified by its `CONFIG_PATH`.

Maximums must be positive whole numbers. Document windows must be positive whole minutes; assistance windows may be fractional. YAML values override the corresponding `CV_DOCUMENT_USER_MAX`, `CV_DOCUMENT_USER_WINDOW`, `CV_ASSIST_USER_MAX`, and `CV_ASSIST_USER_WINDOW` environment variables. The local CV Compose profile passes its configured `env_file` to the API. The production profile uses `--env-file` for Compose interpolation but does not pass these four variables to the container: to use them there, add the desired variables under the API service `environment` in a Compose override and include that override when starting the stack. Setting them only in `cv.env` is not enough. When a CV-specific value is absent, the document limit falls back to `FILE_USAGE_USER_MAX` or `FILE_USAGE_USER_WINDOW`, and assistance falls back to `MESSAGE_USER_MAX` or `MESSAGE_USER_WINDOW`; defaults are 120 requests per 15 minutes and 40 requests per minute respectively. Restart the API after changing its configuration.

## Optional isolated Python

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:de67667b8ef544285518e151159f5b339c1fea664c27653530f4baaab9691fb6 -->

LibreChat's native Agent Code API uses its own session, file and sandbox services (`LIBRECHAT_CODE_BASEURL`, `LIBRECHAT_CODE_API_KEY`); do not point it at the document route. This workspace offers a separate local Python action for trusted signed-in users. Production Compose leaves this action disabled. It runs document parsing and export in a separate offline container without provider credentials or upload volumes. Local development without `CV_DOCUMENT_SOCKET` runs the document helper as the API user.

For trusted local use only, create a dedicated worker account with a separate rootless Docker daemon and enforced cgroup limits. As that account, build `docker build -f scripts/Dockerfile.interpreter -t librechat-cv-python:local .` and run `node scripts/cv-worker.cjs python /run/cv-python/jobs.sock` with DOCKER_HOST pointing to its daemon. Use a private setgid directory owned by the worker, with group traversal only for the API. Remove stale sockets only after stopping the worker. Give the API access to the jobs socket only and set `CV_INTERPRETER_SOCKET=/run/cv-python/jobs.sock` and `CV_ENABLE_PYTHON=true`. Never give LibreChat Docker access or run the interpreter directly on the host.

The only data passed to a new job is the draft as `text` and the submitted code. No automatic execution of AI output. The container has no network or host mounts, a read-only root, bounded temporary storage, process, CPU, address space and output limits and a 15-second deadline. Container isolation shares a kernel; use a dedicated VM for untrusted tenants.

<!-- /coderabbit-ai-generated:v1 -->

Use `print()` for text to review and export. CSV/XLSX rows are tab separated after import. To make a downloadable chart:

```python
import matplotlib.pyplot as plt
plt.bar(['Lines', 'Words'], [len(text.splitlines()), len(text.split())])
plt.savefig('chart.png')
```

## Cost and checks

The practical no-subscription option is one existing computer with local MongoDB, local files, a running Docker daemon for optional jobs and a trusted private connection. Availability depends on power, backups and uptime. For iPhone access use an existing HTTPS reverse proxy or a private network with trusted TLS, matching domain settings and secure cookies. No public HTTPS endpoint is provisioned here. GitHub Codespaces is a development environment. [Render free web services](https://render.com/docs/free) sleep after inactivity and have ephemeral storage. [Atlas free clusters](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) have storage and operational limits and do not host uploads or sandbox jobs. Neither provides this entire always-on stack for free. Keep usage-based services disabled without explicit budget.

Run `npm run test:cv` with the Python environment activated and `node --test scripts/test-cv-api.cjs` after building packages. These checks use synthetic fixtures, not a live provider.
