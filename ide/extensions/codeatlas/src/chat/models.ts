/*
 * The Code Atlas model in VS Code's model picker. The native chat needs a
 * selected language model before it calls a participant; the Code Atlas
 * participant answers with its own engine (pi or a local CLI over ACP, from
 * the codeatlas.aiEngine setting), so this provider stands for that engine.
 * Direct calls from other extensions get a short pointer to @codeatlas.
 */
import * as vscode from 'vscode';

/** The vendor id of the Code Atlas models (package.json languageModelChatProviders). */
export const VENDOR = 'codeatlas';

/** The single model: the configured Code Atlas engine. */
const MODEL: vscode.LanguageModelChatInformation = {
  id: 'codeatlas-engine',
  name: 'Code Atlas',
  family: 'codeatlas',
  version: '1',
  detail: 'The Code Atlas agent (settings: Code Atlas › AI Engine)',
  maxInputTokens: 200000,
  maxOutputTokens: 32000,
  capabilities: { toolCalling: true },
  // chatProvider proposal: the default and user-selectable model of the chat view
  isDefault: true,
  isUserSelectable: true,
};

/** Register the provider. */
export function registerModels(ctx: vscode.ExtensionContext): void {
  ctx.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(VENDOR, {
    provideLanguageModelChatInformation: () => [MODEL],
    provideLanguageModelChatResponse: async (_model, _messages, _options, progress) => {
      progress.report(new vscode.LanguageModelTextPart('Code Atlas answers in the chat view through @codeatlas.'));
    },
    provideTokenCount: async (_model, text) => Math.ceil((typeof text === 'string' ? text : JSON.stringify(text.content)).length / 4),
  }));
}
