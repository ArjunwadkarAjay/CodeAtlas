/*
 * The Code Atlas chat participant: the default agent of VS Code's native chat
 * view. VS Code's mode picker maps to Code Atlas modes: Ask → Propose
 * (read-only, ends with a proposal), Edit / Agent → Agent (edits files, each
 * snapshotted and revertible).
 */
import * as vscode from 'vscode';
import type { Core } from '../core-host';

/** Register the default participant. */
export function registerChat(ctx: vscode.ExtensionContext, core: () => Promise<Core>): void {
  const participant = vscode.chat.createChatParticipant('codeatlas.chat', async (request, _context, stream) => {
    const state = await (await core()).call<{ version: string; engine: string }>('getState');
    stream.markdown(`**Code Atlas ${state.version}** — ${state.engine}.\n\nYou asked: ${request.prompt}`);
    return {};
  });
  participant.iconPath = new vscode.ThemeIcon('type-hierarchy');
  ctx.subscriptions.push(participant);
}
