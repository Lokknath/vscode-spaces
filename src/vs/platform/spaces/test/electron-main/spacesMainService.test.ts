/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { Emitter } from '../../../../base/common/event.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { URI } from '../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../base/test/common/utils.js';
import { IAuxiliaryWindowsMainService } from '../../../auxiliaryWindow/electron-main/auxiliaryWindows.js';
import { TestConfigurationService } from '../../../configuration/test/common/testConfigurationService.js';
import { IEnvironmentMainService } from '../../../environment/electron-main/environmentMainService.js';
import { ILifecycleMainService } from '../../../lifecycle/electron-main/lifecycleMainService.js';
import { NullLogService } from '../../../log/common/log.js';
import { FocusMode } from '../../../native/common/native.js';
import { ILoadEvent, LoadReason } from '../../../window/electron-main/window.js';
import { IOpenConfiguration, IWindowsMainService } from '../../../windows/electron-main/windows.js';
import { IStateService } from '../../../state/node/state.js';
import { ISingleFolderWorkspaceIdentifier } from '../../../workspace/common/workspace.js';
import { ISpace, ISpacesSnapshot, SPACES_AUTO_ADOPT_SETTING, SPACES_ENABLED_SETTING, SPACES_RESOURCE_OPTIMIZATION_SETTING, SPACES_RESTORE_ON_STARTUP_SETTING, SpaceOperationResult } from '../../common/spaces.js';
import { SpacesMainService } from '../../electron-main/spacesMainService.js';

class FakeStateService implements IStateService {
	declare readonly _serviceBrand: undefined;
	readonly storage = new Map<string, any>();
	getItem<T>(key: string, defaultValue?: T): T | undefined {
		return this.storage.has(key) ? this.storage.get(key) : defaultValue;
	}
	setItem(key: string, data?: any): void {
		if (data === undefined) {
			this.storage.delete(key);
		} else {
			this.storage.set(key, data);
		}
	}
	setItems(items: readonly { key: string; data?: any }[]): void {
		for (const item of items) {
			this.setItem(item.key, item.data);
		}
	}
	removeItem(key: string): void {
		this.storage.delete(key);
	}
	async close(): Promise<void> {}
}

interface IBounds { x: number; y: number; width: number; height: number }

/**
 * Minimal `BrowserWindow` stand-in. Like Electron on macOS, programmatic
 * `show()`, `hide()` and `focus()` emit no events and `focus()` does not show
 * a hidden window.
 */
class FakeBrowserWindow {
	visible = true;
	minimized = false;
	maximized = false;
	destroyed = false;
	focused = false;
	bounds: IBounds;
	readonly webContents = {
		throttlingCalls: [] as boolean[],
		frameRateCalls: [] as number[],
		setBackgroundThrottling: (throttled: boolean) => {
			this.webContents.throttlingCalls.push(throttled);
		},
		setFrameRate: (fps: number) => {
			this.webContents.frameRateCalls.push(fps);
		},
		cleanUpLeakedPersistentId: () => { }
	};

	private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();

	constructor(bounds: IBounds) {
		this.bounds = { ...bounds };
	}

	on(event: string, listener: (...args: unknown[]) => void): this {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(listener);
		return this;
	}

	once(event: string, listener: (...args: unknown[]) => void): this {
		const wrapper = (...args: unknown[]) => {
			this.removeListener(event, wrapper);
			listener(...args);
		};
		return this.on(event, wrapper);
	}

	removeListener(event: string, listener: (...args: unknown[]) => void): this {
		this.listeners.get(event)?.delete(listener);
		return this;
	}

	emit(event: string): void {
		for (const listener of [...this.listeners.get(event) ?? []]) {
			listener();
		}
	}

	closeCalls = 0;
	restoreCalls = 0;
	fullScreenState = false;
	simpleFullScreenState = false;
	close(): void { this.closeCalls++; }
	isVisible(): boolean { return this.visible; }
	isMinimized(): boolean { return this.minimized; }
	restore(): void { this.minimized = false; this.visible = true; this.restoreCalls++; }
	isMaximized(): boolean { return this.maximized; }
	isDestroyed(): boolean { return this.destroyed; }
	isFullScreen(): boolean { return this.fullScreenState; }
	isSimpleFullScreen(): boolean { return this.simpleFullScreenState; }
	setFullScreen(val: boolean): void {
		this.fullScreenState = val;
		if (!val) {
			this.emit('leave-full-screen');
		}
	}
	setSimpleFullScreen(val: boolean): void { this.simpleFullScreenState = val; }
	show(): void { this.visible = true; }
	showInactive(): void { this.visible = true; }
	hide(): void { this.visible = false; }
	focus(): void { this.focused = true; }
	maximize(): void { this.maximized = true; }
	unmaximize(): void { this.maximized = false; }
	getNormalBounds(): IBounds { return { ...this.bounds }; }
	setBounds(bounds: IBounds): void { this.bounds = { ...bounds }; }
}

class FakeCodeWindow {
	readonly win: FakeBrowserWindow;
	readonly isExtensionDevelopmentHost: boolean;
	readonly isExtensionTestHost = false;
	isFullScreen = false;
	isReady = true;
	remoteAuthority: string | undefined;
	private readyPromise: Promise<FakeCodeWindow> | undefined;
	private resolveReadyCallback: ((win: FakeCodeWindow) => void) | undefined;
	ready(): Promise<FakeCodeWindow> { return this.readyPromise ?? Promise.resolve(this); }
	makeUnready(): void {
		this.isReady = false;
		this.readyPromise = new Promise<FakeCodeWindow>(resolve => {
			this.resolveReadyCallback = resolve;
		});
	}
	signalReady(): void {
		this.isReady = true;
		this.resolveReadyCallback?.(this);
		this.resolveReadyCallback = undefined;
	}
	openedWorkspace: ISingleFolderWorkspaceIdentifier | undefined;
	backupPath: string | undefined;
	readonly config: { isSessionsWindow: boolean; isInitialStartup?: boolean } = { isSessionsWindow: false };
	focusCalls = 0;

	private readonly _onWillFocus: Emitter<void>;
	readonly onWillFocus;
	private readonly _onDidRequestAttention: Emitter<void>;
	readonly onDidRequestAttention;
	private readonly _onDidClose: Emitter<void>;
	readonly onDidClose;
	private readonly _onDidDestroy: Emitter<void>;
	readonly onDidDestroy;
	private readonly _onWillLoad: Emitter<ILoadEvent>;
	readonly onWillLoad;

	constructor(readonly id: number, folder: string | undefined, bounds: IBounds, store: Pick<DisposableStore, 'add'>, options?: { extensionDevelopmentHost?: boolean; remoteAuthority?: string }) {
		this.win = new FakeBrowserWindow(bounds);
		this.openedWorkspace = folder ? { id: folder, uri: URI.file(folder) } : undefined;
		this.isExtensionDevelopmentHost = !!options?.extensionDevelopmentHost;
		this.remoteAuthority = options?.remoteAuthority;
		this._onWillFocus = store.add(new Emitter<void>());
		this.onWillFocus = this._onWillFocus.event;
		this._onDidRequestAttention = store.add(new Emitter<void>());
		this.onDidRequestAttention = this._onDidRequestAttention.event;
		this._onDidClose = store.add(new Emitter<void>());
		this.onDidClose = this._onDidClose.event;
		this._onDidDestroy = store.add(new Emitter<void>());
		this.onDidDestroy = this._onDidDestroy.event;
		this._onWillLoad = store.add(new Emitter<ILoadEvent>());
		this.onWillLoad = this._onWillLoad.event;
	}

	/** Mirrors `BaseWindow.focus`. */
	focus(options?: { mode: FocusMode }): void {
		if (options?.mode === FocusMode.Notify) {
			this._onDidRequestAttention.fire();
			return;
		}

		this._onWillFocus.fire();
		this.focusCalls++;
		this.win.focus();
	}

	fireDidClose(): void {
		this.win.emit('close');
		this.win.destroyed = true;
		this._onDidClose.fire();
	}

	fireDidDestroy(): void {
		this._onDidDestroy.fire();
	}

	fireWillLoad(folder: string): void {
		this.openedWorkspace = { id: folder, uri: URI.file(folder) };
		this._onWillLoad.fire({ workspace: this.openedWorkspace, reason: LoadReason.LOAD });
	}

	readonly sentMessages: Array<{ channel: string; args: unknown[] }> = [];
	send(channel: string, ...args: unknown[]): void {
		this.sentMessages.push({ channel, args });
	}
}

class FakeWindowsMainService {
	private readonly _onDidOpenWindow: Emitter<FakeCodeWindow>;
	readonly onDidOpenWindow;

	readonly windows = new Map<number, FakeCodeWindow>();
	readonly openCalls: IOpenConfiguration[] = [];

	/** Invoked by `open`/`openEmptyWindow`; returns the windows the real service would use. */
	onOpen: (config: IOpenConfiguration) => FakeCodeWindow[] = () => [];

	constructor(private readonly store: Pick<DisposableStore, 'add'>) {
		this._onDidOpenWindow = store.add(new Emitter<FakeCodeWindow>());
		this.onDidOpenWindow = this._onDidOpenWindow.event;
	}

	createWindow(id: number, folder: string | undefined, bounds: IBounds = { x: 10 * id, y: 10 * id, width: 1000, height: 700 }, options?: { extensionDevelopmentHost?: boolean }): FakeCodeWindow {
		const window = new FakeCodeWindow(id, folder, bounds, this.store, options);
		this.windows.set(id, window);
		this._onDidOpenWindow.fire(window);
		return window;
	}

	/** Mirrors window close: removed from the service, then `onDidClose`. */
	closeWindow(window: FakeCodeWindow): void {
		this.windows.delete(window.id);
		window.fireDidClose();
	}

	async open(config: IOpenConfiguration): Promise<FakeCodeWindow[]> {
		this.openCalls.push(config);
		return this.onOpen(config);
	}

	async openEmptyWindow(config: IOpenConfiguration): Promise<FakeCodeWindow[]> {
		return this.open(config);
	}

	getWindowById(id: number): FakeCodeWindow | undefined {
		return this.windows.get(id);
	}
}

class FakeAuxiliaryWindow {
	readonly win: FakeBrowserWindow;

	constructor(readonly id: number, readonly parentId: number) {
		this.win = new FakeBrowserWindow({ x: 0, y: 0, width: 400, height: 300 });
	}
}

suite('SpacesMainService', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	let windowsMainService: FakeWindowsMainService;
	let auxiliaryWindows: FakeAuxiliaryWindow[];
	let lifecycleMainService: { quitRequested: boolean };
	let configurationService: TestConfigurationService;
	let stateService: FakeStateService;
	let service: SpacesMainService;
	let changes: ISpacesSnapshot[];

	setup(() => {
		windowsMainService = new FakeWindowsMainService(store);
		auxiliaryWindows = [];
		lifecycleMainService = { quitRequested: false };
		changes = [];
		configurationService = new TestConfigurationService();
		stateService = new FakeStateService();

		service = store.add(new SpacesMainService(
			windowsMainService as unknown as IWindowsMainService,
			{ getWindows: () => auxiliaryWindows } as unknown as IAuxiliaryWindowsMainService,
			{ args: { _: [] } } as unknown as IEnvironmentMainService,
			lifecycleMainService as unknown as ILifecycleMainService,
			configurationService,
			new NullLogService(),
			stateService
		));
		store.add(service.onDidChangeSpaces(snapshot => changes.push(snapshot)));
	});

	async function spaceOf(window: FakeCodeWindow): Promise<ISpace> {
		const space = (await service.getSpaces(undefined)).spaces.find(space => space.windowId === window.id);
		assert.ok(space, `window ${window.id} is not a space`);
		return space;
	}

	async function activeWindowId(): Promise<number | undefined> {
		const snapshot = await service.getSpaces(undefined);
		return snapshot.spaces.find(space => space.id === snapshot.activeSpaceId)?.windowId;
	}

	/** Window 1 (caller, project-a) and window 2 (project-b, active). */
	async function createTwoSpaces(): Promise<{ a: FakeCodeWindow; b: FakeCodeWindow }> {
		const a = windowsMainService.createWindow(1, '/work/project-a', { x: 100, y: 100, width: 1200, height: 800 });
		let b: FakeCodeWindow | undefined;
		windowsMainService.onOpen = () => [b = windowsMainService.createWindow(2, '/work/project-b')];

		const result = await service.openFolderAsSpace(a.id, URI.file('/work/project-b'));
		assert.strictEqual(result.result, SpaceOperationResult.Ok);
		assert.ok(b);

		return { a, b };
	}

	test('adopts the calling window as the active space', async () => {
		const a = windowsMainService.createWindow(1, '/work/project-a');

		const result = await service.addCurrentWindowAsSpace(a.id);

		assert.strictEqual(result.result, SpaceOperationResult.Ok);
		const snapshot = await service.getSpaces(a.id);
		assert.deepStrictEqual(snapshot.spaces.map(space => [space.windowId, space.name, space.state]), [[1, 'project-a', 'active']]);
		assert.strictEqual(a.win.visible, true);
		assert.strictEqual(changes.at(-1)?.activeSpaceId, snapshot.spaces[0].id);
	});

	test('does not adopt extension development host windows', async () => {
		const host = windowsMainService.createWindow(1, '/work/extension', undefined, { extensionDevelopmentHost: true });

		assert.strictEqual((await service.addCurrentWindowAsSpace(host.id)).result, SpaceOperationResult.UnsupportedWindow);
		assert.strictEqual((await service.getSpaces(host.id)).spaces.length, 0);
	});

	test('opening a folder as space opens a new window in the same frame and hides the caller', async () => {
		const { a, b } = await createTwoSpaces();

		assert.strictEqual(windowsMainService.openCalls.length, 1);
		assert.strictEqual(windowsMainService.openCalls[0].forceNewWindow, true);
		assert.strictEqual(windowsMainService.openCalls[0].urisToOpen?.length, 1);

		assert.deepStrictEqual((await service.getSpaces(a.id)).spaces.map(space => space.name), ['project-a', 'project-b']);
		assert.strictEqual(await activeWindowId(), b.id);
		assert.strictEqual(a.win.visible, false);
		assert.strictEqual(b.win.visible, true);
		assert.ok(b.focusCalls > 0);
		assert.deepStrictEqual(b.win.bounds, a.win.bounds, 'target takes over the frame');
	});

	test('switching hides the previous space and shows and focuses the target', async () => {
		const { a, b } = await createTwoSpaces();
		const focusCallsBefore = a.focusCalls;

		const result = await service.switchToSpace(b.id, (await spaceOf(a)).id);

		assert.strictEqual(result.result, SpaceOperationResult.Ok);
		assert.strictEqual(await activeWindowId(), a.id);
		assert.strictEqual(a.win.visible, true);
		assert.strictEqual(b.win.visible, false);
		assert.ok(a.focusCalls > focusCallsBefore);
		assert.strictEqual((await spaceOf(a)).state, 'active');
		assert.strictEqual((await spaceOf(b)).state, 'inactive');
	});

	test('closing the active space reveals the most recently active space in the same frame', async () => {
		const { a, b } = await createTwoSpaces();
		b.win.setBounds({ x: 5, y: 6, width: 900, height: 600 });

		windowsMainService.closeWindow(b);

		assert.deepStrictEqual((await service.getSpaces(a.id)).spaces.map(space => space.windowId), [a.id]);
		assert.strictEqual(await activeWindowId(), a.id);
		assert.strictEqual(a.win.visible, true);
		assert.deepStrictEqual(a.win.bounds, { x: 5, y: 6, width: 900, height: 600 });
	});

	test('closing an inactive space does not affect the active space', async () => {
		const { a, b } = await createTwoSpaces();
		const focusCallsBefore = b.focusCalls;

		windowsMainService.closeWindow(a);

		assert.deepStrictEqual((await service.getSpaces(b.id)).spaces.map(space => space.windowId), [b.id]);
		assert.strictEqual(await activeWindowId(), b.id);
		assert.strictEqual(b.win.visible, true);
		assert.strictEqual(b.focusCalls, focusCallsBefore);
	});

	test('programmatic focus of a hidden space activates and reveals it', async () => {
		const { a, b } = await createTwoSpaces();

		a.focus(); // e.g. Switch Window, `code <folder>`, opening a file into that window

		assert.strictEqual(await activeWindowId(), a.id);
		assert.strictEqual(a.win.visible, true);
		assert.strictEqual(b.win.visible, false);
	});

	test('native focus event of a hidden space activates it', async () => {
		const { a, b } = await createTwoSpaces();

		a.win.emit('focus');

		assert.strictEqual(await activeWindowId(), a.id);
		assert.strictEqual(a.win.visible, true);
		assert.strictEqual(b.win.visible, false);
	});

	test('opening a folder that already belongs to a hidden space switches to it instead of duplicating', async () => {
		const { a, b } = await createTwoSpaces();

		// The windows service finds the existing window and focuses it
		windowsMainService.onOpen = () => {
			a.focus();
			return [a];
		};
		const result = await service.openFolderAsSpace(b.id, URI.file('/work/project-a'));

		assert.strictEqual(result.result, SpaceOperationResult.Ok);
		assert.strictEqual((await service.getSpaces(b.id)).spaces.length, 2);
		assert.strictEqual(await activeWindowId(), a.id);
		assert.strictEqual(a.win.visible, true);
		assert.strictEqual(b.win.visible, false);
	});

	test('auxiliary windows are hidden and restored with their space', async () => {
		const { a, b } = await createTwoSpaces();
		const auxiliary = new FakeAuxiliaryWindow(100, b.id);
		const minimizedAuxiliary = new FakeAuxiliaryWindow(101, b.id);
		minimizedAuxiliary.win.minimized = true;
		const otherAuxiliary = new FakeAuxiliaryWindow(102, 99);
		auxiliaryWindows.push(auxiliary, minimizedAuxiliary, otherAuxiliary);

		await service.switchToSpace(b.id, (await spaceOf(a)).id);
		assert.strictEqual(auxiliary.win.visible, false);
		assert.strictEqual(minimizedAuxiliary.win.visible, true, 'minimized auxiliary windows are left alone');
		assert.strictEqual(otherAuxiliary.win.visible, true);

		await service.switchToSpace(a.id, (await spaceOf(b)).id);
		assert.strictEqual(auxiliary.win.visible, true);
		assert.strictEqual(auxiliary.win.focused, false, 'restored without taking focus');
	});

	test('does not reveal another space while the application quits', async () => {
		const { a, b } = await createTwoSpaces();
		lifecycleMainService.quitRequested = true;

		windowsMainService.closeWindow(b);

		assert.strictEqual(a.win.visible, false);
		assert.strictEqual(await activeWindowId(), undefined);
	});

	test('revealCurrentSpace shows a hidden space, e.g. for a save prompt during shutdown', async () => {
		const { a, b } = await createTwoSpaces();

		await service.revealCurrentSpace(a.id);

		assert.strictEqual(await activeWindowId(), a.id);
		assert.strictEqual(a.win.visible, true);
		assert.strictEqual(b.win.visible, false);
	});

	test('smoothly switches away from and opens next to a fullscreen space', async () => {
		const { a, b } = await createTwoSpaces();
		b.isFullScreen = true;

		assert.strictEqual((await service.switchToSpace(b.id, (await spaceOf(a)).id)).result, SpaceOperationResult.Ok);
		assert.strictEqual(a.win.visible, true);
		assert.strictEqual(b.win.visible, false);

		assert.strictEqual((await service.openFolderAsSpace(a.id, URI.file('/work/project-c'))).result, SpaceOperationResult.Ok);
	});

	test('attention request of a hidden space marks it until it becomes active', async () => {
		const { a, b } = await createTwoSpaces();

		a.focus({ mode: FocusMode.Notify });
		assert.strictEqual((await spaceOf(a)).needsAttention, true);
		assert.strictEqual(a.win.visible, false, 'attention requests do not switch spaces');

		b.focus({ mode: FocusMode.Notify });
		assert.strictEqual((await spaceOf(b)).needsAttention, false, 'the active space is visible');

		await service.switchToSpace(b.id, (await spaceOf(a)).id);
		assert.strictEqual((await spaceOf(a)).needsAttention, false);
	});

	test('loading another folder in a space updates its name', async () => {
		const { b } = await createTwoSpaces();

		b.fireWillLoad('/work/project-c');

		assert.strictEqual((await spaceOf(b)).name, 'project-c');
	});

	test('reopening a crashed active space keeps the space in the replacement window', async () => {
		const { a, b } = await createTwoSpaces();
		const spaceB = await spaceOf(b);
		b.win.setBounds({ x: 7, y: 8, width: 1100, height: 750 });

		// Order in `CodeWindow.destroyWindow(reopen: true)`: destroy event, replacement window opens, crashed window closes
		b.fireDidDestroy();
		windowsMainService.windows.delete(b.id);
		const replacement = windowsMainService.createWindow(3, '/work/project-b');
		replacement.focus();
		b.fireDidClose();

		const snapshot = await service.getSpaces(undefined);
		assert.deepStrictEqual(snapshot.spaces.map(space => [space.id, space.windowId]), [[(await spaceOf(a)).id, a.id], [spaceB.id, replacement.id]]);
		assert.strictEqual(snapshot.activeSpaceId, spaceB.id);
		assert.strictEqual(replacement.win.visible, true);
		assert.strictEqual(a.win.visible, false, 'no second space is revealed next to the replacement');
		assert.deepStrictEqual(replacement.win.bounds, { x: 7, y: 8, width: 1100, height: 750 });

		// The replacement behaves like any other space window afterwards
		a.focus();
		assert.strictEqual(replacement.win.visible, false);
		windowsMainService.closeWindow(a);
		assert.strictEqual(replacement.win.visible, true);
	});

	test('reopening a crashed hidden space activates the replacement window', async () => {
		const { a, b } = await createTwoSpaces();
		const spaceA = await spaceOf(a);

		a.fireDidDestroy();
		windowsMainService.windows.delete(a.id);
		const replacement = windowsMainService.createWindow(3, '/work/project-a');
		a.fireDidClose();

		assert.strictEqual((await service.getSpaces(undefined)).activeSpaceId, spaceA.id);
		assert.strictEqual((await spaceOf(replacement)).id, spaceA.id);
		assert.strictEqual(replacement.win.visible, true);
		assert.strictEqual(b.win.visible, false);
	});

	test('closing a crashed space instead of reopening it removes the space', async () => {
		const { a, b } = await createTwoSpaces();

		b.fireDidDestroy();
		windowsMainService.windows.delete(b.id);
		b.fireDidClose();

		assert.deepStrictEqual((await service.getSpaces(undefined)).spaces.map(space => space.windowId), [a.id]);
		assert.strictEqual(a.win.visible, true);

		// A window opened later is not mistaken for a replacement
		windowsMainService.createWindow(4, '/work/project-d');
		assert.strictEqual((await service.getSpaces(undefined)).spaces.length, 1);
	});

	test('switching spaces hibernates previous space and awakens target space', async () => {
		const { a, b } = await createTwoSpaces();
		const spaceA = await spaceOf(a);

		// Switch back to Space A
		await service.switchToSpace(b.id, spaceA.id);

		// B should be hibernated (throttling true, state inactive message)
		assert.ok(b.win.webContents.throttlingCalls.includes(true), 'B should be background-throttled');
		assert.ok(b.sentMessages.some(m => m.channel === 'vscode:spaces:stateChange' && (m.args[0] as { state?: string } | undefined)?.state === 'inactive'), 'B should receive inactive stateChange');

		// A should be awakened (throttling false, state active message)
		assert.ok(a.win.webContents.throttlingCalls.includes(false), 'A should have background throttling disabled');
		assert.ok(a.sentMessages.some(m => m.channel === 'vscode:spaces:stateChange' && (m.args[0] as { state?: string } | undefined)?.state === 'active'), 'A should receive active stateChange');
	});

	test('auto-adopts new windows when autoAdoptWindows setting is enabled', async () => {
		await configurationService.setUserConfiguration(SPACES_AUTO_ADOPT_SETTING, true);

		const a = windowsMainService.createWindow(1, '/work/project-a');
		const b = windowsMainService.createWindow(2, '/work/project-b');

		const snapshot = await service.getSpaces(undefined);
		assert.strictEqual(snapshot.spaces.length, 2);
		assert.deepStrictEqual(snapshot.spaces.map(s => s.name), ['project-a', 'project-b']);
		assert.strictEqual(snapshot.activeSpaceId, snapshot.spaces[1].id);
		assert.strictEqual(b.win.visible, true);
		assert.strictEqual(a.win.visible, false);
	});

	test('persists spaces state and restores saved spaces on startup', async () => {
		await createTwoSpaces();
		const saved = stateService.getItem<{ spaces: Array<{ isActive?: boolean; customName?: string }> }>('spaces.state');
		assert.ok(saved);
		assert.strictEqual(saved.spaces.length, 2);
		assert.strictEqual(saved.spaces[1].isActive, true);
		assert.strictEqual(saved.spaces[0].customName, undefined);

		// Simulate fresh service startup with restoreOnStartup enabled
		const restoreConfig = new TestConfigurationService();
		await restoreConfig.setUserConfiguration(SPACES_RESTORE_ON_STARTUP_SETTING, true);
		const restoreWindowsMainService = new FakeWindowsMainService(store);
		const restoreService = store.add(new SpacesMainService(
			restoreWindowsMainService as unknown as IWindowsMainService,
			{ getWindows: () => [] } as unknown as IAuxiliaryWindowsMainService,
			{ args: { _: [] } } as unknown as IEnvironmentMainService,
			lifecycleMainService as unknown as ILifecycleMainService,
			restoreConfig,
			new NullLogService(),
			stateService
		));

		// Window 2 (active) and Window 1 (inactive) restored by VS Code on startup
		const win2 = restoreWindowsMainService.createWindow(2, '/work/project-b');
		const win1 = restoreWindowsMainService.createWindow(1, '/work/project-a');

		const restoreSnapshot = await restoreService.getSpaces(undefined);
		assert.strictEqual(restoreSnapshot.spaces.length, 2);
		assert.strictEqual(restoreSnapshot.activeSpaceId, restoreSnapshot.spaces[0].id);
		assert.strictEqual(win2.win.visible, true);
		assert.strictEqual(win1.win.visible, false);

		// Restored space without a custom name updates its name when loading a different folder
		win2.fireWillLoad('/work/project-z');
		assert.strictEqual((await restoreService.getSpaces(undefined)).spaces[0].name, 'project-z');
	});

	test('persists spaces state on shutdown even when quitRequested is true and preserves it during teardown', async () => {
		const onBeforeShutdown = store.add(new Emitter<void>());
		const onWillShutdown = store.add(new Emitter<void>());
		const quitLifecycle = {
			quitRequested: false,
			onBeforeShutdown: onBeforeShutdown.event,
			onWillShutdown: onWillShutdown.event
		};
		const quitWindows = new FakeWindowsMainService(store);
		const quitState = new FakeStateService();
		const quitService = store.add(new SpacesMainService(
			quitWindows as unknown as IWindowsMainService,
			{ getWindows: () => [] } as unknown as IAuxiliaryWindowsMainService,
			{ args: { _: [] } } as unknown as IEnvironmentMainService,
			quitLifecycle as unknown as ILifecycleMainService,
			configurationService,
			new NullLogService(),
			quitState
		));

		const a = quitWindows.createWindow(1, '/work/project-a');
		let b: FakeCodeWindow | undefined;
		quitWindows.onOpen = () => [b = quitWindows.createWindow(2, '/work/project-b')];
		await quitService.openFolderAsSpace(a.id, URI.file('/work/project-b'));
		assert.ok(b);
		b.win.setBounds({ x: 42, y: 84, width: 1400, height: 900 });

		// Simulate quit flow: quitRequested becomes true before onBeforeShutdown/onWillShutdown
		quitLifecycle.quitRequested = true;
		onBeforeShutdown.fire();
		onWillShutdown.fire();
		quitWindows.closeWindow(b);
		quitWindows.closeWindow(a);

		const persisted = quitState.getItem<{ spaces: Array<{ name: string; isActive?: boolean }>; lastFrame?: { bounds: IBounds } }>('spaces.state');
		assert.ok(persisted);
		assert.deepStrictEqual(persisted.spaces.map(s => [s.name, s.isActive]), [['project-a', false], ['project-b', true]]);
		assert.deepStrictEqual(persisted.lastFrame?.bounds, { x: 42, y: 84, width: 1400, height: 900 });
	});

	test('silent closeSpace closes background space without activating or flashing it', async () => {
		const { a, b } = await createTwoSpaces();
		const focusCallsBefore = a.focusCalls;

		const result = await service.closeSpace(b.id, (await spaceOf(a)).id, { silent: true });

		assert.strictEqual(result.result, SpaceOperationResult.Ok);
		assert.strictEqual(a.win.closeCalls, 1);
		assert.strictEqual(a.focusCalls, focusCallsBefore, 'should not focus background space during silent close');
		assert.strictEqual(a.win.visible, false, 'should not show background space during silent close');
		assert.strictEqual(await activeWindowId(), b.id);
	});

	test('preserves dirty empty window on startup using basename backup comparison', async () => {
		const startupConfig = new TestConfigurationService();
		await startupConfig.setUserConfiguration(SPACES_AUTO_ADOPT_SETTING, true);
		const startupWindows = new FakeWindowsMainService(store);
		const backupService = {
			getEmptyWindowBackups: () => [{ backupFolder: 'backup-123' }]
		};
		const startupService = store.add(new SpacesMainService(
			startupWindows as unknown as IWindowsMainService,
			{ getWindows: () => [] } as unknown as IAuxiliaryWindowsMainService,
			{ args: { _: [] } } as unknown as IEnvironmentMainService,
			lifecycleMainService as unknown as ILifecycleMainService,
			startupConfig,
			new NullLogService(),
			stateService,
			backupService as unknown as import('../../../backup/electron-main/backup.js').IBackupMainService
		));

		const empty1 = new FakeCodeWindow(1, undefined, { x: 0, y: 0, width: 800, height: 600 }, store);
		empty1.config.isInitialStartup = true;
		startupWindows.windows.set(1, empty1);
		(startupWindows as unknown as { _onDidOpenWindow: Emitter<FakeCodeWindow> })._onDidOpenWindow.fire(empty1);

		const dirtyEmpty2 = new FakeCodeWindow(2, undefined, { x: 0, y: 0, width: 800, height: 600 }, store);
		dirtyEmpty2.config.isInitialStartup = true;
		dirtyEmpty2.backupPath = '/tmp/Backups/backup-123';
		startupWindows.windows.set(2, dirtyEmpty2);
		(startupWindows as unknown as { _onDidOpenWindow: Emitter<FakeCodeWindow> })._onDidOpenWindow.fire(dirtyEmpty2);

		assert.strictEqual(dirtyEmpty2.win.closeCalls, 0, 'dirty empty window must not be closed as duplicate');
		assert.strictEqual((await startupService.getSpaces(undefined)).spaces.length, 2);
	});

	test('revealCurrentSpace(undefined) reveals active Space and restores minimized windows on Dock activate', async () => {
		const { b } = await createTwoSpaces();
		b.win.visible = false;
		b.win.minimized = true;

		await service.revealCurrentSpace(undefined);

		assert.strictEqual(b.win.restoreCalls, 1);
		assert.strictEqual(b.win.minimized, false);
		assert.strictEqual(b.win.visible, true);
	});

	test('skips setBackgroundThrottling for remoteAuthority SSH Spaces and honors resourceOptimization setting', async () => {
		const sshWin = new FakeCodeWindow(1, undefined, { x: 0, y: 0, width: 1000, height: 700 }, store, { remoteAuthority: 'ssh-remote+prod' });
		windowsMainService.windows.set(1, sshWin);
		await service.addCurrentWindowAsSpace(sshWin.id);

		const localWin = new FakeCodeWindow(2, '/work/local-b', { x: 0, y: 0, width: 1000, height: 700 }, store);
		windowsMainService.windows.set(2, localWin);
		windowsMainService.onOpen = () => [localWin];
		await service.openFolderAsSpace(sshWin.id, URI.file('/work/local-b'));

		// SSH Space was backgrounded by opening local-b: throttling must remain false
		assert.ok(!sshWin.win.webContents.throttlingCalls.includes(true), 'SSH Space must not enable background timer throttling');
		assert.ok(sshWin.sentMessages.some(m => m.channel === 'vscode:spaces:stateChange' && (m.args[0] as { state?: string } | undefined)?.state === 'inactive'));

		// Disabling resourceOptimization prevents throttling on subsequent local switches too
		await configurationService.setUserConfiguration(SPACES_RESOURCE_OPTIMIZATION_SETTING, false);
		await service.switchToSpace(localWin.id, (await spaceOf(sshWin)).id);
		assert.ok(!localWin.win.webContents.throttlingCalls.includes(true), 'Local Space should not be throttled when resourceOptimization is false');
	});

	test('preserves simple full-screen state across Space switches', async () => {
		const { a, b } = await createTwoSpaces();
		b.win.setSimpleFullScreen(true);
		b.isFullScreen = true;

		await service.switchToSpace(b.id, (await spaceOf(a)).id);
		assert.strictEqual(b.win.isSimpleFullScreen(), false, 'backgrounded Space should exit simple fullscreen while hidden');

		await service.switchToSpace(a.id, (await spaceOf(b)).id);
		assert.strictEqual(b.win.isSimpleFullScreen(), true, 'returned Space should restore simple fullscreen');
	});

	test('handles 50 rapid hibernate/awaken toggles before window ready without duplicate stateChange IPC', async () => {
		const a = windowsMainService.createWindow(1, '/work/project-a');
		const b = new FakeCodeWindow(2, '/work/project-b', { x: 0, y: 0, width: 1000, height: 700 }, store);
		b.makeUnready();
		windowsMainService.windows.set(2, b);
		windowsMainService.onOpen = () => [b];

		await service.openFolderAsSpace(a.id, URI.file('/work/project-b'));
		const spaceA = await spaceOf(a);
		const spaceB = await spaceOf(b);

		for (let i = 0; i < 25; i++) {
			await service.switchToSpace(b.id, spaceA.id);
			await service.switchToSpace(a.id, spaceB.id);
		}
		await service.switchToSpace(b.id, spaceA.id);

		const messagesBeforeReady = b.sentMessages.length;
		b.signalReady();
		await new Promise<void>(resolve => setTimeout(resolve, 20));

		const newInactiveMsgs = b.sentMessages.slice(messagesBeforeReady).filter(m => (m.args[0] as { state?: string } | undefined)?.state === 'inactive');
		assert.strictEqual(newInactiveMsgs.length, 1, 'should emit exactly one inactive stateChange for the latest hibernation generation');
	});

	test('sanitizes stale CLI remote flags and deduplicates concurrent openFolderAsSpace calls', async () => {
		const envWithRemote = { args: { _: ['/old/path'], remote: 'ssh-remote+stale', wait: true } };
		const dedupWindows = new FakeWindowsMainService(store);
		const dedupService = store.add(new SpacesMainService(
			dedupWindows as unknown as IWindowsMainService,
			{ getWindows: () => [] } as unknown as IAuxiliaryWindowsMainService,
			envWithRemote as unknown as IEnvironmentMainService,
			lifecycleMainService as unknown as ILifecycleMainService,
			configurationService,
			new NullLogService(),
			new FakeStateService()
		));

		const a = dedupWindows.createWindow(1, '/work/project-a');
		let createdCount = 0;
		dedupWindows.onOpen = () => {
			createdCount++;
			return [dedupWindows.createWindow(2, '/work/project-b')];
		};

		const targetUri = URI.file('/work/project-b');
		const [r1, r2] = await Promise.all([
			dedupService.openFolderAsSpace(a.id, targetUri),
			dedupService.openFolderAsSpace(a.id, targetUri)
		]);

		assert.strictEqual(createdCount, 1, 'concurrent open calls for the same folder should be deduplicated');
		assert.strictEqual(r1.result, SpaceOperationResult.Ok);
		assert.strictEqual(r2.result, SpaceOperationResult.Ok);
		assert.strictEqual(dedupWindows.openCalls[0].cli.remote, undefined);
		assert.strictEqual(dedupWindows.openCalls[0].cli.wait, undefined);
		assert.deepStrictEqual(dedupWindows.openCalls[0].cli._, []);
	});

	test('recovers safely from malformed persisted spaces.state and honors spaces.enabled = false', async () => {
		const badState = new FakeStateService();
		badState.setItem('spaces.state', { spaces: [{ bad: true }, null, { name: 42 }], lastFrame: { bounds: { width: -1 } } });
		const disabledConfig = new TestConfigurationService();
		await disabledConfig.setUserConfiguration(SPACES_ENABLED_SETTING, false);

		const guardedWindows = new FakeWindowsMainService(store);
		const guardedService = store.add(new SpacesMainService(
			guardedWindows as unknown as IWindowsMainService,
			{ getWindows: () => [] } as unknown as IAuxiliaryWindowsMainService,
			{ args: { _: [] } } as unknown as IEnvironmentMainService,
			lifecycleMainService as unknown as ILifecycleMainService,
			disabledConfig,
			new NullLogService(),
			badState
		));

		guardedWindows.createWindow(1, '/work/project-a');
		guardedWindows.createWindow(2, '/work/project-b');
		assert.strictEqual((await guardedService.getSpaces(undefined)).spaces.length, 0, 'should not auto-adopt windows when spaces.enabled is false');
	});
});
