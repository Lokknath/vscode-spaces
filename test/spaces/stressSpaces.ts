/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Multi-Space Stress Test for VS Code Spaces.
//
// Prerequisites:
// - Launch an isolated instance with probe + inspect port, e.g.:
//   ./test/spaces/launch-validation.sh /tmp/vscode-spaces-stress
// - Then run:
//   node test/spaces/stressSpaces.ts /tmp/vscode-spaces-stress/probe 9334 /tmp/vscode-spaces-stress/projects/project-a /tmp/vscode-spaces-stress/projects/project-b [--ssh host /path]
//
// Or run standalone self-hosted mode (creates a temporary workspace tree under /tmp/vss-stress):
//   node test/spaces/stressSpaces.ts --self-hosted [--ssh host /path]

import { execFileSync, spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

interface IProbeState {
	readonly workspaceName: string;
	readonly pid: number;
	readonly activationCount: number;
	readonly ticks: number;
	readonly now: number;
	readonly controlPort?: number;
	readonly terminals: Array<{ name: string; processId?: number }>;
	readonly dirtyDocuments: Array<{ uri: string; preview: string }>;
}

interface IMainWindow {
	readonly title: string;
	readonly visible: boolean;
	readonly fullScreen: boolean;
	readonly simpleFullScreen: boolean;
	readonly bounds: { x: number; y: number; width: number; height: number };
	readonly titleBarLabel: string;
	readonly workbench: boolean;
}

const results: Array<{ check: string; ok: boolean; detail: string }> = [];

function check(name: string, ok: boolean, detail: unknown): void {
	const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
	results.push({ check: name, ok, detail: text });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${text}`);
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}

function readState(probeDir: string, workspaceName: string): IProbeState | undefined {
	try {
		return JSON.parse(fs.readFileSync(path.join(probeDir, `${workspaceName}.json`), 'utf8'));
	} catch {
		return undefined;
	}
}

async function waitFor<T>(what: string, fn: () => T | undefined | Promise<T | undefined>, timeoutMs = 60000): Promise<T> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const value = await fn();
		if (value) {
			return value;
		}
		await sleep(400);
	}
	throw new Error(`Timed out waiting for ${what}`);
}

async function control(state: IProbeState, route: string, body: unknown): Promise<unknown> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15000);
	try {
		const response = await fetch(`http://127.0.0.1:${state.controlPort}${route}`, {
			method: 'POST',
			body: JSON.stringify(body),
			signal: controller.signal
		});
		return await response.json();
	} finally {
		clearTimeout(timer);
	}
}

function isAlive(pid: number | undefined): boolean {
	if (!pid) {
		return false;
	}
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function evaluateInMain(mainInspectPort: number, body: string): Promise<string> {
	const targets: Array<{ webSocketDebuggerUrl: string }> = await (await fetch(`http://127.0.0.1:${mainInspectPort}/json/list`)).json();
	const target = targets[0];
	const expression = `(async () => {
		const electron = process.getBuiltinModule('module').createRequire(process.cwd() + '/')('electron');
		${body}
	})()`;

	return new Promise<string>((resolve, reject) => {
		const socket = new WebSocket(target.webSocketDebuggerUrl);
		socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
		socket.onmessage = event => {
			const message = JSON.parse(String(event.data));
			if (message.id === 1) {
				socket.close();
				resolve(message.result?.result?.value);
			}
		};
		socket.onerror = () => reject(new Error('Main process inspector connection failed'));
	});
}

async function getWindows(mainInspectPort: number): Promise<IMainWindow[]> {
	return JSON.parse(await evaluateInMain(mainInspectPort, `return JSON.stringify(await Promise.all(electron.BrowserWindow.getAllWindows().map(async win => ({
		title: win.getTitle(),
		visible: win.isVisible(),
		fullScreen: win.isFullScreen(),
		simpleFullScreen: typeof win.isSimpleFullScreen === 'function' ? win.isSimpleFullScreen() : false,
		bounds: win.getBounds(),
		titleBarLabel: await win.webContents.executeJavaScript("document.querySelector('.spaces-titlebar-widget')?.getAttribute('aria-label') ?? ''"),
		workbench: /workbench(-dev)?\\.html/.test(win.webContents.getURL())
	}))));`));
}

async function evalInVisibleWindow(mainInspectPort: number, expression: string): Promise<string> {
	return evaluateInMain(mainInspectPort, `
		const win = electron.BrowserWindow.getAllWindows().find(win => win.isVisible() && /workbench(-dev)?\\.html/.test(win.webContents.getURL()));
		return win ? String(await win.webContents.executeJavaScript(${JSON.stringify(expression)})) : '';`);
}

function initRepo(dir: string, label: string): void {
	fs.mkdirSync(dir, { recursive: true });
	if (!fs.existsSync(path.join(dir, '.git'))) {
		execFileSync('git', ['init', '-q'], { cwd: dir });
		fs.writeFileSync(path.join(dir, 'README.md'), `# ${label}\n`);
		execFileSync('git', ['add', '.'], { cwd: dir });
		execFileSync('git', ['-c', 'user.name=spaces', '-c', 'user.email=spaces@example.com', 'commit', '-qm', 'init'], { cwd: dir });
	}
}

function sampleProcessCpu(pids: number[]): Array<{ pid: number; cpu: number; rssKb: number }> {
	if (pids.length === 0) {
		return [];
	}
	try {
		const out = execFileSync('ps', ['-o', 'pid=,%cpu=,rss=', '-p', pids.join(',')], { encoding: 'utf8' });
		return out.trim().split('\n').filter(Boolean).map(line => {
			const [pidStr, cpuStr, rssStr] = line.trim().split(/\s+/);
			return { pid: Number(pidStr), cpu: Number(cpuStr), rssKb: Number(rssStr) };
		});
	} catch {
		return [];
	}
}

async function runStress(probeDir: string, mainInspectPort: number, projectsDir: string, folderA: string, _folderB: string): Promise<void> {
	const nameA = path.basename(folderA);
	const repoNames = ['stress-c', 'stress-d', 'stress-e', 'stress-f'];
	const extraFolders = repoNames.map(n => path.join(projectsDir, n));
	for (let i = 0; i < extraFolders.length; i++) {
		initRepo(extraFolders[i], repoNames[i]);
	}

	const a0 = await waitFor(`probe state of ${nameA}`, () => {
		const s = readState(probeDir, nameA);
		return s?.controlPort ? s : undefined;
	}, 90000);

	// 1. Open Spaces sequentially up to 6 concurrent Spaces (including empty Space)
	const states: IProbeState[] = [a0];
	for (let i = 0; i < extraFolders.length; i++) {
		const folder = extraFolders[i];
		const base = path.basename(folder);
		await control(states[states.length - 1], '/command', { id: 'workbench.action.spaces.openFolderAsNewSpace', args: [{ $file: folder }] });
		const st = await waitFor(`probe state of ${base}`, () => {
			const s = readState(probeDir, base);
			return s?.controlPort ? s : undefined;
		});
		states.push(st);
	}
	await control(states[states.length - 1], '/command', { id: 'workbench.action.spaces.newEmptySpace', args: [] });
	await sleep(2500);

	const allWindows = (await getWindows(mainInspectPort)).filter(w => w.workbench);
	const visibleWindows = allWindows.filter(w => w.visible);
	const uniquePids = new Set(states.map(s => s.pid));
	check('6+ Spaces open with isolated extension hosts & single visible frame', allWindows.length >= 6 && visibleWindows.length === 1 && uniquePids.size === states.length, { totalWindows: allWindows.length, visible: visibleWindows.length, uniquePids: uniquePids.size });

	// 2. Start continuous terminal task in Space A and verify visible terminal DOM renders cleanly
	const stressLog = path.join(probeDir, 'stress-term-a.log');
	fs.rmSync(stressLog, { force: true });
	console.log('… switching back to Space A and opening terminal');
	await control(states[states.length - 1], '/command', { id: 'workbench.action.spaces.switchSpace', args: [nameA] });
	await sleep(1000);
	const termA = await control(a0, '/terminal', { name: 'stress-a', text: `while true; do date +%s >> '${stressLog}'; sleep 1; done` }) as { processId: number };
	await sleep(1500);
	const termBox = JSON.parse(await evalInVisibleWindow(mainInspectPort, `(() => {
		const el = document.querySelector('.terminal-wrapper .xterm');
		if (!el) return JSON.stringify({ exists: false, width: 0, height: 0 });
		const rect = el.getBoundingClientRect();
		return JSON.stringify({ exists: true, width: Math.round(rect.width), height: Math.round(rect.height) });
	})()`) || '{"exists":false,"width":0,"height":0}') as { exists: boolean; width: number; height: number };
	check('Terminal xterm DOM renders with non-zero dimensions', termBox.exists && termBox.width > 50 && termBox.height > 20, termBox);

	// 3. Rapid 30-switch storm across all Spaces
	console.log('… running 30-switch storm');
	const backgroundStart = Math.floor(Date.now() / 1000);
	const switchTargets = [nameA, ...repoNames];
	for (let step = 0; step < 30; step++) {
		const target = switchTargets[step % switchTargets.length];
		await control(a0, '/command', { id: 'workbench.action.spaces.switchSpace', args: [target] });
		await sleep(120);
	}
	await sleep(1500);
	const finalTarget = switchTargets[29 % switchTargets.length];
	const winsAfterStorm = (await getWindows(mainInspectPort)).filter(w => w.workbench);
	const visAfterStorm = winsAfterStorm.filter(w => w.visible);
	check('30-switch storm ends with exact active Space & single visible window', visAfterStorm.length === 1 && visAfterStorm[0].titleBarLabel.includes(finalTarget), { visible: visAfterStorm.map(w => w.titleBarLabel) });

	// 4. Verify background terminal kept writing continuously during 30-switch storm
	await sleep(3000);
	const stamps = fs.existsSync(stressLog) ? fs.readFileSync(stressLog, 'utf8').trim().split('\n').map(Number).filter(s => s >= backgroundStart) : [];
	let maxGap = 0;
	for (let i = 1; i < stamps.length; i++) {
		maxGap = Math.max(maxGap, stamps[i] - stamps[i - 1]);
	}
	check('Background terminal uninterrupted across rapid switch storm', stamps.length >= 4 && maxGap <= 3 && isAlive(termA.processId), { lines: stamps.length, maxGap, termAlive: isAlive(termA.processId) });

	// 5. Fullscreen toggle & switch preservation test
	await control(a0, '/command', { id: 'workbench.action.spaces.switchSpace', args: [nameA] });
	await sleep(600);
	await control(a0, '/command', { id: 'workbench.action.toggleFullScreen', args: [] });
	await sleep(1500);
	const visFs = (await getWindows(mainInspectPort)).filter(w => w.workbench && w.visible);
	const enteredFs = visFs.length === 1 && (visFs[0].fullScreen || visFs[0].simpleFullScreen);
	await control(a0, '/command', { id: 'workbench.action.spaces.switchSpace', args: [repoNames[0]] });
	await sleep(1500);
	await control(a0, '/command', { id: 'workbench.action.spaces.switchSpace', args: [nameA] });
	await sleep(1500);
	const visBackFs = (await getWindows(mainInspectPort)).filter(w => w.workbench && w.visible);
	const restoredFs = visBackFs.length === 1 && visBackFs[0].titleBarLabel.includes(nameA) && (visBackFs[0].fullScreen || visBackFs[0].simpleFullScreen);
	if (enteredFs) {
		await control(a0, '/command', { id: 'workbench.action.toggleFullScreen', args: [] });
		await sleep(1200);
	}
	check('Full-screen enters cleanly and restores across Space switches', enteredFs && restoredFs, { enteredFs, restoredFs });

	// 6. Idle background CPU check
	await sleep(4000);
	const bgPids = states.filter(s => s.workspaceName !== nameA).map(s => s.pid);
	const cpuSamples = sampleProcessCpu(bgPids);
	const highCpu = cpuSamples.filter(s => s.cpu > 25);
	check('Background extension hosts remain low CPU after switches', cpuSamples.length > 0 && highCpu.length === 0, cpuSamples);

	// 7. CloseInactiveSpaces bulk cleanup
	await control(a0, '/command', { id: 'workbench.action.spaces.closeInactiveSpaces', args: [] });
	const remainingOnlyA = await waitFor('remaining Space to be only active Space', async () => {
		const wins = (await getWindows(mainInspectPort)).filter(w => w.workbench);
		return wins.length === 1 ? wins : undefined;
	}, 20000).catch(() => undefined);
	check('CloseInactiveSpaces reclaims all background Spaces cleanly', !!remainingOnlyA && remainingOnlyA.length === 1 && remainingOnlyA[0].visible, { remaining: remainingOnlyA?.length });
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	let child: ChildProcess | undefined;
	let runDir: string;
	let probeDir: string;
	let mainInspectPort: number;
	let folderA: string;
	let folderB: string;

	if (args[0] === '--self-hosted') {
		runDir = '/tmp/vss-stress';
		probeDir = path.join(runDir, 'probe');
		mainInspectPort = 9335;
		folderA = path.join(runDir, 'projects', 'project-a');
		folderB = path.join(runDir, 'projects', 'project-b');
		fs.rmSync(runDir, { recursive: true, force: true });
		child = spawn('bash', ['test/spaces/launch-validation.sh', runDir], {
			cwd: path.resolve(import.meta.dirname, '..', '..'),
			env: { ...process.env, MAIN_INSPECT_PORT: String(mainInspectPort), VSCODE_SKIP_PRELAUNCH: '1' },
			stdio: 'ignore'
		});
		await sleep(4000);
	} else {
		const [probeArg, portArg, fA, fB] = args;
		if (!probeArg || !portArg || !fA || !fB) {
			console.error('Usage: node test/spaces/stressSpaces.ts <probeDir> <mainInspectPort> <folderA> <folderB> | --self-hosted');
			process.exit(2);
		}
		probeDir = probeArg;
		mainInspectPort = Number(portArg);
		folderA = fA;
		folderB = fB;
		runDir = path.dirname(path.dirname(fA));
	}

	try {
		await runStress(probeDir, mainInspectPort, path.dirname(folderA), folderA, folderB);
	} finally {
		if (child && child.pid) {
			try {
				process.kill(child.pid, 'SIGTERM');
			} catch { /* ignore */ }
			try {
				execFileSync('pkill', ['-f', runDir]);
			} catch { /* ignore */ }
		}
	}

	const failed = results.filter(r => !r.ok);
	console.log(`\n${results.length - failed.length}/${results.length} stress checks passed`);
	process.exit(failed.length ? 1 : 0);
}

main().catch(error => {
	console.error(error);
	process.exit(1);
});
