/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './media/spaces.css';
import { $, append, isHTMLElement } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { BaseActionViewItem, IBaseActionViewItemOptions } from '../../../../base/browser/ui/actionbar/actionViewItems.js';
import { getDefaultHoverDelegate } from '../../../../base/browser/ui/hover/hoverDelegateFactory.js';
import { IAction } from '../../../../base/common/actions.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, DisposableMap, DisposableStore, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { localize } from '../../../../nls.js';
import { IActionViewItemService } from '../../../../platform/actions/browser/actionViewItemService.js';
import { MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { IDialogService } from '../../../../platform/dialogs/common/dialogs.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { INativeHostService } from '../../../../platform/native/common/native.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { ipcRenderer } from '../../../../base/parts/sandbox/electron-browser/globals.js';
import { IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { ISpace, ISpacesService, ISpacesSnapshot, SPACES_AUTO_ADOPT_SETTING, SPACES_ENABLED_SETTING, SPACES_FOCUS_EDITOR_SETTING, SPACES_REFRESH_TERMINALS_SETTING, SPACES_RESOURCE_OPTIMIZATION_SETTING, SPACES_RESTORE_ON_STARTUP_SETTING } from '../../../../platform/spaces/common/spaces.js';
import { ITerminalInstance, ITerminalService } from '../../terminal/browser/terminal.js';
import { TerminalStatus } from '../../terminal/browser/terminalStatusList.js';
import { workbenchConfigurationNodeBase } from '../../../common/configuration.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { ILifecycleService } from '../../../services/lifecycle/common/lifecycle.js';
import { IStatusbarEntryAccessor, IStatusbarService, StatusbarAlignment } from '../../../services/statusbar/browser/statusbar.js';
import '../../../services/spaces/electron-browser/spacesService.js';
import {
	AddCurrentWindowAsSpaceAction, AddNewSpaceAction, CloseCurrentSpaceAction, CloseInactiveSpacesAction,
	CreatePullRequestAction, CreateWorktreeSpaceAction, ListSpacesAction, NewEmptySpaceAction,
	OpenFolderAsNewSpaceAction, OpenOnGitHubAction, OpenRemoteSSHSpaceAction,
	OpenWorkspaceAsNewSpaceAction, ReloadCurrentSpaceAction, RemoveSpaceAction, RenameCurrentSpaceAction, SpacesCommandId,
	SwitchSpaceAction, SwitchToSpace1Action, SwitchToSpace2Action,
	SwitchToSpace3Action, SwitchToSpace4Action, SwitchToSpace5Action,
	SwitchToSpace6Action, SwitchToSpace7Action, SwitchToSpace8Action,
	SwitchToSpace9Action, TitleBarNewSpaceAction, TitleBarSpacesPickerAction, TogglePreviousSpaceAction,
	ShowSpacesShortcutsAction
} from './spacesActions.js';

//#region Configuration

Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	...workbenchConfigurationNodeBase,
	properties: {
		[SPACES_ENABLED_SETTING]: {
			type: 'boolean',
			default: true,
			tags: ['experimental'],
			markdownDescription: localize('spaces.enabled', "Enables Spaces: several fully independent windows (own workspace, extension host, terminals and state) hosted behind one window frame. Switching Spaces keeps inactive Spaces running.")
		},
		[SPACES_RESOURCE_OPTIMIZATION_SETTING]: {
			type: 'boolean',
			default: true,
			tags: ['experimental'],
			markdownDescription: localize('spaces.resourceOptimization', "Throttles Chromium timers and animations in hidden local Spaces (`setBackgroundThrottling` and CSS animation suspension) while keeping terminals and extension hosts alive.")
		},
		[SPACES_AUTO_ADOPT_SETTING]: {
			type: 'boolean',
			default: true,
			tags: ['experimental'],
			markdownDescription: localize('spaces.autoAdoptWindows', "Automatically adopts newly opened workspace windows (from CLI or file dialogs) into the Spaces frame.")
		},
		[SPACES_RESTORE_ON_STARTUP_SETTING]: {
			type: 'boolean',
			default: true,
			tags: ['experimental'],
			markdownDescription: localize('spaces.restoreOnStartup', "Automatically restores previous Spaces and keeps them grouped behind the same frame across application restarts.")
		},
		[SPACES_FOCUS_EDITOR_SETTING]: {
			type: 'boolean',
			default: true,
			tags: ['experimental'],
			markdownDescription: localize('spaces.focusEditorOnSwitch', "Automatically restores focus to the active editor group when switching between Spaces.")
		},
		[SPACES_REFRESH_TERMINALS_SETTING]: {
			type: 'boolean',
			default: true,
			tags: ['experimental'],
			markdownDescription: localize('spaces.refreshTerminalsOnSwitch', "Automatically refreshes and re-layouts terminal viewports when switching Spaces to cleanly display output accumulated in the background.")
		}
	}
});

//#endregion

//#region Actions

registerAction2(NewEmptySpaceAction);
registerAction2(AddNewSpaceAction);
registerAction2(OpenFolderAsNewSpaceAction);
registerAction2(OpenWorkspaceAsNewSpaceAction);
registerAction2(AddCurrentWindowAsSpaceAction);
registerAction2(SwitchSpaceAction);
registerAction2(TogglePreviousSpaceAction);
registerAction2(CloseCurrentSpaceAction);
registerAction2(CloseInactiveSpacesAction);
registerAction2(RemoveSpaceAction);
registerAction2(RenameCurrentSpaceAction);
registerAction2(ReloadCurrentSpaceAction);
registerAction2(ListSpacesAction);
registerAction2(TitleBarSpacesPickerAction);
registerAction2(TitleBarNewSpaceAction);
registerAction2(OpenRemoteSSHSpaceAction);
registerAction2(OpenOnGitHubAction);
registerAction2(CreatePullRequestAction);
registerAction2(CreateWorktreeSpaceAction);
registerAction2(SwitchToSpace1Action);
registerAction2(SwitchToSpace2Action);
registerAction2(SwitchToSpace3Action);
registerAction2(SwitchToSpace4Action);
registerAction2(SwitchToSpace5Action);
registerAction2(SwitchToSpace6Action);
registerAction2(SwitchToSpace7Action);
registerAction2(SwitchToSpace8Action);
registerAction2(SwitchToSpace9Action);
registerAction2(ShowSpacesShortcutsAction);

//#endregion

//#region Current Space tracking

function getCurrentSpace(snapshot: ISpacesSnapshot | undefined, windowId: number): ISpace | undefined {
	return snapshot?.spaces.find(space => space.windowId === windowId);
}

function getSpaceLabel(space: ISpace | undefined): string {
	return space ? localize('spaces.label', "Space: {0}", space.name) : localize('spaces.noSpace', "Spaces");
}

function getAttentionCount(snapshot: ISpacesSnapshot | undefined): number {
	return snapshot?.spaces.filter(space => space.needsAttention).length ?? 0;
}

function getAttentionLabel(count: number): string {
	return count === 1 ? localize('spaces.attentionOne', "1 Space needs attention") : localize('spaces.attentionMany', "{0} Spaces need attention", count);
}

//#endregion

//#region Title bar

class SpacesTitleBarWidget extends BaseActionViewItem {

	private labelElement: HTMLElement | undefined;
	private attentionElement: HTMLElement | undefined;

	constructor(
		action: IAction,
		options: IBaseActionViewItemOptions | undefined,
		@ISpacesService private readonly spacesService: ISpacesService,
		@INativeHostService private readonly nativeHostService: INativeHostService,
		@IHoverService private readonly hoverService: IHoverService,
		@IKeybindingService private readonly keybindingService: IKeybindingService
	) {
		super(undefined, action, options);
	}

	override render(container: HTMLElement): void {
		super.render(container);

		container.classList.add('spaces-titlebar-widget');
		container.setAttribute('role', 'button');
		container.setAttribute('aria-haspopup', 'listbox');

		const switchKb = this.keybindingService.lookupKeybinding(SpacesCommandId.SwitchSpace)?.getLabel() ?? 'Cmd+Alt+S';
		const prevKb = this.keybindingService.lookupKeybinding(SpacesCommandId.TogglePreviousSpace)?.getLabel() ?? 'Cmd+Alt+Tab';
		const newKb = this.keybindingService.lookupKeybinding(SpacesCommandId.NewEmptySpace)?.getLabel() ?? 'Cmd+Alt+N';
		const cheatsheetKb = this.keybindingService.lookupKeybinding(SpacesCommandId.ShowSpacesShortcuts)?.getLabel() ?? 'Cmd+Alt+/';
		this._register(this.hoverService.setupManagedHover(
			getDefaultHoverDelegate('element'),
			container,
			localize('spaces.titleBarHoverDynamic', "Spaces ({0}) • Previous: {1} • New: {2} • Cheatsheet: {3}", switchKb, prevKb, newKb, cheatsheetKb)
		));

		append(container, $(`span.spaces-titlebar-widget-icon${ThemeIcon.asCSSSelector(Codicon.window)}`));
		this.labelElement = append(container, $('span.spaces-titlebar-widget-label'));
		this.attentionElement = append(container, $(`span.spaces-titlebar-widget-attention${ThemeIcon.asCSSSelector(Codicon.bellDot)}`));
		append(container, $(`span.spaces-titlebar-widget-chevron${ThemeIcon.asCSSSelector(Codicon.chevronDown)}`));

		this.update(undefined);
		this._register(this.spacesService.onDidChangeSpaces(snapshot => this.update(snapshot)));
		this.spacesService.getSpaces().then(snapshot => {
			if (!this._store.isDisposed) {
				this.update(snapshot);
			}
		});
	}

	private update(snapshot: ISpacesSnapshot | undefined): void {
		if (!this.labelElement || !this.attentionElement || !this.element) {
			return;
		}

		const label = getSpaceLabel(getCurrentSpace(snapshot, this.nativeHostService.windowId));
		const attentionCount = getAttentionCount(snapshot);
		this.labelElement.textContent = label;
		this.attentionElement.style.display = attentionCount > 0 ? '' : 'none';
		this.element.setAttribute('aria-label', attentionCount > 0 ? `${label}, ${getAttentionLabel(attentionCount)}` : label);
	}
}

class SpacesTitleBarContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.spaces.titleBar';

	constructor(
		@IActionViewItemService actionViewItemService: IActionViewItemService,
		@IInstantiationService instantiationService: IInstantiationService
	) {
		super();

		this._register(actionViewItemService.register(MenuId.TitleBarAdjacentCenter, SpacesCommandId.TitleBarPicker, (action, options) => {
			return instantiationService.createInstance(SpacesTitleBarWidget, action, options);
		}, undefined));
	}
}

registerWorkbenchContribution2(SpacesTitleBarContribution.ID, SpacesTitleBarContribution, WorkbenchPhase.AfterRestored);

//#endregion

//#region Status bar and dialog guard

class SpacesStatusContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.spaces.status';

	private readonly statusEntry = this._register(new MutableDisposable<IStatusbarEntryAccessor>());
	private readonly enablementListeners = this._register(new MutableDisposable<DisposableStore>());

	private snapshot: ISpacesSnapshot | undefined;
	private shutdownRequested = false;
	private isInactiveState: boolean | undefined;

	constructor(
		@ISpacesService private readonly spacesService: ISpacesService,
		@INativeHostService private readonly nativeHostService: INativeHostService,
		@IStatusbarService private readonly statusbarService: IStatusbarService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ILifecycleService private readonly lifecycleService: ILifecycleService,
		@IDialogService private readonly dialogService: IDialogService,
		@ITerminalService private readonly terminalService: ITerminalService,
		@IEditorGroupsService private readonly editorGroupsService: IEditorGroupsService
	) {
		super();

		this.updateEnablement();
		this._register(this.configurationService.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(SPACES_ENABLED_SETTING)) {
				this.updateEnablement();
			} else if (e.affectsConfiguration(SPACES_RESOURCE_OPTIMIZATION_SETTING)) {
				if (this.snapshot) {
					this.updateStatus(this.snapshot);
				}
			}
		}));
	}

	private updateEnablement(): void {
		if (!this.configurationService.getValue<boolean>(SPACES_ENABLED_SETTING)) {
			this.enablementListeners.clear();
			this.statusEntry.clear();
			this.isInactiveState = undefined;
			mainWindow.document.body.classList.remove('spaces-inactive');
			return;
		}

		if (this.enablementListeners.value) {
			return;
		}

		const store = this.enablementListeners.value = new DisposableStore();
		const terminalDisposables = store.add(new DisposableMap<ITerminalInstance, DisposableStore>());

		store.add(this.spacesService.onDidChangeSpaces(snapshot => this.updateStatus(snapshot)));
		this.spacesService.getSpaces().then(snapshot => {
			if (!this._store.isDisposed && this.enablementListeners.value === store) {
				this.updateStatus(snapshot);
			}
		});

		// Hook direct stateChange IPC from main process for zero-latency awakening
		const onStateChange = (_event: unknown, ...args: unknown[]) => {
			const data = args[0] as { state: string } | undefined;
			if (data) {
				this.handleStateChange(data.state === 'active', true);
			}
		};
		ipcRenderer.on('vscode:spaces:stateChange', onStateChange);
		store.add({ dispose: () => ipcRenderer.removeListener('vscode:spaces:stateChange', onStateChange) });

		// Hook terminal bell & agent attention needed when inactive
		const hookTerminal = (instance: ITerminalInstance) => {
			if (terminalDisposables.has(instance)) {
				return;
			}
			const termStore = new DisposableStore();
			termStore.add(instance.statusList.onDidAddStatus(status => {
				if (status.id === TerminalStatus.Bell || status.id === TerminalStatus.ShellIntegrationAttentionNeeded) {
					if (getCurrentSpace(this.snapshot, this.nativeHostService.windowId)?.state === 'inactive') {
						this.spacesService.requestAttention();
					}
				}
			}));
			termStore.add(instance.onDisposed(() => {
				terminalDisposables.deleteAndDispose(instance);
			}));
			terminalDisposables.set(instance, termStore);
		};
		for (const instance of this.terminalService.instances) {
			hookTerminal(instance);
		}
		store.add(this.terminalService.onDidCreateInstance(instance => hookTerminal(instance)));

		// A dialog in a hidden Space is invisible. When the Space is asked to shut
		// down (e.g. on quit, asking about unsaved changes) show it first; otherwise
		// mark it as needing attention in the Spaces UI of the visible Space.
		store.add(this.lifecycleService.onBeforeShutdown(() => this.shutdownRequested = true));
		store.add(this.lifecycleService.onShutdownVeto(() => this.shutdownRequested = false));
		store.add(this.dialogService.onWillShowDialog(() => {
			if (getCurrentSpace(this.snapshot, this.nativeHostService.windowId)?.state !== 'inactive') {
				return;
			}

			if (this.shutdownRequested) {
				this.spacesService.revealCurrentSpace();
			} else {
				this.spacesService.requestAttention();
			}
		}));
	}

	private handleStateChange(isActive: boolean, fromSwitch: boolean): void {
		const optimizationEnabled = this.configurationService.getValue<boolean>(SPACES_RESOURCE_OPTIMIZATION_SETTING) ?? true;
		mainWindow.document.body.classList.toggle('spaces-inactive', !isActive && optimizationEnabled);

		const wasInactive = this.isInactiveState === true;
		this.isInactiveState = !isActive;

		if (isActive && (fromSwitch || wasInactive)) {
			// Refresh terminals so background output from AI agents or builds is cleanly rendered
			if (this.configurationService.getValue<boolean>(SPACES_REFRESH_TERMINALS_SETTING) ?? true) {
				for (const instance of this.terminalService.instances) {
					if (instance.isVisible) {
						const domEl = instance.domElement;
						if (domEl && domEl.clientWidth > 0 && domEl.clientHeight > 0) {
							instance.layout({ width: domEl.clientWidth, height: domEl.clientHeight });
						}
						const xterm = instance.xterm;
						if (xterm) {
							xterm.raw.refresh(0, xterm.raw.rows - 1);
							xterm.forceRedraw();
							xterm.refresh();
						}
					}
				}
			}

			// Restore focus to active editor only on Space switch if focus isn't already inside a terminal/widget
			if (fromSwitch && (this.configurationService.getValue<boolean>(SPACES_FOCUS_EDITOR_SETTING) ?? true)) {
				const activeEl = mainWindow.document.activeElement;
				const inTerminal = isHTMLElement(activeEl) && !!activeEl.closest('.terminal-wrapper, .xterm');
				if (!inTerminal) {
					this.editorGroupsService.activeGroup?.focus();
				}
			}
		}
	}

	private updateStatus(snapshot: ISpacesSnapshot): void {
		if (!this.enablementListeners.value) {
			return;
		}

		this.snapshot = snapshot;

		const current = getCurrentSpace(snapshot, this.nativeHostService.windowId);
		const isInactive = current?.state === 'inactive';
		this.handleStateChange(!isInactive, false);

		const attentionCount = getAttentionCount(snapshot);
		const text = attentionCount > 0
			? `$(${Codicon.window.id}) ${getSpaceLabel(current)} $(${Codicon.bellDot.id}) ${attentionCount}`
			: `$(${Codicon.window.id}) ${getSpaceLabel(current)}`;
		const tooltip = [
			current
				? localize('spaces.statusTooltip', "{0} of {1} Spaces. Click to switch.", snapshot.spaces.indexOf(current) + 1, snapshot.spaces.length)
				: localize('spaces.statusTooltipNone', "Spaces: open folders as independent Spaces in this window frame."),
			...(attentionCount > 0 ? [getAttentionLabel(attentionCount)] : [])
		].join('\n');
		const entry = {
			name: localize('spaces.statusName', "Spaces"),
			text,
			ariaLabel: attentionCount > 0 ? `${getSpaceLabel(current)}, ${getAttentionLabel(attentionCount)}` : getSpaceLabel(current),
			tooltip,
			command: SpacesCommandId.SwitchSpace
		};

		if (this.statusEntry.value) {
			this.statusEntry.value.update(entry);
		} else {
			this.statusEntry.value = this.statusbarService.addEntry(entry, 'status.workbench.spaces', StatusbarAlignment.LEFT, 10000);
		}
	}
}

registerWorkbenchContribution2(SpacesStatusContribution.ID, SpacesStatusContribution, WorkbenchPhase.AfterRestored);

//#endregion
