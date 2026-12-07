/*
 * Repository commands that are not tied to one view: Re-index, Sync and the
 * quick setting toggles of the Electron palette (auto sync, docs rules mode).
 * Settings change the `codeatlas.*` configuration, which core-host.ts mirrors
 * into the engine.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from './store';

/** The docs-rules modes and their titles (same as the Electron set.docs.* commands). */
export const DOCS_MODES = ['auto', 'on', 'public', 'off'] as const;

/** Register Re-index, Sync and the setting toggles. */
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
  cmd('codeatlas.set.autosync', () => {
    const on = !vscode.workspace.getConfiguration('codeatlas').get<boolean>('autoSync');
    return set('autoSync', on, `auto sync ${on ? 'on' : 'off'}`);
  });
  for (const m of DOCS_MODES) {
    cmd(`codeatlas.set.docs.${m}`, async () => { await set('docsRules', m, `docs rules: ${m}`); await store.build({ incremental: true }); });
  }
}
