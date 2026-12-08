/*
 * The Flow view: where each chat (code session) is in the AI loop, from the core's explicit session state
 * (src/shared/session.ts, ai:sessions / ai:session) as chatbridge's flowModel shapes it. A webview view (a row of
 * stages with live state has no native equivalent) with a session selector; its badge counts the chats waiting for
 * you. It follows the active chat, and with "Show the Flow view when a chat starts" (codeatlas.flowOnChat) it opens
 * when a chat starts. The page only posts choices; the commands it may run are a fixed list.
 */
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';

/** The bridge functions the view uses (compiled engine module shared/chatbridge.js). */
interface Bridge { flowModel(s: unknown): Record<string, unknown> & { chat: string }; waitingCount(all: unknown[]): number }
/** A session record (the fields used here). */
interface Session { chat: string; root: string; updated: number; proposal: { title: string } | null; touched: string[]; waiting: boolean; busy: boolean }

/** The commands the page may ask for, mapped to extension commands (the argument is a file or a chat id). */
const ACTIONS: Record<string, string> = {
  'review-proposal': 'codeatlas.chat.reviewProposal', 'proposal-intent': 'codeatlas.chat.proposalIntent',
  'show-changes': 'codeatlas.chat.showChanges', revert: 'codeatlas.chat.revert', 'open-chat': 'workbench.action.chat.open',
};

/** Register the Flow view and its command (Code Atlas: Show Flow). */
export function registerFlow(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const sessions = new Map<string, Session>();
  let view: vscode.WebviewView | undefined;
  /** The shared bridge (flowModel, waitingCount). */
  const bridge = () => store.core.lib<Bridge>('shared/chatbridge.js');

  /** A chat's title: its proposal, else its first changed file, else the chat id. */
  const title = (s: Session) => (s.proposal ? s.proposal.title : s.touched.length ? s.touched[0] : `Chat ${s.chat.slice(-6)}`);
  /** Post every session of this repository (most recent first) and set the waiting badge. */
  const post = () => {
    const all = [...sessions.values()].filter((s) => !store.root || s.root === store.root).sort((a, b) => b.updated - a.updated);
    const b = bridge();
    const n = b.waitingCount(all);
    if (view) {
      view.badge = n ? { value: n, tooltip: vscode.l10n.t('{0} chat(s) waiting for you', n) } : undefined;
      void view.webview.postMessage({ type: 'state', sessions: all.map((s) => ({ ...b.flowModel(s), title: title(s) })) });
    }
  };

  const provider: vscode.WebviewViewProvider = {
    /** Set up the page and answer its messages (ready, run an allowed command, open a file). */
    resolveWebviewView(v) {
      view = v;
      const ext = ctx.extensionUri;
      v.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(ext, 'out'), vscode.Uri.joinPath(ext, 'media')] };
      v.webview.html = html(v.webview, ext);
      v.webview.onDidReceiveMessage((m: { type: string; command?: string; arg?: string }) => {
        if (m.type === 'ready') return post();
        if (m.type !== 'run' || !m.command) return;
        if (m.command === 'open-file' && m.arg && store.root) return vscode.window.showTextDocument(store.uri(m.arg));
        const cmd = ACTIONS[m.command];
        if (cmd) return vscode.commands.executeCommand(cmd, ...(m.arg ? [m.arg] : []));
      });
      v.onDidChangeVisibility(() => { if (v.visible) post(); });
      v.onDidDispose(() => { view = undefined; });
    },
  };
  ctx.subscriptions.push(vscode.window.registerWebviewViewProvider('codeatlas.flow', provider, { webviewOptions: { retainContextWhenHidden: true } }));

  // Load the sessions the engine already has, then follow its updates.
  void store.core.call<Session[]>('aiSessions', store.root || undefined).then((list) => { for (const s of list || []) sessions.set(s.chat, s); post(); }, () => undefined);
  ctx.subscriptions.push(store.core.on(store.core.EV.aiSession, (s: Session) => {
    const isNew = !sessions.has(s.chat);
    sessions.set(s.chat, s);
    post();
    if (view) void view.webview.postMessage({ type: 'select', chat: s.chat });
    if (isNew && vscode.workspace.getConfiguration('codeatlas').get<boolean>('flowOnChat')) void vscode.commands.executeCommand('codeatlas.flow.focus', { preserveFocus: true });
  }));
  ctx.subscriptions.push(
    vscode.commands.registerCommand('codeatlas.center.flow', () => vscode.commands.executeCommand('codeatlas.flow.focus')),
  );
}

/** The page: theme colours, Codicons, a strict CSP with a nonce, and the compiled page script. */
function html(w: vscode.Webview, ext: vscode.Uri): string {
  const nonce = crypto.randomBytes(16).toString('base64');
  const script = w.asWebviewUri(vscode.Uri.joinPath(ext, 'out', 'views', 'flow-page.js'));
  const icons = w.asWebviewUri(vscode.Uri.joinPath(ext, 'media', 'codicon.css'));
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src ${w.cspSource}; style-src ${w.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${icons}">
<style nonce="${nonce}">
body{padding:8px 12px;color:var(--vscode-foreground);font:var(--vscode-font-weight) var(--vscode-font-size)/1.4 var(--vscode-font-family)}
select{width:100%;margin-bottom:10px;padding:3px 4px;color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border,transparent);border-radius:2px}
select:focus,button:focus-visible,a:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
.head{display:flex;gap:8px;align-items:center;margin-bottom:8px}
.badge{padding:0 6px;border-radius:9px;font-size:11px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.kind,.busy{color:var(--vscode-descriptionForeground)}
.stages{list-style:none;margin:0 0 8px;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:2px 8px}
.stages li{display:flex;gap:4px;align-items:center;padding:2px 0;color:var(--vscode-descriptionForeground)}
.stages li.done{color:var(--vscode-foreground)}.stages li.done .codicon{color:var(--vscode-testing-iconPassed)}
.stages li.current{color:var(--vscode-foreground);font-weight:600}.stages li.current .codicon{color:var(--vscode-focusBorder)}
.note{margin:4px 0 10px}.note.waiting{color:var(--vscode-editorWarning-foreground)}
.error{color:var(--vscode-errorForeground)}
h3{font-size:11px;text-transform:uppercase;letter-spacing:.04em;margin:12px 0 4px;color:var(--vscode-descriptionForeground)}
ul{list-style:none;margin:0 0 6px;padding:0}li{display:flex;gap:6px;align-items:center;padding:1px 0}
a{color:var(--vscode-textLink-foreground);text-decoration:none}a:hover{text-decoration:underline}
button{margin:4px 6px 0 0;padding:3px 10px;border:1px solid var(--vscode-button-border,transparent);border-radius:2px;color:var(--vscode-button-foreground);background:var(--vscode-button-background);cursor:pointer}
button:hover{background:var(--vscode-button-hoverBackground)}
button.secondary{color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
button.secondary:hover{background:var(--vscode-button-secondaryHoverBackground)}
.empty{color:var(--vscode-descriptionForeground)}
@keyframes spin{to{transform:rotate(360deg)}}.codicon-modifier-spin{animation:spin 1.5s steps(30) infinite}
</style></head><body><div id="root" role="region" aria-label="Flow"></div>
<script nonce="${nonce}" src="${script}"></script></body></html>`;
}
