/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { IFileDialogService, IOpenDialogOptions } from '../../../../../platform/dialogs/common/dialogs.js';
import { TestInstantiationService } from '../../../../../platform/instantiation/test/common/instantiationServiceMock.js';
import { INativeHostService } from '../../../../../platform/native/common/native.js';
import { INotificationService } from '../../../../../platform/notification/common/notification.js';
import { TestNotificationService } from '../../../../../platform/notification/test/common/testNotificationService.js';
import { ISpace, ISpacesService, SpaceOperationResult } from '../../../../../platform/spaces/common/spaces.js';
import { CloseInactiveSpacesAction, extractGitBranch, extractGitHubUrl, OpenFolderAsNewSpaceAction, OpenWorkspaceAsNewSpaceAction } from '../../electron-browser/spacesActions.js';

suite('Spaces actions', () => {

	const store = ensureNoDisposablesAreLeakedInTestSuite();

	function openLabelsOf(options: IOpenDialogOptions | undefined): string[] {
		const openLabel = options?.openLabel;
		if (typeof openLabel === 'string') {
			return [openLabel];
		}

		return openLabel ? [openLabel.withMnemonic, openLabel.withoutMnemonic] : [];
	}

	async function runAndCaptureDialog(action: OpenFolderAsNewSpaceAction | OpenWorkspaceAsNewSpaceAction): Promise<IOpenDialogOptions | undefined> {
		const instantiationService = store.add(new TestInstantiationService());
		let captured: IOpenDialogOptions | undefined;

		instantiationService.stub(IFileDialogService, {
			defaultFolderPath: async () => URI.file('/work'),
			defaultWorkspacePath: async () => URI.file('/work'),
			showOpenDialog: async (options: IOpenDialogOptions) => {
				captured = options;
				return undefined; // cancelled
			}
		});
		instantiationService.stub(ISpacesService, {});
		instantiationService.stub(INotificationService, new TestNotificationService());

		await instantiationService.invokeFunction(accessor => action.run(accessor));

		return captured;
	}

	test('folder dialog button label has no raw mnemonic markers', async () => {
		const labels = openLabelsOf(await runAndCaptureDialog(new OpenFolderAsNewSpaceAction()));

		assert.ok(labels.length > 0);
		for (const label of labels) {
			assert.ok(!label.includes('&&'), `unexpected '&&' in '${label}'`);
			assert.ok(label.replace(/[&_]/g, '').includes('Open as Space'), label);
		}
	});

	test('workspace dialog button label has no raw mnemonic markers', async () => {
		const labels = openLabelsOf(await runAndCaptureDialog(new OpenWorkspaceAsNewSpaceAction()));

		assert.ok(labels.length > 0);
		for (const label of labels) {
			assert.ok(!label.includes('&&'), `unexpected '&&' in '${label}'`);
		}
	});

	test('extractGitHubUrl prefers origin remote and handles ssh://, git@, and https URLs', () => {
		const config = [
			'[remote "upstream"]',
			'\turl = https://github.com/microsoft/vscode.git',
			'[remote "origin"]',
			'\turl = ssh://git@github.com/Lokknath/vscode-spaces.git'
		].join('\n');
		assert.strictEqual(extractGitHubUrl(config), 'https://github.com/Lokknath/vscode-spaces');
		assert.strictEqual(extractGitHubUrl('[remote "origin"]\n\turl = git@github.com:org/repo.git'), 'https://github.com/org/repo');
		assert.strictEqual(extractGitBranch('ref: refs/heads/feature/spaces-fix\n'), 'feature/spaces-fix');
	});

	test('CloseInactiveSpacesAction polls smoothly for async extension host close before reporting', async () => {
		const instantiationService = store.add(new TestInstantiationService());
		let spaces: ISpace[] = [
			{ id: '1', name: 'Active', windowId: 1, workspace: undefined, createdAt: 1, lastActiveAt: 1, state: 'active', needsAttention: false },
			{ id: '2', name: 'Bg1', windowId: 2, workspace: undefined, createdAt: 1, lastActiveAt: 1, state: 'inactive', needsAttention: false },
			{ id: '3', name: 'Bg2', windowId: 3, workspace: undefined, createdAt: 1, lastActiveAt: 1, state: 'inactive', needsAttention: false }
		];

		const notifications: string[] = [];
		instantiationService.stub(INativeHostService, { windowId: 1 });
		instantiationService.stub(INotificationService, { info: (msg: string) => { notifications.push(msg); return undefined!; } });
		instantiationService.stub(ISpacesService, {
			getSpaces: async () => ({ spaces, activeSpaceId: '1' }),
			closeSpace: async (id: string) => {
				setTimeout(() => { spaces = spaces.filter(s => s.id !== id); }, 350);
				return { result: SpaceOperationResult.Ok };
			}
		});

		await instantiationService.invokeFunction(accessor => new CloseInactiveSpacesAction().run(accessor));
		assert.ok(notifications.some(n => n.includes('Closed 2 inactive Space(s).')), `Expected settled close notification, got: ${JSON.stringify(notifications)}`);
	});
});
