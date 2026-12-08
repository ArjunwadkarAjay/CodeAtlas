/*
 * The Code Atlas models in VS Code's model picker. The native chat needs a selected language model before it calls a
 * participant; the Code Atlas participant answers with its own engine (pi or a local CLI over ACP, from the
 * codeatlas.aiEngine setting), so these entries stand for that engine: "Code Atlas" (the engine's configured model)
 * and each model the engine reported before (ai:knownModels, refreshed by ai:models). Picking one makes the
 * participant start or switch the chat's agent on it. Direct calls from other extensions get a short pointer to
 * @codeatlas.
 */
import * as vscode from 'vscode';
import type { Core } from '../core-host';

/** The vendor id of the Code Atlas models (package.json languageModelChatProviders). */
export const VENDOR = 'codeatlas';
/** The id of the entry that means "the engine's configured model". */
export const DEFAULT_MODEL = 'codeatlas-engine';

/** One picker entry. */
const entry = (id: string, name: string, detail: string, isDefault: boolean): vscode.LanguageModelChatInformation => ({
  id, name, family: 'codeatlas', version: '1', detail, maxInputTokens: 200000, maxOutputTokens: 32000,
  capabilities: { toolCalling: true },
  // chatProvider proposal: the default and user-selectable model of the chat view
  ...({ isDefault, isUserSelectable: true } as object),
});

/** Register the provider: the engine entry at once (the chat view needs a model when it opens), then the engine's known models once the engine reports them; refreshed when the engine or its model changes. */
export function registerModels(ctx: vscode.ExtensionContext, core: () => Promise<Core>): void {
  const changed = new vscode.EventEmitter<void>();
  let known: { id: string; label?: string }[] = [];
  /** The configured engine. */
  const engine = () => vscode.workspace.getConfiguration('codeatlas').get<string>('aiEngine') || 'pi';
  /** Load the engine's known models, then tell the picker. */
  const refresh = () => void core().then((c) => c.call<{ id: string; label?: string }[]>('aiKnownModels', engine())).then((list) => { known = list || []; changed.fire(); }, () => undefined);
  ctx.subscriptions.push(changed, vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('codeatlas.aiEngine') || e.affectsConfiguration('codeatlas.aiModel')) refresh(); }));
  refresh();
  ctx.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(VENDOR, {
    onDidChangeLanguageModelChatInformation: changed.event,
    provideLanguageModelChatInformation: () => [entry(DEFAULT_MODEL, 'Code Atlas', 'The Code Atlas agent (settings: Code Atlas › AI Engine)', true),
      ...known.slice(0, 40).map((m) => entry(m.id, m.label || m.id, `Code Atlas · ${engine()}`, false))],
    provideLanguageModelChatResponse: async (_model, _messages, _options, progress) => {
      progress.report(new vscode.LanguageModelTextPart('Code Atlas answers in the chat view through @codeatlas.'));
    },
    provideTokenCount: async (_model, text) => Math.ceil((typeof text === 'string' ? text : JSON.stringify(text.content)).length / 4),
  }));
}
