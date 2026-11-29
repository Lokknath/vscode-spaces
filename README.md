<div align="center">

<img src="docs/images/code-spaces-icon.png" width="120" height="120" alt="VS Code Spaces" />

# VS Code Spaces

**Multiple full VS Code workspaces inside a single OS window frame.**  
*Zero workspace reload · Persistent PTYs & AI agents · Background throttling · Native SSH Spaces*

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](LICENSE.txt)
[![Version](https://img.shields.io/badge/Version-1.145.0-informational?style=for-the-badge)](CHANGELOG.md)
[![Node](https://img.shields.io/badge/Node-24.18.0-339933?style=for-the-badge&logo=node.js&logoColor=white)](.nvmrc)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey?style=for-the-badge)](#quick-start)

[![GitHub Stars](https://img.shields.io/github/stars/Lokknath/vscode-spaces?style=social)](https://github.com/Lokknath/vscode-spaces/stargazers)
[![GitHub Issues](https://img.shields.io/github/issues/Lokknath/vscode-spaces)](https://github.com/Lokknath/vscode-spaces/issues)
[![GitHub Last Commit](https://img.shields.io/github/last-commit/Lokknath/vscode-spaces)](https://github.com/Lokknath/vscode-spaces/commits/main)

<p>
  <a href="#overview">Overview</a> •
  <a href="#why-teams--power-users-love-vs-code-spaces">Advantages & Use Cases</a> •
  <a href="#exclusive-parallel-ai-sessions-across-workspaces">Parallel AI Sessions</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#ssh-spaces">SSH Spaces</a> •
  <a href="#keyboard-shortcuts">Shortcuts</a> •
  <a href="#settings-reference">Settings</a>
</p>

</div>

---

## Overview

<p align="center">
  <img src="docs/images/vscode-spaces-hero.png" width="100%" alt="VS Code Spaces Interface" />
</p>

Opening many repositories normally leaves two poor choices: **window sprawl** across Mission Control / Task Switchers, or **folder reloads** that tear down running terminals, dev watchers, and long-running AI agent sessions.

**VS Code Spaces** solves both by keeping each workspace in its own isolated runtime ("Space") behind **one visible OS window frame**. Switching between projects, Git worktrees, empty scratchpads, and Remote-SSH servers is instantaneous with zero state loss.

| Workflow | OS Window Clutter | State & Terminal Survival | Extension Isolation | Background CPU |
|---|---|---|---|---|
| **Multiple OS Windows** | Sprawl across Mission Control & Dock | Kept alive | Isolated | Full active rendering per window |
| **Single-Window Folder Reload** | 1 window | Destroys terminals, dev servers & undo stack | Reloaded on every switch | N/A |
| **Multi-Root Workspaces** | 1 window | Merged view | Shared extension host, noisy search & SCM | Single window |
| **VS Code Spaces** | **1 visible OS window frame** | **Zero reload — terminals, AI agents & editors stay live** | **100% isolated Extension Host & storage per Space** | **Hidden local renderers throttled (~0% UI CPU)** |

---

## Exclusive: Parallel AI Sessions Across Workspaces

> **Run multiple independent AI coding agents simultaneously across separate workspaces — all inside one clean window frame.**

Standard editors either terminate running terminal agents when you switch folders or mix extensions and files inside a single multi-root window. **VS Code Spaces** gives every workspace its own isolated JavaScript realm, Extension Host, storage database (`state.vscdb`), and uninterrupted PTY terminal sessions:

- **Parallel Multi-Agent Execution**: Keep an AI session (such as **Claude Code**, **Codex CLI**, **Gemini CLI**, or chat extensions) actively editing, running tests, and streaming build output in *Space A (`backend-api`)* while you launch a second agent in *Space B (`frontend-web`)* or *Space C (`repo-worktree-auth`)* — **none of them pause, reload, or cross-contaminate context**.
- **Zero Extension & Chat State Collisions**: Each Space runs an isolated Extension Host, so agent state, LSP indices, git status, and extension singletons stay strictly scoped to their workspace.
- **Uninterrupted Background Streaming & Attention Alerts**: When a hidden Space's AI task finishes, hits a permission prompt, or spawns a modal confirmation, VS Code Spaces keeps the PTY alive, surfaces a title bar attention badge, and bounces the Dock icon without pulling you out of your active editor.
- **Pair with Git Worktree Spaces**: Spawn 2–4 isolated Git worktrees from the **`+`** menu and run parallel AI tasks on separate branches concurrently inside a single window frame, without `git stash` or branch conflicts.

---

## Why Teams & Power Users Love VS Code Spaces

### Core Advantages

- **Single-Window Clarity with Multi-Window Power**: Replace 6–10 overlapping OS windows in Mission Control and `⌘ Tab` with one crisp window frame while retaining true per-workspace process isolation.
- **CPU Efficiency Under Load**: Hidden local Spaces stop compositing and enable Chromium renderer timer throttling (`setBackgroundThrottling`), dropping background UI CPU to near zero while compilers, test watchers, and agents keep ticking at full speed.
- **Always-On Remote Tunnels**: Background **Remote / SSH Spaces** bypass renderer throttling automatically so SSH keepalives and dynamic port forwarding remain responsive when you hop back to local work.
- **Deterministic Clean Slate**: Finish a task or PR review and run **Spaces: Close Inactive Spaces** to tear down idle background processes and reclaim RAM in seconds.

### Real-World Use Cases

| Use Case | How VS Code Spaces Helps |
|---|---|
| **Parallel AI Agent Workflows** | Run separate Claude Code / Codex / Copilot sessions across microservices or Git worktree branches at the same time with zero context mixing and uninterrupted terminal execution. |
| **Microservices & Full-Stack Dev** | Keep `api`, `web`, `mobile`, and `infra` open side-by-side with independent `tsc -w`, Docker Compose logs, and debuggers — switching in milliseconds with zero reload. |
| **Zero-Interruption PR Reviews** | Open a colleague's PR in an isolated **Git Worktree Space** via `+`, run tests in its dedicated terminal, review diffs, and close that Space afterward without touching your main branch checkout. |
| **Local + Production SSH Side-by-Side** | Connect to remote staging/prod Linux boxes over SSH in dedicated Spaces right next to your local docs and runbooks, keeping remote terminals and tunnels alive across switches. |
| **Clean Focused Deep Work** | Use native macOS full-screen (`⌘ ⌃ F`) without fighting separate desktop Mission Control spaces for every repository — `SpacesMainService` preserves full-screen transitions seamlessly. |

---

## Key Features

- **Single Visible Window Frame** — Keep Mission Control and your Dock clean while juggling 5+ active projects, scratchpads, and SSH workspaces.
- **Instant Zero-Reload Switching** — Editor tabs, cursor history, undo stacks, SCM panels, and extensions stay mounted and ready across switches.
- **Persistent Terminals & Background Tasks** — Compilers (`tsc -w`, `npm run dev`), Docker logs, test runners, and AI CLI agents run continuously in shared PTY sessions while hidden.
- **Resource Optimization Engine** —
  - Local background Spaces are hidden from OS compositing and throttled (`setBackgroundThrottling(true)`), reducing idle UI CPU to ~0% while preserving isolated Extension Hosts and terminals.
  - Remote **SSH Spaces** (`window.remoteAuthority`) skip renderer throttling so WebSocket keepalives and dynamic port forwarding never stall when you switch to a local project.
  - Run **Spaces: Close Inactive Spaces** anytime to silently close background Spaces and reclaim RAM.
- **Unified Add New Space Picker (`+`)** — Create a **New Empty Space**, **Open Folder**, **Open Remote / SSH**, **Create Space from Git Worktree**, or **Open Workspace** directly from the title bar.
- **Git Worktree Spaces** — Spin up isolated branch worktrees (`<repo>-worktree-<branch>`) side-by-side without stashing uncommitted work.
- **Native macOS Integration** — Branded bundle (`/Applications/VS Code Spaces.app`), `code-spaces` CLI, native macOS full-screen support (`window.nativeFullScreen: true`), Dock attention bounce, and startup Space restoration.

---

## Architecture

<p align="center">
  <img src="docs/images/vscode-spaces-architecture.png" width="100%" alt="VS Code Spaces Architecture" />
</p>

1. **Process Isolation**: Each Space wraps a `CodeWindow` with an independent renderer, Extension Host utility process, and workspace storage (`state.vscdb`), preventing extension singletons or LSPs from colliding.
2. **Zero-Reload Window Swapping**: `SpacesMainService` synchronizes frame bounds and swaps window visibility without `UnloadReason.LOAD`, tracking `fullScreenSpaces` cleanly across `native` and `simple` macOS full-screen transitions.
3. **PTY Host Continuity & Canvas Refresh**: Terminal processes remain bound by workspace ID in the global PTY host. Switching back to a Space triggers typed xterm refreshes (`xterm.refresh(...)` / `forceRedraw()`) so buffered output renders cleanly without blank canvases.
4. **Attention Surfacing & Silent Cleanup**: Hidden modal/attention prompts surface indicators on the active Space title bar badge and bounce the Dock icon; background cleanup closes inactive Spaces silently unless a dirty file veto requires focus.

> See [Spaces Architecture Notes](docs/spaces-architecture-notes.md) for full implementation details.

---

## Quick Start

### Prerequisites

- **Node.js**: `24.18.0` (matching [`.nvmrc`](.nvmrc))
- **macOS**: Xcode Command Line Tools + Python 3
- **Git**: Available on `PATH`

### 1. Build & Install macOS App Bundle *(Recommended on macOS)*

```bash
git clone https://github.com/Lokknath/vscode-spaces.git
cd vscode-spaces
npm install
npm run electron
npm run transpile-client
npm run build-fast-extensions
./scripts/install-mac-app.sh
```

This codesigns and installs `/Applications/VS Code Spaces.app`, registers LaunchServices/Spotlight metadata, and installs the `code-spaces` CLI (e.g. `~/.local/bin/code-spaces`).

Launch a folder or workspace from anywhere:

```bash
code-spaces ~/my-project
```

<details>
<summary><strong>Run Directly From Sources (macOS / Linux / Windows)</strong></summary>

```bash
git clone https://github.com/Lokknath/vscode-spaces.git
cd vscode-spaces
npm install
npm run electron
npm run transpile-client
npm run build-fast-extensions
```

- **macOS**: `./code-spaces ~/my-project`
- **Linux**: `./scripts/code.sh ~/my-project`
- **Windows**: `.\scripts\code.bat C:\path\to\project`

</details>

---

## Daily Workflows

| Goal | Action |
|---|---|
| **Add a New Space** | Click **`+`** in the title bar or run **Spaces: Add New Space...** |
| **Switch Between Spaces** | Click a pill in the title bar, press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>S</kbd>, or <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>1</kbd>–<kbd>9</kbd> |
| **Bounce Between Last 2 Spaces** | Press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>Tab</kbd> |
| **Manage / Rename / GitHub / Close** | Press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>M</kbd> |
| **Reclaim Memory** | Command Palette → **Spaces: Close Inactive Spaces** |

---

## SSH Spaces

Connect to remote Linux/macOS hosts directly as isolated Spaces without requiring proprietary signing binaries:

```bash
code-spaces --remote ssh-remote+prod-server /var/www/application
```

Or select **Remote-SSH: Connect to Host...** / **Open Remote / SSH as New Space...** inside the editor.

<details>
<summary><strong>Built-in Remote-SSH & Launcher Compatibility Highlights</strong></summary>

- Defaults `remote.SSH.useExecServer` to `false` and automatically patches compatible Remote-SSH / Minimatch exports for `Include` SSH config wildcards.
- Clones `process.env` cleanly on shell-env IPC fallbacks and sets `VSCODE_SPACES_BUNDLED=1` so `--remote ssh-remote+<host> <path>` preserves both authority and folder path.
- Skips `setBackgroundThrottling(true)` on remote-authority windows so background SSH tunnels and dynamic port forwarding stay responsive.
- Full guide: [SSH Spaces Guide](docs/ssh-spaces-guide.md).

</details>

---

## Keyboard Shortcuts

| macOS | Linux / Windows | Action | Command ID |
|---|---|---|---|
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>S</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>S</kbd> | Open Spaces Quick Pick Switcher | `workbench.action.spaces.switchSpace` |
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>Tab</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Tab</kbd> | Toggle to Previous Active Space | `workbench.action.spaces.togglePreviousSpace` |
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>N</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>N</kbd> | Create New Empty Space | `workbench.action.spaces.newEmptySpace` |
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>M</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>M</kbd> | Manage Spaces (Rename, Remove, GitHub) | `workbench.action.spaces.listSpaces` |
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>1</kbd> .. <kbd>9</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>1</kbd> .. <kbd>9</kbd> | Switch Directly to Space #1 - #9 | `workbench.action.spaces.switchToSpace1`..`9` |
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>/</kbd> | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>/</kbd> | Spaces Shortcuts Cheatsheet | `workbench.action.spaces.showShortcuts` |
| Title Bar <kbd>+</kbd> | Title Bar <kbd>+</kbd> | Open **Add New Space...** Picker | `workbench.action.spaces.addNewSpace` |
| Command Palette | Command Palette | Close Inactive Background Spaces | `workbench.action.spaces.closeInactiveSpaces` |

---

## Settings Reference

Default configuration populated non-destructively (preserving comments and user overrides) by the launchers:

```jsonc
{
  "workbench.experimental.spaces.enabled": true,
  "workbench.experimental.spaces.resourceOptimization": true,
  "workbench.experimental.spaces.autoAdoptWindows": true,
  "workbench.experimental.spaces.restoreOnStartup": true,
  "workbench.experimental.spaces.focusEditorOnSwitch": true,
  "workbench.experimental.spaces.refreshTerminalsOnSwitch": true,
  "window.titleBarStyle": "custom",
  "window.nativeFullScreen": true,
  "window.restoreWindows": "preserve",
  "remote.SSH.useExecServer": false
}
```

---

## Verification & Testing

```bash
# 1. Headless unit & lifecycle tests (69 tests)
./scripts/test.sh --grep "Spaces"

# 2. TypeScript lint & launcher syntax verification
npx eslint src/vs/platform/spaces/ src/vs/workbench/contrib/spaces/ src/vs/workbench/services/spaces/
bash -n code-spaces resources/darwin/bin/code-spaces-mac scripts/install-mac-app.sh test/spaces/test-like-user.sh

# 3. Live multi-Space GUI & stress tests (isolated temp profile)
./test/spaces/test-like-user.sh
node --experimental-strip-types test/spaces/stressSpaces.ts --self-hosted
```

---

## Project Policies & Documentation

| Document | Purpose |
|---|---|
| [LICENSE.txt](LICENSE.txt) | MIT License & copyright attribution |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Build setup, coding conventions, PR & verification checklist |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Contributor Covenant v2.1 community standards |
| [SECURITY.md](SECURITY.md) | Supported versions & private vulnerability reporting policy |
| [SUPPORT.md](SUPPORT.md) | Troubleshooting tips & issue filing channels |
| [CHANGELOG.md](CHANGELOG.md) | Release notes & change history |
| [.github/CODEOWNERS](.github/CODEOWNERS) | Required maintainer review rules (`@Lokknath`) |

## License

Licensed under the [MIT License](LICENSE.txt).  
Built on open-source Code - OSS. Visual Studio Code and Code - OSS are trademarks of Microsoft Corporation.
