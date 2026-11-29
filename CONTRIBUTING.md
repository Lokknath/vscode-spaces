# Contributing to VS Code Spaces

Thank you for your interest in contributing to **VS Code Spaces**!

This repository is a fork of open-source Code - OSS built around single-frame multi-workspace orchestration (**Spaces**), background resource optimization, and Remote-SSH support.

---

## Reporting Issues

Before opening an issue on [GitHub Issues](https://github.com/Lokknath/vscode-spaces/issues), please search existing issues to avoid duplicates.

When submitting a bug report, include:
- **Version / Commit**: `git rev-parse --short HEAD` (or *About VS Code Spaces*)
- **Operating System** and **Launch Mode** (`VS Code Spaces.app`, `code-spaces`, or `./scripts/code.sh`)
- **Workspace Context**: Local folder, Git worktree, empty Space, or SSH Remote
- **Steps to Reproduce** along with expected vs. actual behavior
- Relevant logs from **Help → Toggle Developer Tools** or the session `main.log`

---

## Development Setup

### Prerequisites
- **Node.js**: `24.18.0` (see [`.nvmrc`](.nvmrc))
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

To install/refresh the macOS bundle (`/Applications/VS Code Spaces.app`) and `code-spaces` CLI:

```bash
./scripts/install-mac-app.sh
```

---

## Coding Guidelines & Verification

Please review [`.github/copilot-instructions.md`](.github/copilot-instructions.md) for codebase architecture conventions and clean-layering rules.

Run these checks before opening a pull request:

1. **Client transpile**:
   ```bash
   npm run transpile-client
   ```
2. **ESLint on touched files**:
   ```bash
   npx eslint src/vs/platform/spaces/ src/vs/workbench/contrib/spaces/ src/vs/workbench/services/spaces/
   ```
3. **Shell syntax checks** (if launcher or packaging scripts changed):
   ```bash
   bash -n code-spaces resources/darwin/bin/code-spaces-mac scripts/install-mac-app.sh test/spaces/test-like-user.sh test/spaces/launch-validation.sh
   ```
4. **Spaces unit tests**:
   ```bash
   VSCODE_SKIP_PRELAUNCH=1 ./scripts/test.sh --grep "Spaces"
   ```
5. **End-to-end GUI validation** (launches temporary Electron windows cleanly in `/tmp`):
   ```bash
   ./test/spaces/test-like-user.sh
   node --experimental-strip-types test/spaces/stressSpaces.ts --self-hosted
   ```

---

## Pull Requests

- Branch from `main`.
- Keep commits focused and well-scoped.
- Update [README.md](README.md) or [docs/](docs/) when adding user-facing commands, shortcuts, or settings.
