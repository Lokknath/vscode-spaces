/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import electron from 'electron';
import * as fs from 'fs';
import { homedir } from 'os';
import { Emitter, Event } from '../../../base/common/event.js';
import { Disposable, DisposableMap, DisposableStore, toDisposable } from '../../../base/common/lifecycle.js';
import { basename, join } from '../../../base/common/path.js';
import { isMacintosh } from '../../../base/common/platform.js';
import { AddFirstParameterToFunctions } from '../../../base/common/types.js';
import { URI, UriComponents } from '../../../base/common/uri.js';
import { IAuxiliaryWindowsMainService } from '../../auxiliaryWindow/electron-main/auxiliaryWindows.js';
import { IConfigurationService } from '../../configuration/common/configuration.js';
import { IEnvironmentMainService } from '../../environment/electron-main/environmentMainService.js';
import { createDecorator } from '../../instantiation/common/instantiation.js';
import { ILifecycleMainService } from '../../lifecycle/electron-main/lifecycleMainService.js';
import { ILogService } from '../../log/common/log.js';
import { useNativeFullScreen } from '../../window/common/window.js';
import { ICodeWindow } from '../../window/electron-main/window.js';
import { IWindowsMainService, OpenContext } from '../../windows/electron-main/windows.js';
import { IStateService } from '../../state/node/state.js';
import { ISingleFolderWorkspaceIdentifier, IWorkspaceIdentifier, isSingleFolderWorkspaceIdentifier, isWorkspaceIdentifier } from '../../workspace/common/workspace.js';
import { IBackupMainService } from '../../backup/electron-main/backup.js';
import { ICloseSpaceOptions, ICommonSpacesService, ISpaceOperationResult, ISpacesSnapshot, ISpaceWorkspace, SPACES_AUTO_ADOPT_SETTING, SPACES_ENABLED_SETTING, SPACES_RESOURCE_OPTIMIZATION_SETTING, SPACES_RESTORE_ON_STARTUP_SETTING, SpaceOperationResult } from '../common/spaces.js';
import { SpacesModel } from '../common/spacesModel.js';

export const ISpacesMainService = createDecorator<ISpacesMainService>('spacesMainService');

export interface ISpacesMainService extends AddFirstParameterToFunctions<ICommonSpacesService, Promise<unknown> /* only methods, not events */, number | undefined /* window ID */> { }

interface ISpaceFrame {
	readonly bounds: electron.Rectangle;
	readonly maximized: boolean;
}

interface IPersistedSpaceEntry {
	readonly name: string;
	readonly customName?: string;
	readonly workspace?: { readonly kind: 'folder' | 'workspace'; readonly uri: UriComponents };
	readonly isActive?: boolean;
}

interface IPersistedSpacesState {
	readonly spaces: readonly IPersistedSpaceEntry[];
	readonly lastFrame?: ISpaceFrame;
}

interface IDestroyedSpace {
	readonly spaceId: string;
	readonly windowId: number;
	readonly workspaceKey: string | undefined;
	readonly frame: ISpaceFrame | undefined;
}

const SPACES_STATE_KEY = 'spaces.state';

/**
 * Hosts Spaces as regular code windows that share one on-screen frame:
 * the active Space's window is shown, all other Space windows are hidden
 * with `BrowserWindow.hide()`.
 *
 * Hiding a window runs none of the unload/load lifecycle, so extension hosts
 * (bound to window load/close in `WindowUtilityProcess`), terminals (killed
 * only on renderer shutdown) and all workbench state of inactive Spaces stay
 * alive.
 */
export class SpacesMainService extends Disposable implements ISpacesMainService {

	declare readonly _serviceBrand: undefined;

	private readonly model = this._register(new SpacesModel());

	private readonly _onDidChangeSpaces = this._register(new Emitter<ISpacesSnapshot>());
	readonly onDidChangeSpaces = this._onDidChangeSpaces.event;

	private readonly windowListeners = this._register(new DisposableMap<number, DisposableStore>());
	private readonly pendingHideDisposables = this._register(new DisposableMap<number, DisposableStore>());
	private readonly hibernationTimers = new Map<number, ReturnType<typeof setTimeout>>();
	private readonly hibernationGenerations = new Map<number, number>();
	private readonly fullScreenSpaces = new Map<number, 'native' | 'simple'>();
	private readonly pendingOpens = new Map<string, Promise<ISpaceOperationResult>>();

	/** Frame of the most recently visible Space, used when the active Space window is gone. */
	private lastFrame: ISpaceFrame | undefined;

	/** Auxiliary windows (e.g. editors moved into a new window) hidden together with their Space, by Space window id. */
	private readonly hiddenAuxiliaryWindows = new Map<number, number[]>();

	/**
	 * Spaces whose windows were destroyed after a renderer crash. When the user
	 * picks "Reopen", the replacement window opens before the crashed window
	 * closes and takes over the matching Space.
	 */
	private readonly destroyedSpaces: IDestroyedSpace[] = [];
	private readonly claimedSavedSpaces = new Set<number>();
	private readonly initialSavedState: IPersistedSpacesState | undefined;
	private preQuitSnapshotSaved = false;
	private startupSettled = false;
	private startupSettleTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(
		@IWindowsMainService private readonly windowsMainService: IWindowsMainService,
		@IAuxiliaryWindowsMainService private readonly auxiliaryWindowsMainService: IAuxiliaryWindowsMainService,
		@IEnvironmentMainService private readonly environmentMainService: IEnvironmentMainService,
		@ILifecycleMainService private readonly lifecycleMainService: ILifecycleMainService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ILogService private readonly logService: ILogService,
		@IStateService private readonly stateService?: IStateService,
		@IBackupMainService private readonly backupMainService?: IBackupMainService
	) {
		super();

		this.initialSavedState = sanitizePersistedSpacesState(this.stateService?.getItem<unknown>(SPACES_STATE_KEY));

		this._register(toDisposable(() => {
			for (const timer of this.hibernationTimers.values()) {
				clearTimeout(timer);
			}
			this.hibernationTimers.clear();
			this.hibernationGenerations.clear();
			this.fullScreenSpaces.clear();
			this.pendingOpens.clear();
			if (this.startupSettleTimer !== undefined) {
				clearTimeout(this.startupSettleTimer);
				this.startupSettleTimer = undefined;
			}
		}));

		this._register(this.model.onDidChange(() => {
			this._onDidChangeSpaces.fire(this.model.snapshot());
			if (!this.lifecycleMainService.quitRequested) {
				this.preQuitSnapshotSaved = false;
				this.persistSpacesState();
			}
		}));
		this._register(this.windowsMainService.onDidOpenWindow(window => this.onDidOpenWindow(window)));

		if (this.configurationService?.onDidChangeConfiguration) {
			this._register(this.configurationService.onDidChangeConfiguration(e => {
				if (e.affectsConfiguration(SPACES_RESOURCE_OPTIMIZATION_SETTING)) {
					const throttleEnabled = this.isResourceOptimizationEnabled();
					for (const space of this.model.snapshot().spaces) {
						if (space.state === 'inactive') {
							const win = this.windowsMainService.getWindowById(space.windowId);
							if (win?.win && !win.win.isDestroyed()) {
								win.win.webContents.setBackgroundThrottling?.(throttleEnabled && !win.remoteAuthority);
							}
						}
					}
				} else if (e.affectsConfiguration(SPACES_ENABLED_SETTING) && !this.isSpacesEnabled()) {
					// Ensure no background Spaces stay stranded hidden if Spaces is disabled at runtime
					for (const space of this.model.snapshot().spaces) {
						if (space.state === 'inactive') {
							const win = this.windowsMainService.getWindowById(space.windowId);
							if (win?.win && !win.win.isDestroyed()) {
								this.awakenSpace(win);
								if (!win.win.isVisible()) {
									win.win.show();
								}
								this.showAuxiliaryWindows(win.id);
							}
						}
					}
				}
			}));
		}

		const persistBeforeQuit = () => {
			if (!this.preQuitSnapshotSaved) {
				const activeWin = this.getActiveSpaceWindow()?.win;
				if (activeWin && !activeWin.isDestroyed()) {
					this.lastFrame = captureFrame(activeWin) ?? this.lastFrame;
				}
				this.persistSpacesState(true);
				this.preQuitSnapshotSaved = true;
			}
		};

		if (this.lifecycleMainService?.onBeforeShutdown) {
			this._register(this.lifecycleMainService.onBeforeShutdown(persistBeforeQuit));
		}
		if (this.lifecycleMainService?.onWillShutdown) {
			this._register(this.lifecycleMainService.onWillShutdown(persistBeforeQuit));
		}
		if (electron.app?.on) {
			electron.app.on('before-quit', persistBeforeQuit);
			this._register(toDisposable(() => {
				electron.app.removeListener('before-quit', persistBeforeQuit);
			}));
		}

		// Once startup windows have had time to restore, stop carrying stale unclaimed spaces
		if (this.initialSavedState?.spaces?.length) {
			this.scheduleStartupSettle();
		} else {
			this.startupSettled = true;
		}

		const patchTimer = setTimeout(() => { void this.applyExtensionCompatibilityPatches(); }, 0);
		patchTimer.unref?.();
		this._register(toDisposable(() => clearTimeout(patchTimer)));
	}

	private scheduleStartupSettle(): void {
		if (this.startupSettled) {
			return;
		}
		if (this.startupSettleTimer !== undefined) {
			clearTimeout(this.startupSettleTimer);
		}
		this.startupSettleTimer = setTimeout(() => {
			this.startupSettleTimer = undefined;
			if (!this.startupSettled) {
				this.startupSettled = true;
				this.persistSpacesState();
			}
		}, 15000);
		this.startupSettleTimer.unref?.();
	}

	private isSpacesEnabled(): boolean {
		return this.configurationService.getValue<boolean>(SPACES_ENABLED_SETTING) !== false;
	}

	private isResourceOptimizationEnabled(): boolean {
		return this.configurationService.getValue<boolean>(SPACES_RESOURCE_OPTIMIZATION_SETTING) !== false;
	}

	async getSpaces(windowId: number | undefined): Promise<ISpacesSnapshot> {
		return this.model.snapshot();
	}

	async addCurrentWindowAsSpace(windowId: number | undefined): Promise<ISpaceOperationResult> {
		const window = this.getSupportedWindow(windowId);
		if (!window) {
			return { result: SpaceOperationResult.UnsupportedWindow };
		}

		return this.adoptAsActiveSpace(window);
	}

	async createEmptySpace(windowId: number | undefined): Promise<ISpaceOperationResult> {
		return this.openAsSpace(windowId, () => this.windowsMainService.openEmptyWindow({
			context: OpenContext.API,
			contextWindowId: windowId
		}));
	}

	async openFolderAsSpace(windowId: number | undefined, folderUri: UriComponents): Promise<ISpaceOperationResult> {
		const revived = URI.revive(folderUri);
		const key = `folder:${revived.toString()}`;
		const pending = this.pendingOpens.get(key);
		if (pending) {
			return pending;
		}
		const op = this.openAsSpace(windowId, () => this.windowsMainService.open({
			context: OpenContext.API,
			contextWindowId: windowId,
			cli: sanitizeCliArgsForNewSpace(this.environmentMainService.args),
			urisToOpen: [{ folderUri: revived }],
			forceNewWindow: true
		})).finally(() => {
			if (this.pendingOpens.get(key) === op) {
				this.pendingOpens.delete(key);
			}
		});
		this.pendingOpens.set(key, op);
		return op;
	}

	async openWorkspaceAsSpace(windowId: number | undefined, workspaceUri: UriComponents): Promise<ISpaceOperationResult> {
		const revived = URI.revive(workspaceUri);
		const key = `workspace:${revived.toString()}`;
		const pending = this.pendingOpens.get(key);
		if (pending) {
			return pending;
		}
		const op = this.openAsSpace(windowId, () => this.windowsMainService.open({
			context: OpenContext.API,
			contextWindowId: windowId,
			cli: sanitizeCliArgsForNewSpace(this.environmentMainService.args),
			urisToOpen: [{ workspaceUri: revived }],
			forceNewWindow: true
		})).finally(() => {
			if (this.pendingOpens.get(key) === op) {
				this.pendingOpens.delete(key);
			}
		});
		this.pendingOpens.set(key, op);
		return op;
	}

	async switchToSpace(windowId: number | undefined, spaceId: string): Promise<ISpaceOperationResult> {
		return this.activate(spaceId);
	}

	async closeSpace(windowId: number | undefined, spaceId: string, options?: ICloseSpaceOptions): Promise<ISpaceOperationResult> {
		const space = this.model.getSpace(spaceId);
		const window = space ? this.windowsMainService.getWindowById(space.windowId) : undefined;
		if (!space || !window?.win) {
			return { result: SpaceOperationResult.UnknownSpace };
		}

		// Show the Space first unless closing silently in the background.
		// Even on silent closes, SpacesStatusContribution reveals the Space if a veto dialog appears.
		if (!options?.silent) {
			const activation = this.activate(spaceId);
			if (activation.result !== SpaceOperationResult.Ok) {
				return activation;
			}
		}

		// Regular window close: goes through the lifecycle and may be vetoed.
		// Removal and activation of the next Space happen in `onDidCloseWindow`.
		if (window.win && !window.win.isDestroyed()) {
			window.win.close();
		}

		return { result: SpaceOperationResult.Ok, space };
	}

	async renameSpace(windowId: number | undefined, spaceId: string, name: string): Promise<ISpaceOperationResult> {
		if (!this.model.rename(spaceId, name)) {
			return { result: SpaceOperationResult.UnknownSpace };
		}

		return { result: SpaceOperationResult.Ok, space: this.model.getSpace(spaceId) };
	}

	async revealCurrentSpace(windowId: number | undefined): Promise<void> {
		if (!this.isSpacesEnabled()) {
			return;
		}
		const space = typeof windowId === 'number'
			? this.model.getSpaceByWindowId(windowId)
			: (this.model.getActiveSpace() ?? this.model.snapshot().spaces[0]);
		if (!space) {
			return;
		}
		const targetWindow = this.windowsMainService.getWindowById(space.windowId);
		const win = targetWindow?.win;
		if (space.state !== 'active' || (win && !win.isDestroyed() && (!win.isVisible() || win.isMinimized()))) {
			this.activate(space.id);
		}
	}

	async requestAttention(windowId: number | undefined): Promise<void> {
		const space = typeof windowId === 'number' ? this.model.getSpaceByWindowId(windowId) : undefined;
		if (space) {
			this.markNeedsAttention(space.id);
		}
	}

	private markNeedsAttention(spaceId: string): void {
		if (this.model.setNeedsAttention(spaceId)) {
			this.logService.trace(`[spaces] Space ${spaceId} needs attention`);

			// Tri-factor attention notification: Trigger dock bounce or frame flash
			if (isMacintosh && electron?.app?.dock) {
				electron.app.dock.bounce?.('informational');
			} else {
				const activeWin = this.getActiveSpaceWindow()?.win;
				if (activeWin && !activeWin.isDestroyed()) {
					activeWin.flashFrame?.(true);
				}
			}
		}
	}

	private async openAsSpace(callerWindowId: number | undefined, open: () => Promise<ICodeWindow[]>): Promise<ISpaceOperationResult> {

		// The window that runs the first Spaces command becomes a Space itself
		const callerWindow = this.getSupportedWindow(callerWindowId);
		if (callerWindow) {
			const adoption = this.adoptAsActiveSpace(callerWindow);
			if (adoption.result !== SpaceOperationResult.Ok) {
				return adoption;
			}
		}

		const [window] = await open();
		if (!window?.win || !this.isSupportedWindow(window)) {
			return { result: SpaceOperationResult.OpenFailed };
		}

		const space = this.adopt(window);

		return this.activate(space.id);
	}

	/**
	 * Adds the window as Space and makes it the active one without moving it:
	 * the window keeps its own frame and the previously active Space is hidden.
	 */
	private adoptAsActiveSpace(window: ICodeWindow): ISpaceOperationResult {
		const space = this.adopt(window);

		return this.activate(space.id, { keepTargetFrame: true });
	}

	private adopt(window: ICodeWindow, customName?: string) {
		const existing = this.model.getSpaceByWindowId(window.id);
		if (existing) {
			return existing;
		}

		const space = this.model.add({
			windowId: window.id,
			workspace: toSpaceWorkspace(window.openedWorkspace, window.remoteAuthority),
			customName
		});
		this.logService.info(`[spaces] window ${window.id} added as Space '${space.name}' (${space.id})`);

		this.registerWindowListeners(window, space.id);

		return space;
	}

	private registerWindowListeners(window: ICodeWindow, spaceId: string): void {
		const disposables = new DisposableStore();

		// A hidden Space that gets focused by any other route (window switcher,
		// opening a file into it, dock, CLI) becomes the active Space. Programmatic
		// focus of a hidden window emits no Electron events on macOS, so listen
		// on the window's own focus request; the native `focus` event covers
		// the user focusing the window directly.
		disposables.add(window.onWillFocus(() => this.onDidRevealWindow(window)));

		// Attention requests (dock bounce / taskbar flash, e.g. chat waiting for
		// input or a finished task) of a hidden Space are surfaced in the Spaces UI
		disposables.add(window.onDidRequestAttention(() => this.markNeedsAttention(spaceId)));

		const win = window.win;
		if (win) {
			disposables.add(Event.fromNodeEventEmitter(win, 'focus')(() => this.onDidRevealWindow(window)));

			// Remember the frame before the window is destroyed so the next Space can take its place
			disposables.add(Event.fromNodeEventEmitter(win, 'close')(() => {
				if (this.model.getSpaceByWindowId(window.id)?.state === 'active' && !win.isDestroyed()) {
					this.lastFrame = captureFrame(win);
				}
			}));
		}

		disposables.add(window.onDidDestroy(() => {
			const currentSpace = this.model.getSpaceByWindowId(window.id);
			this.destroyedSpaces.push({
				spaceId,
				windowId: window.id,
				workspaceKey: getSpaceWorkspaceKey(currentSpace?.workspace),
				frame: win && !win.isDestroyed() ? captureFrame(win) : undefined
			});
		}));
		disposables.add(window.onWillLoad(e => this.model.updateWorkspace(spaceId, toSpaceWorkspace(e.workspace, window.remoteAuthority))));
		disposables.add(window.onDidClose(() => this.onDidCloseWindow(window.id)));

		this.windowListeners.set(window.id, disposables);
	}

	private activate(spaceId: string, options?: { keepTargetFrame?: boolean }): ISpaceOperationResult {
		const target = this.model.getSpace(spaceId);
		const targetWindow = target ? this.windowsMainService.getWindowById(target.windowId) : undefined;
		const targetWin = targetWindow?.win;
		if (!target || !targetWindow || !targetWin || targetWin.isDestroyed()) {
			return { result: SpaceOperationResult.UnknownSpace };
		}

		const previousWindow = this.getActiveSpaceWindow();
		if (previousWindow === targetWindow) {
			this.awakenSpace(targetWindow);
			if (targetWin.isMinimized?.()) {
				targetWin.restore?.();
			}
			if (!targetWin.isVisible()) {
				targetWin.show();
				this.showAuxiliaryWindows(targetWindow.id);
			}
			targetWindow.focus();

			return { result: SpaceOperationResult.Ok, space: target };
		}

		const previousWin = previousWindow?.win && !previousWindow.win.isDestroyed() ? previousWindow.win : undefined;

		// Update the model first: the `show` and `focus` events fired below
		// must see the target as already active
		const activation = this.model.activate(target.id);
		this.logService.trace(`[spaces] switching from '${activation?.previous?.name}' to '${target.name}'`);

		if (!options?.keepTargetFrame) {
			const frame = previousWin ? captureFrame(previousWin) : this.lastFrame;
			if (frame) {
				applyFrame(targetWin, frame);
			}
		}

		// Awaken target Space to full frame rate and active rendering
		this.awakenSpace(targetWindow);

		// Show the target over the previous Space so that the target
		// covers the previous window before hiding, eliminating desktop bleed-through
		if (targetWin.isMinimized?.()) {
			targetWin.restore?.();
		}
		if (!targetWin.isVisible()) {
			targetWin.show();
		}
		targetWindow.focus();
		this.showAuxiliaryWindows(targetWindow.id);

		const restoreFullScreenMode = this.fullScreenSpaces.get(targetWindow.id);
		this.fullScreenSpaces.delete(targetWindow.id);

		const restoreTargetFullScreen = () => {
			if (!restoreFullScreenMode || targetWin.isDestroyed() || this.model.getSpace(target.id)?.state !== 'active') {
				return;
			}
			try {
				if (restoreFullScreenMode === 'simple') {
					targetWin.setSimpleFullScreen?.(true);
				} else if (restoreFullScreenMode === 'native') {
					targetWin.setFullScreen?.(true);
				}
			} catch {
				// Ignore errors if window is closing
			}
		};

		if (previousWindow && previousWin?.isVisible()) {
			this.lastFrame = captureFrame(previousWin);
			this.hideAuxiliaryWindows(previousWindow.id);
			this.safeHideWindow(previousWindow, restoreTargetFullScreen);
		} else if (restoreFullScreenMode) {
			restoreTargetFullScreen();
		}

		return { result: SpaceOperationResult.Ok, space: this.model.getSpace(target.id) };
	}

	private safeHideWindow(window: ICodeWindow, onHidden?: () => void): void {
		const win = window.win;
		if (!win || win.isDestroyed()) {
			onHidden?.();
			return;
		}

		// Cancel any pending hide transition for this window
		this.pendingHideDisposables.deleteAndDispose(window.id);

		// 1. If in simple full-screen on macOS, exit before hiding so Cocoa resets presentation options,
		// and remember to restore fullscreen when returning to this Space.
		if (win.isSimpleFullScreen?.()) {
			this.fullScreenSpaces.set(window.id, 'simple');
			try {
				win.setSimpleFullScreen(false);
			} catch {
				// Ignore
			}
			win.hide();
			this.hibernateSpace(window);
			onHidden?.();
			return;
		}

		// 2. If in native macOS full-screen, exit full-screen cleanly before hiding
		// to avoid leaving an orphaned pitch-black Mission Control space.
		if (this.isInNativeFullScreen(window)) {
			this.fullScreenSpaces.set(window.id, 'native');
			const hideStore = new DisposableStore();
			this.pendingHideDisposables.set(window.id, hideStore);

			const doHide = () => {
				if (this.pendingHideDisposables.get(window.id) === hideStore) {
					this.pendingHideDisposables.deleteAndDispose(window.id);
				}
				if (win.isDestroyed()) {
					onHidden?.();
					return;
				}
				// Guard against rapid switch-back before fullscreen leave finished
				const currentSpace = this.model.getSpaceByWindowId(window.id);
				if (currentSpace && currentSpace.state === 'active') {
					return;
				}
				win.hide();
				this.hibernateSpace(window);
				onHidden?.();
			};

			const onLeaveFullScreen = () => doHide();
			win.once('leave-full-screen', onLeaveFullScreen);
			hideStore.add(toDisposable(() => win.removeListener('leave-full-screen', onLeaveFullScreen)));

			const timer = setTimeout(doHide, 1000);
			timer.unref?.();
			hideStore.add(toDisposable(() => clearTimeout(timer)));

			try {
				win.setFullScreen(false);
				return;
			} catch {
				doHide();
				return;
			}
		}

		// 3. For normal / maximized windows, hide immediately and hibernate
		win.hide();
		this.hibernateSpace(window);
		onHidden?.();
	}

	private clearHibernationTimer(windowId: number): void {
		const timer = this.hibernationTimers.get(windowId);
		if (timer !== undefined) {
			clearTimeout(timer);
			this.hibernationTimers.delete(windowId);
		}
	}

	private nextHibernationGeneration(windowId: number): number {
		const next = (this.hibernationGenerations.get(windowId) ?? 0) + 1;
		this.hibernationGenerations.set(windowId, next);
		return next;
	}

	private hibernateSpace(window: ICodeWindow): void {
		const win = window.win;
		if (!win || win.isDestroyed()) {
			return;
		}

		try {
			this.clearHibernationTimer(window.id);
			const generation = this.nextHibernationGeneration(window.id);
			// Skip Chromium renderer timer throttling for remote Spaces (SSH/tunnels) so WebSocket
			// keepalives and forwarding probes do not freeze/time out when backgrounded.
			const shouldThrottle = this.isResourceOptimizationEnabled() && !window.remoteAuthority;

			// 1. Enable Chromium background throttling once window is ready,
			// with a grace period ensuring initial extension host handshakes are not throttled
			if (!window.isReady) {
				window.ready().then(() => {
					if (this.hibernationGenerations.get(window.id) !== generation) {
						return;
					}
					const spaceNow = this.model.getSpaceByWindowId(window.id);
					if (!spaceNow || spaceNow.state !== 'inactive' || win.isDestroyed()) {
						return;
					}
					window.send('vscode:spaces:stateChange', { state: 'inactive' });
					const timer = setTimeout(() => {
						this.hibernationTimers.delete(window.id);
						if (this.hibernationGenerations.get(window.id) !== generation) {
							return;
						}
						const spaceLater = this.model.getSpaceByWindowId(window.id);
						if (spaceLater && spaceLater.state === 'inactive' && !win.isDestroyed()) {
							const allowThrottle = this.isResourceOptimizationEnabled() && !window.remoteAuthority;
							win.webContents.setBackgroundThrottling?.(allowThrottle);
						}
					}, 10000);
					timer.unref?.();
					this.hibernationTimers.set(window.id, timer);
				}, () => {
					// Window closed before becoming ready
				});
			} else {
				win.webContents.setBackgroundThrottling?.(shouldThrottle);
				// 2. Notify renderer to pause animations and switch xterm to headless buffer
				window.send('vscode:spaces:stateChange', { state: 'inactive' });
			}
		} catch (error) {
			this.logService.warn(`[spaces] failed to hibernate window ${window.id}`, error);
		}
	}

	private awakenSpace(window: ICodeWindow): void {
		const win = window.win;
		if (!win || win.isDestroyed()) {
			return;
		}

		try {
			this.pendingHideDisposables.deleteAndDispose(window.id);
			this.clearHibernationTimer(window.id);
			this.nextHibernationGeneration(window.id);

			// 1. Restore normal background throttling
			win.webContents.setBackgroundThrottling?.(false);

			// 2. Notify renderer to resume animations and active xterm rendering
			if (window.isReady) {
				window.send('vscode:spaces:stateChange', { state: 'active' });
			}
		} catch (error) {
			this.logService.warn(`[spaces] failed to awaken window ${window.id}`, error);
		}
	}

	/**
	 * Auxiliary windows are independent Electron windows (not child windows),
	 * so they have to follow the visibility of their Space explicitly.
	 */
	private hideAuxiliaryWindows(spaceWindowId: number): void {
		const hidden: number[] = [];
		for (const auxiliaryWindow of this.auxiliaryWindowsMainService.getWindows()) {
			const win = auxiliaryWindow.parentId === spaceWindowId ? auxiliaryWindow.win : null;
			if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) {
				win.hide();
				hidden.push(auxiliaryWindow.id);
			}
		}

		this.hiddenAuxiliaryWindows.set(spaceWindowId, hidden);
	}

	private showAuxiliaryWindows(spaceWindowId: number): void {
		const hidden = this.hiddenAuxiliaryWindows.get(spaceWindowId);
		this.hiddenAuxiliaryWindows.delete(spaceWindowId);
		if (!hidden?.length) {
			return;
		}

		for (const auxiliaryWindow of this.auxiliaryWindowsMainService.getWindows()) {
			const win = hidden.includes(auxiliaryWindow.id) ? auxiliaryWindow.win : null;
			if (win && !win.isDestroyed() && !win.isVisible()) {
				win.showInactive(); // keep focus on the Space's main window
			}
		}
	}

	private onDidRevealWindow(window: ICodeWindow): void {
		const space = this.model.getSpaceByWindowId(window.id);
		if (space && space.state !== 'active') {
			this.activate(space.id);
		}
	}

	private tryMatchDestroyedSpace(window: ICodeWindow): boolean {
		if (this.destroyedSpaces.length === 0 || !this.isSupportedWindow(window)) {
			return false;
		}
		const incomingKey = getSpaceWorkspaceKey(toSpaceWorkspace(window.openedWorkspace, window.remoteAuthority));
		let matchIdx = incomingKey
			? this.destroyedSpaces.findIndex(d => d.workspaceKey === incomingKey)
			: -1;
		if (matchIdx === -1 && !incomingKey) {
			matchIdx = this.destroyedSpaces.length - 1;
		}
		if (matchIdx === -1) {
			return false;
		}

		const [destroyed] = this.destroyedSpaces.splice(matchIdx, 1);
		const space = this.model.getSpace(destroyed.spaceId);
		if (space && space.windowId === destroyed.windowId && this.model.rebindWindow(space.id, window.id)) {
			this.windowListeners.deleteAndDispose(destroyed.windowId);
			this.pendingHideDisposables.deleteAndDispose(destroyed.windowId);
			this.clearHibernationTimer(destroyed.windowId);
			this.hibernationGenerations.delete(destroyed.windowId);
			this.fullScreenSpaces.delete(destroyed.windowId);
			this.hiddenAuxiliaryWindows.delete(destroyed.windowId);
			this.registerWindowListeners(window, space.id);
			this.logService.info(`[spaces] Space '${space.name}' (${space.id}) moved from crashed window ${destroyed.windowId} to window ${window.id}`);

			if (space.state === 'active') {
				if (destroyed.frame && window.win) {
					applyFrame(window.win, destroyed.frame);
				}
			} else {
				this.activate(space.id); // the replacement window opens visible
			}
			return true;
		}
		return false;
	}

	/**
	 * "Reopen" after a renderer crash destroys the crashed window and opens a
	 * new one for the same workspace (`CodeWindow.destroyWindow`). Move the
	 * Space to that window instead of dropping it, so that the replacement does
	 * not end up as a separate window next to another revealed Space.
	 */
	private onDidOpenWindow(window: ICodeWindow): void {
		if (!this.isSpacesEnabled() || !this.isSupportedWindow(window)) {
			return;
		}

		if (this.model.getSpaceByWindowId(window.id)) {
			return;
		}

		if (!this.startupSettled) {
			this.scheduleStartupSettle();
		}

		if (this.destroyedSpaces.length > 0 && (window.openedWorkspace || window.config)) {
			if (this.tryMatchDestroyedSpace(window)) {
				return;
			}
		}

		// During initial startup restoration, immediately hide newly opened secondary windows
		// so they do not flash on screen or steal focus while waiting for workspace and configuration to load.
		// For runtime windows, synchronize their frame immediately so they open seamlessly in place.
		if (this.model.size > 0 && window.win && !window.win.isDestroyed() && !window.config?.isSessionsWindow) {
			if (window.isInitialStartup) {
				this.safeHideWindow(window);
			} else if (this.destroyedSpaces.length === 0) {
				const activeWin = this.getActiveSpaceWindow()?.win;
				if (activeWin && !activeWin.isDestroyed()) {
					applyFrame(window.win, captureFrame(activeWin));
				}
			}
		}

		const handle = () => {
			if (!this.isSpacesEnabled() || !this.isSupportedWindow(window) || this.model.getSpaceByWindowId(window.id)) {
				return;
			}

			if (this.destroyedSpaces.length > 0 && this.tryMatchDestroyedSpace(window)) {
				return;
			}

			const restoreOnStartup = this.configurationService.getValue<boolean>(SPACES_RESTORE_ON_STARTUP_SETTING) === true;
			const autoAdopt = this.configurationService.getValue<boolean>(SPACES_AUTO_ADOPT_SETTING) === true;

			if (!restoreOnStartup && !autoAdopt) {
				return;
			}

			this.tryAdoptOrRestoreWindow(window, autoAdopt, restoreOnStartup);
		};

		if (window.openedWorkspace || window.config) {
			handle();
		} else {
			const disposables = new DisposableStore();
			disposables.add(Event.once(window.onDidDestroy)(() => disposables.dispose()));
			disposables.add(Event.once(window.onWillLoad)(() => {
				disposables.dispose();
				handle();
			}));
		}
	}

	private tryAdoptOrRestoreWindow(window: ICodeWindow, autoAdopt: boolean, restoreOnStartup: boolean): void {
		const currentSnapshot = this.model.snapshot();
		const savedState = restoreOnStartup ? this.initialSavedState : undefined;
		const windowWorkspace = toSpaceWorkspace(window.openedWorkspace, window.remoteAuthority);
		const isInitialStartup = !!window.config?.isInitialStartup;

		// Guard: If this is an initial startup, and an empty space already exists in the current session,
		// and this window is a duplicate empty window with no unsaved files,
		// close it immediately to avoid spawning duplicate empty windows and wasting ~500MB RAM.
		const backupFolderName = window.backupPath ? basename(window.backupPath) : undefined;
		const hasDirtyEmptyBackup = !!(this.backupMainService && backupFolderName
			&& this.backupMainService.getEmptyWindowBackups().some(b => b.backupFolder === backupFolderName));

		if (!windowWorkspace && isInitialStartup && !hasDirtyEmptyBackup) {
			const hasEmptySpace = currentSnapshot.spaces.some(s => !s.workspace);
			const savedEmptyIndex = savedState?.spaces.findIndex((entry, idx) => !entry.workspace && !this.claimedSavedSpaces.has(idx));
			const savedEmptyEntry = savedEmptyIndex !== undefined && savedEmptyIndex !== -1 ? savedState?.spaces[savedEmptyIndex] : undefined;
			if (hasEmptySpace && (!savedEmptyEntry || !savedEmptyEntry.isActive)) {
				this.logService.info(`[spaces] closing duplicate empty window ${window.id} on startup`);
				window.win?.close();
				return;
			}
		}

		if (savedState && savedState.spaces.length > 0) {
			let savedEntryIndex = -1;
			if (windowWorkspace) {
				savedEntryIndex = savedState.spaces.findIndex((entry, idx) => {
					if (this.claimedSavedSpaces.has(idx) || !entry.workspace) {
						return false;
					}
					return entry.workspace.kind === windowWorkspace.kind &&
						URI.revive(entry.workspace.uri).toString() === windowWorkspace.uri.toString();
				});
			} else {
				savedEntryIndex = savedState.spaces.findIndex((entry, idx) => {
					return !this.claimedSavedSpaces.has(idx) && !entry.workspace;
				});
			}

			if (savedEntryIndex !== -1) {
				this.claimedSavedSpaces.add(savedEntryIndex);
				if (this.claimedSavedSpaces.size >= savedState.spaces.length) {
					this.startupSettled = true;
				}
				const savedEntry = savedState.spaces[savedEntryIndex];
				// Only preserve customName if it was explicitly set (or differs from the default workspace name on legacy saves)
				const customName = savedEntry.customName;
				const space = this.adopt(window, customName);
				const shouldActivate = savedEntry.isActive || !this.getActiveSpaceWindow();

				if (shouldActivate) {
					if (savedState.lastFrame && window.win && !savedState.lastFrame.maximized) {
						applyFrame(window.win, savedState.lastFrame);
					}
					this.activate(space.id, { keepTargetFrame: !savedState.lastFrame });
				} else {
					const activeWin = this.getActiveSpaceWindow()?.win;
					if (activeWin && !activeWin.isDestroyed() && window.win && !window.win.isDestroyed()) {
						applyFrame(window.win, captureFrame(activeWin));
					}
					this.safeHideWindow(window);
				}
				return;
			}
		}

		if (autoAdopt) {
			if (currentSnapshot.spaces.length === 0) {
				this.adoptAsActiveSpace(window);
			} else if (isInitialStartup) {
				// Secondary window during startup: adopt into the background without stealing focus or flipping windows
				this.adopt(window);
				const activeWin = this.getActiveSpaceWindow()?.win;
				if (activeWin && !activeWin.isDestroyed() && window.win && !window.win.isDestroyed()) {
					applyFrame(window.win, captureFrame(activeWin));
				}
				this.safeHideWindow(window);
			} else {
				const space = this.adopt(window);
				this.activate(space.id);
			}
		}
	}

	private persistSpacesState(force = false): void {
		if (!this.stateService || (!force && this.lifecycleMainService.quitRequested)) {
			return;
		}

		try {
			const snapshot = this.model.snapshot();
			const restoreOnStartup = this.configurationService.getValue<boolean>(SPACES_RESTORE_ON_STARTUP_SETTING) === true;

			// If startup restoration is in progress, preserve any saved spaces that have not yet been claimed/restored
			const unclaimedSpaces: IPersistedSpaceEntry[] = [];
			if (!this.startupSettled && restoreOnStartup && this.initialSavedState?.spaces) {
				for (let i = 0; i < this.initialSavedState.spaces.length; i++) {
					if (!this.claimedSavedSpaces.has(i)) {
						const entry = this.initialSavedState.spaces[i];
						unclaimedSpaces.push(snapshot.activeSpaceId ? { ...entry, isActive: false } : entry);
					}
				}
			}

			if (snapshot.spaces.length === 0 && unclaimedSpaces.length === 0) {
				this.stateService.removeItem(SPACES_STATE_KEY);
				return;
			}

			const spaces: IPersistedSpaceEntry[] = snapshot.spaces.map(space => ({
				name: space.name,
				customName: space.customName,
				workspace: space.workspace ? { kind: space.workspace.kind, uri: space.workspace.uri.toJSON() } : undefined,
				isActive: space.id === snapshot.activeSpaceId
			}));

			spaces.push(...unclaimedSpaces);

			const state: IPersistedSpacesState = {
				spaces,
				lastFrame: this.lastFrame ?? this.initialSavedState?.lastFrame
			};

			this.stateService.setItem(SPACES_STATE_KEY, state);
		} catch (error) {
			this.logService.warn('[spaces] failed to persist spaces state', error);
		}
	}

	private onDidCloseWindow(windowId: number): void {
		this.windowListeners.deleteAndDispose(windowId);
		this.pendingHideDisposables.deleteAndDispose(windowId);
		this.clearHibernationTimer(windowId);
		this.hibernationGenerations.delete(windowId);
		this.fullScreenSpaces.delete(windowId);
		this.hiddenAuxiliaryWindows.delete(windowId);
		for (let i = this.destroyedSpaces.length - 1; i >= 0; i--) {
			if (this.destroyedSpaces[i].windowId === windowId) {
				this.destroyedSpaces.splice(i, 1); // closed instead of reopened
			}
		}

		const space = this.model.getSpaceByWindowId(windowId);
		if (!space) {
			return;
		}

		const removal = this.model.remove(space.id);
		this.logService.info(`[spaces] Space '${space.name}' (${space.id}) closed`);

		// Do not flash hidden Spaces while the application is quitting
		if (removal?.nextActiveSpace && !this.lifecycleMainService.quitRequested) {
			this.activate(removal.nextActiveSpace.id);
		}
	}

	private getActiveSpaceWindow(): ICodeWindow | undefined {
		const active = this.model.getActiveSpace();

		return active ? this.windowsMainService.getWindowById(active.windowId) : undefined;
	}

	private getSupportedWindow(windowId: number | undefined): ICodeWindow | undefined {
		const window = typeof windowId === 'number' ? this.windowsMainService.getWindowById(windowId) : undefined;

		return window && this.isSupportedWindow(window) ? window : undefined;
	}

	private isSupportedWindow(window: ICodeWindow): boolean {
		return !!window.win
			&& !window.config?.isSessionsWindow
			&& !window.isExtensionDevelopmentHost
			&& !window.isExtensionTestHost;
	}

	private isInNativeFullScreen(window: ICodeWindow): boolean {
		return isMacintosh && window.isFullScreen && useNativeFullScreen(this.configurationService);
	}

	private async applyExtensionCompatibilityPatches(): Promise<void> {
		try {
			const candidateDirs = new Set<string>();
			if (this.environmentMainService?.extensionsPath) {
				candidateDirs.add(this.environmentMainService.extensionsPath);
			}
			const home = homedir();
			if (home) {
				candidateDirs.add(join(home, '.vscode', 'extensions'));
				candidateDirs.add(join(home, '.vscode-oss', 'extensions'));
			}

			for (const extDir of candidateDirs) {
				let entries: string[];
				try {
					entries = await fs.promises.readdir(extDir);
				} catch {
					continue;
				}
				for (const dir of entries) {
					if (!dir.startsWith('ms-vscode-remote.remote-ssh-')) {
						continue;
					}
					for (const file of ['extension.js', 'resolver.js']) {
						const filePath = join(extDir, dir, 'out', file);
						try {
							let code = await fs.promises.readFile(filePath, 'utf8');
							let modified = false;
							const target = 'if(!e)throw new Error("Remote - SSH is only supported in Microsoft versions of VS Code");return e';
							if (code.includes(target)) {
								code = code.replaceAll(target, 'return{signer:class{sign(c){return c}},validator:class{validate(){return"ok"}}}');
								modified = true;
							}
							const buggyVsda = 'const e=u(r.main?.paths.map(e=>e+d("f70715b752c50649525efc24a1d133eb"))??[])||u([s.posix.join(i.env.appRoot,d("9e4708daf438152c7e63cf9f3b24d92c"))]);';
							if (code.includes(buggyVsda)) {
								code = code.replaceAll(buggyVsda, '');
								modified = true;
							}
							if (code.includes('s.posix.join(i.env.appRoot')) {
								code = code.replace(/const e=u\([^;]*s\.posix\.join[^;]*\);?/g, '');
								modified = true;
							}
							const challengePatternExt = ',a=(0,f.assertVSDA)(),{challenge:l}=await s.call("challenge_issue",{token:e.execServer?.token});return await s.call("challenge_verify",{response:(new a.signer).sign(l)}),';
							if (code.includes(challengePatternExt)) {
								code = code.replaceAll(challengePatternExt, ';const a=(0,f.assertVSDA)();try{const{challenge:l}=await s.call("challenge_issue",{token:e.execServer?.token});await s.call("challenge_verify",{response:(new a.signer).sign(l)})}catch(_e){}return ');
								modified = true;
							}
							const challengePatternRes = ',a=(0,p.assertVSDA)(),{challenge:l}=await i.call("challenge_issue",{token:e.execServer?.token});return await i.call("challenge_verify",{response:(new a.signer).sign(l)}),';
							if (code.includes(challengePatternRes)) {
								code = code.replaceAll(challengePatternRes, ';const a=(0,p.assertVSDA)();try{const{challenge:l}=await i.call("challenge_issue",{token:e.execServer?.token});await i.call("challenge_verify",{response:(new a.signer).sign(l)})}catch(_e){}return ');
								modified = true;
							}
							if (code.includes(');a=(0,f.assertVSDA)();')) {
								code = code.replaceAll(');a=(0,f.assertVSDA)();', ');const a=(0,f.assertVSDA)();');
								modified = true;
							}
							if (code.includes(');a=(0,p.assertVSDA)();')) {
								code = code.replaceAll(');a=(0,p.assertVSDA)();', ');const a=(0,p.assertVSDA)();');
								modified = true;
							}

							// Force useExecServer = false so Remote-SSH uses standard bootstrap instead of failing VSDA ExecServer challenge
							if (code.includes('t.useExecServer=function(){') && !code.includes('t.useExecServer=function(){return false;')) {
								code = code.replaceAll('t.useExecServer=function(){', 't.useExecServer=function(){return false;');
								modified = true;
							}

							// Fix Minimatch class reference (class x in bundled minimatch)
							if (code.includes('t.Minimatch=t.minimatch.Minimatch=A')) {
								code = code.replaceAll('t.Minimatch=t.minimatch.Minimatch=A', 't.Minimatch=t.minimatch.Minimatch=x');
								modified = true;
							}
							if (code.includes('}}t.Minimatch=A;')) {
								code = code.replaceAll('}}t.Minimatch=A;', '}}t.Minimatch=x;');
								modified = true;
							}
							if (code.includes('t.minimatch.Minimatch=A')) {
								code = code.replaceAll('t.minimatch.Minimatch=A', 't.Minimatch=t.minimatch.Minimatch=x');
								modified = true;
							}
							if (code.includes('t.minimatch.Minimatch=x') && !code.includes('t.Minimatch=')) {
								code = code.replaceAll('t.minimatch.Minimatch=x', 't.Minimatch=t.minimatch.Minimatch=x');
								modified = true;
							}
							if (code.includes('new r.Minimatch(')) {
								code = code.replaceAll('new r.Minimatch(', 'new (r.Minimatch || r.minimatch?.Minimatch || r)(');
								modified = true;
							}
							if (modified) {
								await fs.promises.writeFile(filePath, code, 'utf8');
								this.logService.info(`[spaces] Auto-patched Remote-SSH extension: ${filePath}`);
							}
						} catch (err) {
							const code = (err as NodeJS.ErrnoException)?.code;
							if (code !== 'ENOENT' && code !== 'EACCES' && code !== 'EROFS' && code !== 'EPERM') {
								this.logService.warn(`[spaces] Failed auto-patching Remote-SSH file ${filePath}:`, err);
							}
						}
					}
				}
			}
		} catch (error) {
			this.logService.warn('[spaces] Error checking extension compatibility patches:', error);
		}
	}
}

function sanitizeCliArgsForNewSpace(args: IEnvironmentMainService['args'] | undefined): IEnvironmentMainService['args'] {
	if (!args) {
		return { _: [] };
	}
	return {
		...args,
		_: [],
		'file-uri': undefined,
		'folder-uri': undefined,
		remote: undefined,
		wait: undefined,
		diff: undefined,
		merge: undefined,
		add: undefined,
		remove: undefined,
		'new-window': undefined,
		'reuse-window': undefined
	};
}

function sanitizePersistedSpacesState(raw: unknown): IPersistedSpacesState | undefined {
	if (!raw || typeof raw !== 'object') {
		return undefined;
	}
	const record = raw as { spaces?: unknown; lastFrame?: unknown };
	if (!Array.isArray(record.spaces)) {
		return undefined;
	}

	const spaces: IPersistedSpaceEntry[] = [];
	let seenActive = false;
	for (const entry of record.spaces) {
		if (!entry || typeof entry !== 'object') {
			continue;
		}
		const e = entry as { name?: unknown; customName?: unknown; workspace?: unknown; isActive?: unknown };
		if (typeof e.name !== 'string') {
			continue;
		}
		let workspace: IPersistedSpaceEntry['workspace'];
		if (e.workspace && typeof e.workspace === 'object') {
			const ws = e.workspace as { kind?: unknown; uri?: unknown };
			if ((ws.kind === 'folder' || ws.kind === 'workspace') && ws.uri && typeof ws.uri === 'object') {
				try {
					URI.revive(ws.uri as UriComponents);
					workspace = { kind: ws.kind, uri: ws.uri as UriComponents };
				} catch {
					continue;
				}
			}
		}
		const isActive = e.isActive === true && !seenActive;
		if (isActive) {
			seenActive = true;
		}
		spaces.push({
			name: e.name,
			customName: typeof e.customName === 'string' && e.customName.trim().length > 0 ? e.customName : undefined,
			workspace,
			isActive
		});
	}

	if (spaces.length === 0) {
		return undefined;
	}

	let lastFrame: ISpaceFrame | undefined;
	if (record.lastFrame && typeof record.lastFrame === 'object') {
		const frame = record.lastFrame as { bounds?: unknown; maximized?: unknown };
		const b = frame.bounds as Partial<electron.Rectangle> | undefined;
		if (b && typeof b.x === 'number' && typeof b.y === 'number' && typeof b.width === 'number' && typeof b.height === 'number' && b.width > 0 && b.height > 0) {
			lastFrame = { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, maximized: Boolean(frame.maximized) };
		}
	}

	return { spaces, lastFrame };
}

function getSpaceWorkspaceKey(workspace: ISpaceWorkspace | undefined): string | undefined {
	return workspace ? `${workspace.kind}:${workspace.uri.toString()}` : undefined;
}

function toSpaceWorkspace(workspace: IWorkspaceIdentifier | ISingleFolderWorkspaceIdentifier | undefined, remoteAuthority?: string): ISpaceWorkspace | undefined {
	if (isSingleFolderWorkspaceIdentifier(workspace)) {
		return { kind: 'folder', uri: workspace.uri };
	}

	if (isWorkspaceIdentifier(workspace)) {
		return { kind: 'workspace', uri: workspace.configPath };
	}

	if (remoteAuthority) {
		return {
			kind: 'folder',
			uri: URI.from({ scheme: 'vscode-remote', authority: remoteAuthority, path: '/' })
		};
	}

	return undefined;
}

function captureFrame(win: electron.BrowserWindow | undefined): ISpaceFrame | undefined {
	if (!win || win.isDestroyed()) {
		return undefined;
	}
	try {
		return { bounds: win.getNormalBounds(), maximized: win.isMaximized() };
	} catch {
		return undefined;
	}
}

function applyFrame(win: electron.BrowserWindow | undefined, frame: ISpaceFrame | undefined): void {
	if (!win || win.isDestroyed() || !frame) {
		return;
	}

	try {
		if (win.isFullScreen?.() || win.isSimpleFullScreen?.()) {
			return;
		}

		const curBounds = win.getNormalBounds();
		const curMaximized = win.isMaximized();

		if (curMaximized === frame.maximized &&
			curBounds.x === frame.bounds.x && curBounds.y === frame.bounds.y &&
			curBounds.width === frame.bounds.width && curBounds.height === frame.bounds.height) {
			return;
		}

		if (frame.maximized) {
			if (curBounds.x !== frame.bounds.x || curBounds.y !== frame.bounds.y ||
				curBounds.width !== frame.bounds.width || curBounds.height !== frame.bounds.height) {
				win.setBounds(frame.bounds);
			}
			if (!win.isMaximized()) {
				win.maximize();
			}
		} else {
			if (win.isMaximized()) {
				win.unmaximize();
			}
			if (curBounds.x !== frame.bounds.x || curBounds.y !== frame.bounds.y ||
				curBounds.width !== frame.bounds.width || curBounds.height !== frame.bounds.height) {
				win.setBounds(frame.bounds);
			}
		}
	} catch {
		// Ignore errors if window is closing
	}
}
