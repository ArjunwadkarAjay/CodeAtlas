/*
 * Send a request to the Code Atlas chat from a view or a chat button: the chat shows a short label as the user's
 * request (e.g. "Implement with AI"), and the participant runs the full instruction kept here for that label (a
 * proposal to implement, findings to fix, files to test) in the given mode. Labels are taken once, so typing the same
 * words later is an ordinary request.
 */
import * as vscode from 'vscode';

/** The instruction and session mode waiting for a label. */
export interface Pending { text: string; mode: 'plan' | 'auto' }

/** Instructions waiting to be sent, by the label the chat shows. */
const pending = new Map<string, Pending>();

/** Open the chat and send a label whose full instruction the participant runs (in the current chat when one is open). */
export async function sendToChat(label: string, text: string, mode: 'plan' | 'auto'): Promise<void> {
  pending.set(label.trim(), { text, mode });
  await vscode.commands.executeCommand('workbench.action.chat.open', { query: `@codeatlas ${label}`, isPartialQuery: false });
}

/** The instruction waiting for a request's prompt, taken once (undefined for an ordinary request). */
export function takePending(prompt: string): Pending | undefined {
  const key = prompt.trim();
  const p = pending.get(key);
  if (p) pending.delete(key);
  return p;
}
