# Security Policy

The **VS Code Spaces** maintainers take security seriously across main-process window isolation, local protocol filtering, shell environment propagation, and Remote-SSH connections.

## Supported Versions

Security fixes are applied to the active `main` branch. Users building from source are encouraged to stay up to date with `main`.

| Branch / Version | Supported |
|---|---|
| `main` (`1.145.x`) | ✅ Actively maintained |
| Older feature branches / forks | ❌ Unsupported |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

Instead, please submit a private vulnerability report via GitHub Security Advisories:

- 👉 [Report a Security Vulnerability](https://github.com/Lokknath/vscode-spaces/security/advisories/new)

When reporting an issue, please include as much detail as possible:
- Description of the vulnerability and potential security impact (e.g., `vscode-file://` frame access, IPC cloning/channel exposure, Remote-SSH tunnel forwarding, or CLI launcher argument injection)
- OS version, VS Code Spaces commit hash (`git rev-parse --short HEAD`), and launch mode (`VS Code Spaces.app`, `code-spaces`, or `./scripts/code.sh`)
- Minimal reproduction steps or proof-of-concept

## Security Boundaries & Design Notes

- Internal `vscode-file://` asset access in the main process is gated via `isAllowedVsCodeFileRequest` to verified VS Code renderer/worker webContents while denying webviews and untrusted origins.
- Built-in SSH / workspace compatibility patches never collect telemetry or phone home, and preserve existing user JSONC settings safely.
