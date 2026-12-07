/*
 * Loads the Code Atlas engine (the copy of dist/node in ./core, made by
 * ide/scripts/prepare.mjs) inside the extension host and gives it a host:
 * settings mirrored from the `codeatlas.*` configuration, the AI token from
 * SecretStorage, VS Code dialogs, and an event bus for the views. In the
 * browser and remote, this runs on the server next to the files.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/** The subset of the core service the extension calls (src/core/service.ts). */
export interface CoreService {
  /** Call one channel's handler. */
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  /** Every channel the core serves. */
  channels(): string[];
  /** Stop agent sessions, terminals and watchers. */
  dispose(): void;
}

/** A running engine: the service, its channel names, and the event bus. */
export interface Core {
  service: CoreService;
  /** Channel names, from src/shared/ipc.ts CHANNELS. */
  CH: Record<string, string>;
  /** Event names, from src/shared/ipc.ts EVENTS. */
  EV: Record<string, string>;
  /** Subscribe to an engine event (index:progress, ai:event, …). */
  on(event: string, fn: (payload: any) => void): vscode.Disposable;
  /** Call a channel by its CHANNELS key, e.g. call('indexRepo', root). */
  call<T = any>(key: string, ...args: unknown[]): Promise<T>;
  /** The engine folder (rules, skills, schema, dist). */
  dir: string;
  version: string;
}

/** Settings keys mirrored from VS Code configuration into the engine's settings (same names as AppSettings). */
export const MIRRORED_SETTINGS = [
  'rulesDir', 'docsRules', 'hideDotfiles', 'hideGitIgnored', 'hideOtherIgnored', 'otherIgnoreFiles', 'indexIgnore',
  'coverageFile', 'sarifFiles', 'workspaceMode', 'autoSync', 'testCommand', 'impactDepth', 'aiEngine', 'aiProvider',
  'aiModel', 'aiBaseUrl', 'docsSync', 'wikiSync', 'wikiBrief', 'standardsAfterAi', 'proposalCheck', 'proposalFlow',
  'docsAddMode', 'aiContextAuto', 'graphDepth', 'graphLinkBudget', 'viewScope', 'flowOnChat',
] as const;

/** Copy the `codeatlas.*` configuration into the engine's settings (only keys the user or default sets). */
function mirrorSettings(settings: { set(p: Record<string, unknown>): unknown }): void {
  const c = vscode.workspace.getConfiguration('codeatlas');
  const patch: Record<string, unknown> = {};
  for (const k of MIRRORED_SETTINGS) { const v = c.get(k); if (v !== undefined && v !== null) patch[k] = v; }
  settings.set(patch);
}

/** Start the engine for this window. */
export async function startCore(ctx: vscode.ExtensionContext): Promise<Core> {
  const dir = path.join(ctx.extensionPath, 'core');
  /** Load a compiled engine module from the copy in core/. */
  const req = (rel: string) => require(path.join(dir, 'dist', 'node', rel)); // eslint-disable-line @typescript-eslint/no-require-imports
  const { createCore } = req('core/service.js');
  const { Settings } = req('main/settings.js');
  const { CHANNELS, EVENTS } = req('shared/ipc.js');
  const version = (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string }).version;
  const data = ctx.globalStorageUri.fsPath;
  fs.mkdirSync(data, { recursive: true });
  const settings = new Settings(data);
  mirrorSettings(settings);
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('codeatlas')) mirrorSettings(settings); }));

  // The AI token lives in SecretStorage; the engine reads it synchronously, so keep a copy in memory.
  let token = (await ctx.secrets.get('codeatlas.aiToken')) || null;
  ctx.subscriptions.push(ctx.secrets.onDidChange(async (e) => { if (e.key === 'codeatlas.aiToken') token = (await ctx.secrets.get('codeatlas.aiToken')) || null; }));
  const secrets = {
    available: () => true,
    has: () => !!token,
    get: () => token,
    set: (_n: string, v: string) => { token = v || null; void (v ? ctx.secrets.store('codeatlas.aiToken', v) : ctx.secrets.delete('codeatlas.aiToken')); },
  };

  const bus = new vscode.EventEmitter<{ channel: string; payload: unknown }>();
  ctx.subscriptions.push(bus);
  const service: CoreService = createCore({
    settings, secrets, userDataDir: data, version, packaged: true,
    startRepo: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null,
    emit: (channel: string, payload: unknown) => bus.fire({ channel, payload }),
    showOpenDialog: async (o: { title?: string; properties?: string[]; filters?: { name: string; extensions: string[] }[] }) => {
      const uris = await vscode.window.showOpenDialog({
        title: o.title, canSelectFiles: !(o.properties || []).includes('openDirectory'), canSelectFolders: (o.properties || []).includes('openDirectory'),
        canSelectMany: (o.properties || []).includes('multiSelections'), filters: o.filters ? Object.fromEntries(o.filters.map((f) => [f.name, f.extensions])) : undefined,
      });
      return { canceled: !uris || !uris.length, filePaths: (uris || []).map((u) => u.fsPath) };
    },
    showSaveDialog: async (o: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => {
      const base = vscode.workspace.workspaceFolders?.[0]?.uri;
      const u = await vscode.window.showSaveDialog({ title: o.title, defaultUri: o.defaultPath && base ? vscode.Uri.joinPath(base, o.defaultPath) : undefined, filters: o.filters ? Object.fromEntries(o.filters.map((f) => [f.name, f.extensions])) : undefined });
      return { canceled: !u, filePath: u?.fsPath };
    },
    openPath: async (abs: string) => { await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(abs)); return ''; },
  });
  ctx.subscriptions.push({ dispose: () => service.dispose() });
  return {
    service, CH: CHANNELS, EV: EVENTS, dir, version,
    on: (event, fn) => bus.event((e) => { if (e.channel === event) fn(e.payload); }),
    call: (key, ...args) => {
      const ch = CHANNELS[key];
      if (!ch) return Promise.reject(new Error(`Unknown channel key: ${key}`));
      return service.invoke(ch, ...args) as Promise<any>;
    },
  };
}
