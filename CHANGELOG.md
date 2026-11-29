# Changelog

All notable changes to **VS Code Spaces** are documented in this file.

## [1.145.0] - 2026-11-29

### Added
- Unified **Add New Space...** picker (`+` title bar button & `workbench.action.spaces.addNewSpace`) supporting New Empty Space, Open Folder, Open Remote / SSH, Create Space from Git Worktree, and Open Workspace.
- **Git Worktree Spaces**: create isolated branch worktrees directly from the Spaces picker (`<repo>-worktree-<branch>`).
- **Spaces: Close Inactive Spaces** bulk cleanup with async close settle polling and safe dirty-prompt surfacing.
- Live multi-Space stress test harness (`test/spaces/stressSpaces.ts`) and expanded Electron main/workbench unit tests (`69` passing).
- Public GitHub repository setup (`product.json` issue URL, MIT policy, security policy, code of conduct, support guide, and structured YAML issue/PR templates).

### Fixed
- **Blank Terminal Canvas**: fixed `isBuiltProduct()` in `src/vs/amdX.ts` under `VSCODE_DEV` so `@xterm/xterm` resolves workspace `node_modules` reliably, and hardened `isAllowedVsCodeFileRequest` in `src/vs/code/electron-main/app.ts`.
- **Built-in Extensions**: compiled `out/` bundles and fixed language-server / git dependencies across built-in extensions (`microsoft-authentication`, `typescript-language-features`, `github-authentication`, `markdown-language-features`, `terminal-suggest`, `php-language-features`, `git`, `github`, `mermaid-markdown-features`, `html-language-features`, `json-language-features`).
- **macOS Full-Screen Transitions**: restored `window.nativeFullScreen: true` default, removed forced `nativeFullScreen: false` launcher overrides, and preserved `fullScreenSpaces` state across Space switches without black screens.
- **Remote-SSH Keepalive & CLI Launchers**: prevented `setBackgroundThrottling(true)` on remote-authority Spaces so dynamic SSH port forwarding does not stall when backgrounded; fixed `shellEnv` IPC cloning fallbacks and bundled `.app` `--remote` argument parsing; replaced destructive `JSON.parse` launcher writes with JSONC-safe patching.
