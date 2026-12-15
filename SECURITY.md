# Security Policy

## Supported Versions

Security fixes are applied to the latest release on the `main` branch.

| Version | Supported |
| --- | --- |
| `0.1.x` / `main` | :white_check_mark: |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through **[GitHub Security Advisories](https://github.com/lkw0831/AITownGame/security/advisories/new)** on this repository. Include:

- A clear description of the vulnerability and its potential impact
- Steps to reproduce or a minimal proof of concept
- Affected file paths, endpoints, or configuration options (if known)

You can expect an initial acknowledgment within **72 hours**, followed by status updates as a fix is prepared and released.

## Security Scope & Deployment Notes

AITownGame is designed for self-hosting and interacts with external LLM APIs, web URLs, and multi-user sessions. When deploying publicly, we strongly recommend:

1. **Set `EDITOR_TOKEN`** in `.env` so remote LLM/TTS configuration endpoints and the `F9` debug inspector require admin authentication.
2. **Set `AUTH_SECRET`** to a strong random value (and optionally `INVITE_CODE` for private communities).
3. **Never expose `.env` or `data-diorama/`** over static web hosting — SQLite files may store user accounts and configured provider keys.
4. **URL Reading (`phone_search`)**: Report any SSRF bypass, private-network reachability issue, or HTML/prompt-injection boundary bug privately using the advisory link above.
