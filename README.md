# VS Code Spaces

<p align="center">
  <img src="docs/images/code-spaces-icon.png" width="128" height="128" alt="VS Code Spaces Logo" />
</p>

<p align="center">
  <strong>Multiple full workspaces in a single OS window.</strong><br>
  Zero workspace reloading. Zero state loss. Background resource optimization. Native SSH Spaces.
</p>

<p align="center">
  <a href="#why-vs-code-spaces">Why Spaces</a> •
  <a href="#key-features">Features</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#quick-start--installation">Quick Start</a> •
  <a href="#daily-workflows">Workflows</a> •
  <a href="#ssh-spaces--remote-development">SSH Spaces</a> •
  <a href="#keyboard-shortcuts">Shortcuts</a> •
  <a href="#settings-reference">Settings</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.145.0-blue.svg" alt="Version 1.145.0">
  <img src="https://img.shields.io/badge/node-24.18.0-brightgreen.svg" alt="Node 24.18.0">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey.svg" alt="Platforms">
  <img src="https://img.shields.io/badge/license-MIT-green.svg" alt="License MIT">
  <img src="https://img.shields.io/badge/spaces-zero--reload-brightgreen.svg" alt="Zero Reload">
</p>

---

## Why VS Code Spaces?

<p align="center">
  <img src="docs/images/vscode-spaces-hero.png" width="100%" alt="VS Code Spaces Interface" />
</p>

Traditional editor workflows force a frustrating compromise:

| Workflow | Desktop Clutter | State & Terminal Survival | Extension Isolation | Background CPU |
|---|---|---|---|---|
| **Multiple OS Windows** | Clutters Mission Control, Dock & `⌘ Tab` | Kept alive | Isolated | Full active rendering per window |
| **Single-Window Folder Reload** | 1 window | Destroys terminals, dev servers & undo stack | Reloaded on every switch | N/A |
| **Multi-Root Workspaces** | 1 window | Merged view | Shared extension host, noisy SCM & searches | Single window |
| **VS Code Spaces** | **1 visible OS window frame** | **Zero reload — terminals, AI agents & editors stay live** | **100% isolated Extension Host & storage per Space** | **Hidden local renderers throttled (~0% UI CPU)** |

**VS Code Spaces** gives each project, Git worktree, or remote SSH server its own isolated workspace runtime ("Space") while displaying only the active Space inside a shared OS window frame. Switching Spaces is instant with zero reload.

---

## Key Features

- **Single Visible Window Frame**: Keep your desktop, Dock, and Mission Control uncluttered while working across 5+ concurrent projects, empty scratchpads, or remote servers.
- **Instant Zero-Reload Switching**: Editor tabs, cursor positions, undo stacks, git views, search results, and extensions remain mounted and untouched across switches.
- **Persistent Terminals & Long-Running Tasks**: Dev servers (`tsc -w`, `npm run dev`), test watchers, and AI CLI agents stay alive inside global PTY sessions even while their Space is hidden.
- **Background Resource Optimization Engine**:
  - Local hidden Spaces have Chromium compositing hidden and renderer timers throttled (`setBackgroundThrottling(true)`), keeping background UI CPU minimal while extension hosts and terminals keep running.
  - Background **Remote / SSH Spaces** intentionally skip renderer throttling so SSH WebSocket keepalives and dynamic port forwarding never stall when you switch to a local Space.
  - Close finished Spaces anytime with **Close Inactive Spaces** to immediately reclaim memory.
- **Unified Add New Space Picker (`+`)**: Launch a **New Empty Space**, **Open Folder as New Space**, **Open Remote / SSH as New Space**, **Create Space from Git Worktree**, or **Open Workspace as New Space** from the title bar `+` button.
- **Git Worktree Spaces**: Spin up an isolated Git worktree for any branch (`<repo>-worktree-<branch>`) directly from the Spaces picker without stashing or interrupting your main checkout.
- **Native macOS App Bundle & Full-Screen Support**: Includes `CodeSpaces.icns`, `/Applications/VS Code Spaces.app`, `code-spaces` CLI, native macOS full-screen (`window.nativeFullScreen: true`), Dock reveal, and state persistence across restarts.

---

## Architecture

<p align="center">
  <img src="docs/images/vscode-spaces-architecture.png" width="100%" alt="VS Code Spaces Architecture Diagram" />
</p>

### How Spaces Work Under the Hood

1. **Process Isolation**: Each Space wraps a `CodeWindow` with its own renderer process, isolated Extension Host utility process, and workspace storage (`state.vscdb`), preventing extension singleton or language-server collisions.
2. **Zero-Reload Window Swapping**: `SpacesMainService` synchronizes frame bounds and swaps visibility without unloading (`UnloadReason.LOAD`), tracking `fullScreenSpaces` cleanly across transitions (`native` and `simple` macOS full-screen).
3. **PTY Host Continuity & Canvas Refresh**: Integrated terminal processes remain bound to the shared PTY host by workspace ID. When returning to a Space, `SpacesContribution` refreshes active xterm views (`xterm.refresh(...)` / `forceRedraw()`) so buffered background output renders cleanly without blank canvases.
4. **Attention Surfacing & Silent Cleanup**: Background modal dialogs or attention requests surface indicators on the active Space's title bar badge and bounce the Dock icon until you switch back. Finished background Spaces can be closed silently without flashing each window.

For deep design details, see [Spaces Architecture Notes](docs/spaces-architecture-notes.md).

---

## Quick Start & Installation

### Prerequisites

- **Node.js**: `24.18.0` (matches [`.nvmrc`](.nvmrc))
- **macOS**: Xcode Command Line Tools + Python 3 (for native modules and icon packaging)
- **Git**: Installed on `PATH`

### Option 1: Install macOS App Bundle (Recommended on macOS)

```bash
git clone https://github.com/Lokknath/vscode-spaces.git
cd vscode-spaces
npm install
npm run electron
npm run transpile-client
npm run build-fast-extensions
./scripts/install-mac-app.sh
```

This builds and codesigns `/Applications/VS Code Spaces.app`, registers LaunchServices/Spotlight metadata, and installs the `code-spaces` CLI launcher (e.g. `~/.local/bin/code-spaces`).

Launch from anywhere:

```bash
code-spaces ~/my-project
```

### Option 2: Run Directly From Sources (macOS / Linux / Windows)

```bash
git clone https://github.com/Lokknath/vscode-spaces.git
cd vscode-spaces
npm install
npm run electron
npm run transpile-client
npm run build-fast-extensions
```

Then start VS Code Spaces:

- **macOS**: `./code-spaces ~/my-project`
- **Linux**: `./scripts/code.sh ~/my-project`
- **Windows**: `.\scripts\code.bat C:\path\to\project`

---

## Daily Workflows

- **Switch Spaces**: Click any Space pill in the title bar or press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>S</kbd> (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd> on Linux/Windows), or jump straight to Spaces 1–9 with <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>1</kbd>–<kbd>9</kbd>.
- **Bounce Between Two Projects**: Press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>Tab</kbd> to toggle to your previously active Space.
- **Create or Attach a New Space**: Click <kbd>+</kbd> in the Spaces title bar (or run **Spaces: Add New Space...**) to pick an empty Space, local folder, multi-root workspace, SSH host, or fresh Git worktree branch.
- **Manage / Clean Up**: Press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>M</kbd> to rename, open on GitHub, or close Spaces, or run **Spaces: Close Inactive Spaces** to close all hidden Spaces and reclaim RAM while keeping only the active Space open.

---

## SSH Spaces & Remote Development

VS Code Spaces supports Remote-SSH development inside Spaces without requiring proprietary Microsoft signing binaries:

- **Direct SSH CLI Launch**:
  ```bash
  code-spaces --remote ssh-remote+prod-server /var/www/application
  ```
- **From Inside the Editor**: Run **Remote-SSH: Connect to Host...** or choose **Open Remote / SSH as New Space...** from the <kbd>+</kbd> menu.
- **Built-in Reliability Fixes**:
  - Defaults `remote.SSH.useExecServer` to `false` and automatically patches compatible Remote-SSH / Minimatch modules for `Include` SSH config wildcards.
  - Safely clones `process.env` across shell-env IPC fallbacks and preserves `--remote ssh-remote+<host> <path>` arguments in the bundled `.app` launcher.
  - Keeps remote Spaces exempt from background renderer throttling so SSH tunnels and dynamic port forwarding remain responsive across Space switches.

Read the full [SSH Spaces Guide](docs/ssh-spaces-guide.md) for setup and troubleshooting details.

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

Default configuration populated non-destructively by the launchers in your `settings.json`:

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

- **Spaces Unit Tests**:
  ```bash
  ./scripts/test.sh --grep "Spaces"
  ```
- **Lint & Shell Syntax Checks**:
  ```bash
  npx eslint src/vs/platform/spaces/ src/vs/workbench/contrib/spaces/ src/vs/workbench/services/spaces/
  bash -n code-spaces resources/darwin/bin/code-spaces-mac scripts/install-mac-app.sh test/spaces/test-like-user.sh
  ```
- **Live Lifecycle & Multi-Space Stress Tests** *(launches real Electron windows in an isolated temp profile)*:
  ```bash
  ./test/spaces/test-like-user.sh
  node --experimental-strip-types test/spaces/stressSpaces.ts --self-hosted
  ```

---

## Contributing & Support

- **Bug Reports & Feature Requests**: [Open an issue](https://github.com/Lokknath/vscode-spaces/issues)
- **Contributing Guidelines**: See [CONTRIBUTING.md](CONTRIBUTING.md) and [Coding Guidelines](.github/copilot-instructions.md)

## License

This project is licensed under the [MIT License](LICENSE.txt).
Built on Code - OSS. Visual Studio Code and Code - OSS are trademarks of Microsoft Corporation.
