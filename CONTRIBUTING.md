# Contributing to VS Code Spaces

Thank you for your interest in contributing to **VS Code Spaces**!

This repository is an MIT-licensed fork of open-source Code - OSS built around single-frame multi-workspace orchestration (**Spaces**), background resource optimization, and Remote-SSH support. By participating, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Reporting Bugs & Suggesting Features

Before opening an issue on [GitHub Issues](https://github.com/Lokknath/vscode-spaces/issues), please review [SUPPORT.md](SUPPORT.md) and search existing issues to avoid duplicates.

- **Bug Report**: [File via template](https://github.com/Lokknath/vscode-spaces/issues/new?template=bug_report.yml)
- **Feature Request**: [Suggest an enhancement](https://github.com/Lokknath/vscode-spaces/issues/new?template=feature_request.yml)
- **Security Vulnerability**: Please report privately via [Security Advisories](https://github.com/Lokknath/vscode-spaces/security/advisories/new) (see [SECURITY.md](SECURITY.md))

---

## Development Setup

### Prerequisites
- **Node.js**: `24.18.0` (matching [`.nvmrc`](.nvmrc))
- **macOS**: Xcode Command Line Tools + Python 3
- **Git**

### Build from Source

```bash
git clone https://github.com/Lokknath/vscode-spaces.git
cd vscode-spaces
npm install
npm run electron
npm run transpile-client
npm run build-fast-extensions
```

Refresh `/Applications/VS Code Spaces.app` and the `code-spaces` CLI on macOS:

```bash
./scripts/install-mac-app.sh
```

---

## Verification Checklist

Please review [`.github/copilot-instructions.md`](.github/copilot-instructions.md) for codebase architecture conventions and clean-layering rules, then verify your changes before opening a pull request:

```bash
# Client transpile
npm run transpile-client

# ESLint on touched TypeScript files
npx eslint src/vs/platform/spaces/ src/vs/workbench/contrib/spaces/ src/vs/workbench/services/spaces/

# Shell syntax checks (if launcher/packaging scripts changed)
bash -n code-spaces resources/darwin/bin/code-spaces-mac scripts/install-mac-app.sh test/spaces/test-like-user.sh test/spaces/launch-validation.sh

# Headless Spaces unit tests
VSCODE_SKIP_PRELAUNCH=1 ./scripts/test.sh --grep "Spaces"

# Live GUI verification (launches isolated temporary windows)
./test/spaces/test-like-user.sh
node --experimental-strip-types test/spaces/stressSpaces.ts --self-hosted
```

---

## Pull Requests & Licensing

- Branch from `main` and keep commits focused.
- Update [README.md](README.md), [CHANGELOG.md](CHANGELOG.md), or [docs/](docs/) when changing user-facing features, settings, or commands.
- All contributions submitted to this repository are licensed under the [MIT License](LICENSE.txt).
