/*
 * Code Atlas extension entry: registers the chat participant at once (so the
 * chat view has its default agent), then starts the engine (core-host.ts) and
 * the views, commands and status items. Engine failures are shown in the
 * "Code Atlas" output channel, never thrown out of activation.
 */
import * as vscode from 'vscode';
import { startCore, type Core } from './core-host';
import { registerChat } from './chat/participant';
import { registerModels } from './chat/models';

/** The running engine, once started. */
let core: Promise<Core> | undefined;

/** Register the chat participant, then start the engine. */
export function activate(ctx: vscode.ExtensionContext): { core: () => Promise<Core> } {
  const log = vscode.window.createOutputChannel('Code Atlas', { log: true });
  ctx.subscriptions.push(log);
  core = startCore(ctx);
  core.then(() => log.info('engine started'), (e: Error) => log.error(`engine did not start: ${e.stack || e.message}`));
  registerModels(ctx);
  registerChat(ctx, () => core!);
  return { core: () => core! };
}

/** Stop agent sessions, terminals and watchers. */
export function deactivate(): void {
  void core?.then((c) => c.service.dispose(), () => undefined);
  core = undefined;
}
