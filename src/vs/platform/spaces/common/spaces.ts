/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event } from '../../../base/common/event.js';
import { basename, extname } from '../../../base/common/resources.js';
import { URI, UriComponents } from '../../../base/common/uri.js';
import { localize } from '../../../nls.js';
import { createDecorator } from '../../instantiation/common/instantiation.js';

/**
 * Spaces group several fully independent workbench windows behind one
 * visible frame. Every Space is backed by its own window (own renderer,
 * extension host, terminals, storage and lifecycle); only the active Space
 * is visible. See `docs/spaces-architecture-notes.md`.
 */

export const SPACES_ENABLED_SETTING = 'workbench.experimental.spaces.enabled';
export const SPACES_RESOURCE_OPTIMIZATION_SETTING = 'workbench.experimental.spaces.resourceOptimization';
export const SPACES_AUTO_ADOPT_SETTING = 'workbench.experimental.spaces.autoAdoptWindows';
export const SPACES_RESTORE_ON_STARTUP_SETTING = 'workbench.experimental.spaces.restoreOnStartup';
export const SPACES_FOCUS_EDITOR_SETTING = 'workbench.experimental.spaces.focusEditorOnSwitch';
export const SPACES_REFRESH_TERMINALS_SETTING = 'workbench.experimental.spaces.refreshTerminalsOnSwitch';

export const SPACES_CHANNEL_NAME = 'spaces';

export type SpaceState = 'active' | 'inactive';

export interface ISpaceWorkspace {
	readonly kind: 'folder' | 'workspace';
	readonly uri: URI;
}

export interface ISpace {
	readonly id: string;
	readonly name: string;
	/** User-assigned custom name, or `undefined` when using the derived default name. */
	readonly customName?: string;
	/** Identifier of the window that hosts this Space. */
	readonly windowId: number;
	/** `undefined` for an empty Space. */
	readonly workspace: ISpaceWorkspace | undefined;
	readonly createdAt: number;
	readonly lastActiveAt: number;
	readonly state: SpaceState;
	/**
	 * `true` when the Space asked for attention (a modal dialog or a window
	 * attention request) while it was inactive. Cleared when it becomes active.
	 */
	readonly needsAttention: boolean;
}

export interface ISpacesSnapshot {
	/** Spaces in creation order. */
	readonly spaces: readonly ISpace[];
	readonly activeSpaceId: string | undefined;
}

export const enum SpaceOperationResult {
	Ok = 'ok',
	UnknownSpace = 'unknownSpace',
	UnsupportedWindow = 'unsupportedWindow',
	NativeFullScreen = 'nativeFullScreen',
	OpenFailed = 'openFailed'
}

export interface ICloseSpaceOptions {
	/**
	 * When true, closes the Space's window without activating/revealing it first.
	 * If a dirty-state prompt is shown, the Space will still be revealed automatically.
	 */
	readonly silent?: boolean;
}

export interface ISpaceOperationResult {
	readonly result: SpaceOperationResult;
	readonly space?: ISpace;
}

/**
 * Service surface shared by the main process implementation and the renderer
 * proxy. The main process variant receives the calling window id as first
 * argument (see `ISpacesMainService`).
 */
export interface ICommonSpacesService {

	readonly _serviceBrand: undefined;

	readonly onDidChangeSpaces: Event<ISpacesSnapshot>;

	getSpaces(): Promise<ISpacesSnapshot>;

	/** Opens a new empty window as Space and makes it active. The calling window becomes a Space if it is not one yet. */
	createEmptySpace(): Promise<ISpaceOperationResult>;

	/** Opens a folder in a new window as Space and makes it active. If the folder is already open in a window, that window becomes the Space. */
	openFolderAsSpace(folderUri: UriComponents): Promise<ISpaceOperationResult>;

	/** Same as `openFolderAsSpace` for a `.code-workspace` file. */
	openWorkspaceAsSpace(workspaceUri: UriComponents): Promise<ISpaceOperationResult>;

	/** Adds the calling window as a Space without opening anything. */
	addCurrentWindowAsSpace(): Promise<ISpaceOperationResult>;

	switchToSpace(spaceId: string): Promise<ISpaceOperationResult>;

	/** Closes the Space's window through the regular window lifecycle (may be vetoed, e.g. for unsaved changes). */
	closeSpace(spaceId: string, options?: ICloseSpaceOptions): Promise<ISpaceOperationResult>;

	renameSpace(spaceId: string, name: string): Promise<ISpaceOperationResult>;

	/** Makes the calling window the active Space if it is a hidden Space. */
	revealCurrentSpace(): Promise<void>;

	/** Marks the calling window's Space as needing attention if it is inactive. */
	requestAttention(): Promise<void>;
}

export const ISpacesService = createDecorator<ISpacesService>('spacesService');
export interface ISpacesService extends ICommonSpacesService { }

export function getDefaultSpaceName(workspace: ISpaceWorkspace | undefined, emptyIndex: number): string {
	if (!workspace) {
		return localize('emptySpaceName', "Empty Space {0}", emptyIndex);
	}

	let name = basename(workspace.uri);
	if (workspace.kind === 'workspace') {
		const extension = extname(workspace.uri);
		if (extension) {
			name = name.substring(0, name.length - extension.length);
		}
	}

	if (!name) {
		if (workspace.uri.scheme === 'vscode-remote') {
			name = 'Remote';
		} else {
			name = workspace.uri.authority || workspace.uri.toString();
		}
	}

	// Smart Host Naming: append [hostname] for remote SSH or other remote spaces
	if (workspace.uri.scheme === 'vscode-remote' && workspace.uri.authority) {
		const authority = workspace.uri.authority;
		if (authority.startsWith('ssh-remote+')) {
			const host = authority.substring('ssh-remote+'.length);
			const displayName = name === 'Remote' ? 'SSH' : name;
			return `${displayName} [${host}]`;
		}
		const plusIndex = authority.indexOf('+');
		if (plusIndex !== -1) {
			const host = authority.substring(plusIndex + 1);
			return `${name} [${host}]`;
		}
	}

	return name;
}
