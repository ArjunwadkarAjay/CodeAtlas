/*
 * Code Atlas extension entry: registers the chat participant at once (so the
 * chat view has its default agent), then starts the engine (core-host.ts) and
 * the index store, the native views (Findings, Rules, Tests, Design, Proposals, Inspector, Docs, Code Search, Flow, Remote Sessions), commands and the
 * status bar. Engine failures are shown in the
 * "Code Atlas" output channel, never thrown out of activation.
 */
import * as vscode from 'vscode';
import { startCore, type Core } from './core-host';
import { registerChat } from './chat/participant';
import { registerModels } from './chat/models';
import { registerMcp } from './chat/mcp';
import { AtlasStore } from './store';
import { registerStatus } from './status';
import { registerCommands, maybeOfferSetup } from './commands';
import { registerFindings } from './views/findings';
import { registerRules } from './views/rules';
import { registerTests } from './views/tests';
import { registerDesign } from './views/design';
import { registerProposals } from './views/proposals';
import { registerGraph } from './views/graph';
import { registerInspector } from './views/inspector';
import { registerDocs } from './views/docs';
import { registerSearch } from './views/search';
import { registerFlow } from './views/flow';
import { registerSessions } from './views/sessions';
import { registerActions } from './chat/actions';
import { registerWorkspaces } from './views/workspaces';
import { registerQueue } from './chat/queue';

/** The running engine, once started. */
let core: Promise<Core> | undefined;

/** Register the chat participant (bridged to the engine's AI sessions), the models (the engine's, for the picker) and the Code Atlas MCP server definition, then start the engine and, once it runs, the store, views, commands and status bar. */
export function activate(ctx: vscode.ExtensionContext): { core: () => Promise<Core> } {
  const log = vscode.window.createOutputChannel('Code Atlas', { log: true });
  ctx.subscriptions.push(log);
  core = startCore(ctx);
  registerModels(ctx, () => core!);
  registerMcp(ctx);
  registerChat(ctx, () => core!);
  core.then((c) => { log.info('engine started'); startViews(ctx, c); }, (e: Error) => log.error(`engine did not start: ${e.stack || e.message}`));
  return { core: () => core! };
}

/** Start the index store, the views (Findings with the AI actions that use its checked findings and the fix-one-by-one queue, Rules, Tests with the test controller, Design, the graph editor, then Proposals (which paint their overlay on it), Inspector, Docs, Workspaces, Code Search, the Flow of each chat, Sessions), the status bar, the MCP server definition and the walkthrough commands. */
function startViews(ctx: vscode.ExtensionContext, c: Core): void {
  const store = new AtlasStore(c);
  ctx.subscriptions.push(store);
  registerStatus(ctx, store);
  registerCommands(ctx, store);
  maybeOfferSetup(ctx, store);
  const findings = registerFindings(ctx, store);
  registerActions(ctx, store, findings);
  registerQueue(ctx, store, findings);
  registerRules(ctx, store);
  const tests = registerTests(ctx, store);
  registerDesign(ctx, store);
  const graph = registerGraph(ctx, store);
  registerProposals(ctx, store, graph);
  registerInspector(ctx, store, tests, graph);
  registerDocs(ctx, store);
  registerWorkspaces(ctx, store);
  registerSearch(ctx, store, graph);
  registerFlow(ctx, store);
  registerSessions(ctx, store);
  if (!store.root) return;
  if (vscode.workspace.isTrusted) void store.build();
  else ctx.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => void store.build()));
}

/** Stop agent sessions, terminals and watchers. */
export function deactivate(): void {
  void core?.then((c) => c.service.dispose(), () => undefined);
  core = undefined;
}
