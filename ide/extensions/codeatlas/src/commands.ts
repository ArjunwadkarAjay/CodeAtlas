/*
 * Repository commands that are not tied to one view: Re-index, Sync and the
 * quick setting toggles of the Electron palette (auto sync, docs rules mode), a sync after each save,
 * and the setup walkthrough (opened once per workspace, like the app's setup flow).
 * Settings change the `codeatlas.*` configuration, which core-host.ts mirrors
 * into the engine.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import type { AtlasStore } from './store';

/** The docs-rules modes and their titles (same as the Electron set.docs.* commands). */
export const DOCS_MODES = ['auto', 'on', 'public', 'off'] as const;

/** The setup walkthrough's id, as VS Code's Welcome page knows it (publisher.name#id). */
export const WALKTHROUGH = 'codeatlas.codeatlas#codeatlas.setup';

/** Open the setup walkthrough once per workspace, after its first index (off with VS Code's "open walkthroughs on install" setting). */
export function maybeOfferSetup(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const sub = store.onDidChange(() => {
    if (store.status !== 'ready' || !store.index) return;
    sub.dispose();
    if (ctx.workspaceState.get<boolean>('codeatlas.setupSeen')) return;
    if (vscode.workspace.getConfiguration('workbench.welcomePage').get<boolean>('walkthroughs.openOnInstall') === false) return;
    void ctx.workspaceState.update('codeatlas.setupSeen', true);
    void vscode.commands.executeCommand('workbench.action.openWalkthrough', WALKTHROUGH, false);
  });
  ctx.subscriptions.push(sub);
}

/** Register Re-index, Sync (also after a file of the repository is saved), the setting toggles and Set Up Repository. */
export function registerCommands(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  /** Register one command. */
  const cmd = (id: string, fn: () => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn));
  /** Update a Code Atlas setting for the user and say what changed. */
  const set = async (key: string, value: unknown, said: string) => {
    await vscode.workspace.getConfiguration('codeatlas').update(key, value, vscode.ConfigurationTarget.Global);
    vscode.window.setStatusBarMessage(`Code Atlas: ${said}`, 3000);
  };
  cmd('codeatlas.reindex', () => store.build({ incremental: true }));
  cmd('codeatlas.sync', () => store.build({ sync: true }));
  // A saved file of the repository: sync the index (incremental; one sync for a burst of saves).
  let syncTimer: NodeJS.Timeout | undefined;
  ctx.subscriptions.push(vscode.workspace.onDidSaveTextDocument((d) => {
    if (!store.root || d.uri.scheme !== 'file' || !d.uri.fsPath.startsWith(store.root + path.sep) || /[\\/]\.git[\\/]/.test(d.uri.fsPath)) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { if (store.status !== 'indexing') void store.build({ sync: true }); }, 1500);
  }), { dispose: () => { if (syncTimer) clearTimeout(syncTimer); } });
  cmd('codeatlas.setup.open', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', WALKTHROUGH, false));
  cmd('codeatlas.set.autosync', () => {
    const on = !vscode.workspace.getConfiguration('codeatlas').get<boolean>('autoSync');
    return set('autoSync', on, `auto sync ${on ? 'on' : 'off'}`);
  });
  for (const m of DOCS_MODES) {
    cmd(`codeatlas.set.docs.${m}`, async () => { await set('docsRules', m, `docs rules: ${m}`); await store.build({ incremental: true }); });
  }
}
