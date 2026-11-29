# Getting Help & Support

Thank you for using **VS Code Spaces**! Here are the fastest ways to find answers, troubleshoot issues, or get support:

## Documentation & Guides

- **[README](README.md)** — Installation, daily workflows, keyboard shortcuts, and default settings
- **[SSH Spaces Guide](docs/ssh-spaces-guide.md)** — Connecting to remote servers, SSH config wildcards, and port-forwarding notes
- **[Spaces Architecture Notes](docs/spaces-architecture-notes.md)** — Deep dive into window swapping, PTY persistence, and resource optimization

## Troubleshooting Quick Checks

1. **Building / Updating from Source**:
   Run:
   ```bash
   npm run transpile-client && npm run build-fast-extensions
   ./scripts/install-mac-app.sh   # macOS bundle refresh
   ```
2. **SSH Connection Issues**:
   Confirm `remote.SSH.useExecServer` is `false` in `settings.json` and review `~/.ssh/config` host entries per [SSH Spaces Guide](docs/ssh-spaces-guide.md).
3. **Inspection Logs**:
   Open **Help → Toggle Developer Tools** or inspect the session `main.log` inside your Code OSS logs directory before filing an issue.

## Opening an Issue

- **Bug Reports**: [Report a bug](https://github.com/Lokknath/vscode-spaces/issues/new?template=bug_report.yml)
- **Feature Requests**: [Suggest a feature](https://github.com/Lokknath/vscode-spaces/issues/new?template=feature_request.yml)
- **Security Vulnerabilities**: Report privately via [Security Advisories](https://github.com/Lokknath/vscode-spaces/security/advisories/new) instead of public issues.
