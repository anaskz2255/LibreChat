# LibreChat Code Interpreter setup

LibreChat v0.8.9 delegates code execution to the separate official
`LibreChat-AI/code-interpreter` project. It must not be added as an in-process
feature because execution is an untrusted-code boundary.

## Requirements

- Pin the official Code Interpreter tagged release; do not deploy `main`.
- Run the API, Redis, file server, tool-call server, and sandbox worker.
- Use KVM/microVM isolation for untrusted code when the host exposes `/dev/kvm`.
- Use a separate VM or remote bridge rather than exposing the sandbox worker to
  public inbound traffic.
- Give Redis/file-server the same durable Redis and persistent storage.
- Generate and store a strong Code API key and bridge token.
- Terminate HTTPS at a reverse proxy in front of LibreChat and Code API.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:db0e3301990a11e211d08899d78295a4b4d9789ba029a7b0dfd0b88886cc69f5 -->

## LibreChat environment

Before enabling JWT, set `CODEAPI_JWT_PRIVATE_KEY_BASE64` in LibreChat's backend secret store to the base64 encoding of the private signing key PEM. Configure the matching public verification key on the Code API. Keep the signing key out of the worker and repository.

<!-- /coderabbit-ai-generated:v1 -->

```dotenv
LIBRECHAT_CODE_API_KEY=<generated-secret>
LIBRECHAT_CODE_BASEURL=https://code.example.com/v1
LIBRECHAT_CODE_BASEURL_STATEFUL=https://code.example.com/v1
CODEAPI_JWT_ENABLED=true
```

The Code Interpreter deployment should use the matching authentication mode
documented by that release. LibreChat's public verifier must match the Code
API authentication configuration.

## PDF/DOCX packages

Install document dependencies only in the sandbox image or package-init
environment:

```text
python-docx
reportlab
pypdf
```

The repository script at `scripts/cv_document_generator.py` is the
portable testable implementation. Before a production agent can return attachments,
verify that the sandbox result importer is configured and test an execution that
returns both files.

## Verification gate

Do not mark this feature complete until:

1. `/v1/health` passes with Redis and file-server checks.
2. a sandbox run executes Python.
3. `import reportlab` and `import docx` both succeed.
4. the sandbox creates a PDF and DOCX.
5. LibreChat receives both files as execution outputs.
6. an iPhone can download both files.
