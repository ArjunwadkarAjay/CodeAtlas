/*
 * Code Search (ast-grep), natively where VS Code has the part: the form is a
 * webview view (a multi-field query with a snippet lab has no native
 * equivalent); matches go to a native tree that opens each at its code; a
 * rewrite becomes a WorkspaceEdit shown in VS Code's refactor preview (only
 * files unchanged since the search, nothing written until it is applied); the
 * syntax tree opens as a read-only document. "Say what to find" and Explain
 * run on the AI engine; Save as project rule writes codeatlas/rules/<id>.yml
 * after a confirm.
 */
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';

/** The query the form sends (src/shared/ipc.ts PatternQueryIpc). */
interface Query { pattern?: string; rule?: string; lang?: string; rewrite?: string; paths?: string[] }
/** One match (PatternMatchIpc). */
interface Match { file: string; line: number; endLine: number; column: number; text: string; vars: Record<string, string>; replacement?: string }
/** A rewritten file with its text before and after (src/main/patterns.ts FileRewrite). */
interface Rewrite { file: string; before: string; after: string; diff: string; edits: number }
/** A search result (src/main/patterns.ts PatternResult). */
interface Result { matches: Match[]; files: number; scanned: number; truncated: boolean; errors: string[]; rewrites?: Rewrite[] }
/** The engine's ast-grep module. */
interface PatternsModule { searchProject(root: string, q: Query & { limit?: number }, opts?: { apply?: boolean }): Promise<Result> }
/** The shared narrowing of a whole-file edit to its changed lines. */
interface ApplyModule { narrowEdit(before: string, after: string): { start: { line: number; ch: number }; end: { line: number; ch: number }; text: string } }
/** A query written from a description (QueryResultIpc). */
interface Asked { kind: 'pattern' | 'rule'; lang?: string; pattern?: string; rule?: string; rewrite?: string; explanation: string; matches: number; files: number }

/** A results tree node: the summary, an error, a file, or a match. */
type Node = { kind: 'summary'; text: string } | { kind: 'error'; text: string } | { kind: 'file'; file: string; matches: Match[] } | { kind: 'match'; m: Match };

/** Best guess of a snippet's language when none is chosen (as the app's rule lab). */
export function guessLang(snippet: string): string {
  if (/^\s*(def |class \w+.*:\s*$|import \w+$|from \w+ import)/m.test(snippet)) return 'python';
  if (/^\s*(func |package \w+)/m.test(snippet)) return 'go';
  if (/^\s*(fn |let mut |impl |use \w+::)/m.test(snippet)) return 'rust';
  if (/^\s*(public |private )?(class|interface) \w+.*\{/m.test(snippet) && /;\s*$/m.test(snippet) && !/=>|const |let /.test(snippet)) return 'java';
  return 'TypeScript';
}

/** The matches of the last search, by file. */
class ResultsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  result: Result | null = null;

  /** Keep the store for file URIs. */
  constructor(private readonly store: AtlasStore) {}

  /** Show a new result, or none. */
  set(r: Result | null): void {
    this.result = r;
    void vscode.commands.executeCommand('setContext', 'codeatlas.searchHasResults', !!r);
    this.changed.fire(undefined);
  }

  /** Summary and errors, then files; a file's matches. */
  getChildren(n?: Node): Node[] {
    const r = this.result; if (!r) return [];
    if (!n) {
      const byFile = new Map<string, Match[]>();
      for (const m of r.matches) { if (!byFile.has(m.file)) byFile.set(m.file, []); byFile.get(m.file)!.push(m); }
      return [
        { kind: 'summary', text: `${r.matches.length} match${r.matches.length === 1 ? '' : 'es'} in ${r.files} file${r.files === 1 ? '' : 's'} (${r.scanned} scanned)${r.truncated ? ' — truncated' : ''}` },
        ...r.errors.slice(0, 3).map((text): Node => ({ kind: 'error', text })),
        ...[...byFile].map(([file, matches]): Node => ({ kind: 'file', file, matches })),
      ];
    }
    return n.kind === 'file' ? n.matches.map((m): Node => ({ kind: 'match', m })) : [];
  }

  /** A row: the summary, an error, a file with its match count, or a match with its line, code and captures. */
  getTreeItem(n: Node): vscode.TreeItem {
    if (n.kind === 'summary') { const t = new vscode.TreeItem(n.text); t.iconPath = new vscode.ThemeIcon('search'); return t; }
    if (n.kind === 'error') { const t = new vscode.TreeItem(n.text); t.iconPath = new vscode.ThemeIcon('error'); t.tooltip = n.text; return t; }
    if (n.kind === 'file') {
      const t = new vscode.TreeItem(this.store.uri(n.file), vscode.TreeItemCollapsibleState.Expanded);
      t.description = `${n.file.includes('/') ? n.file.slice(0, n.file.lastIndexOf('/')) : ''} · ${n.matches.length}`;
      t.id = `f:${n.file}`;
      return t;
    }
    const m = n.m;
    const t = new vscode.TreeItem(m.text.split('\n')[0].trim());
    const vars = Object.entries(m.vars).filter(([, v]) => v).map(([k, v]) => `$${k}=${v.length > 30 ? v.slice(0, 29) + '…' : v}`).join('  ');
    t.description = `L${m.line}${vars ? `  ${vars}` : ''}${m.replacement !== undefined ? `  → ${m.replacement.split('\n')[0]}` : ''}`;
    t.tooltip = new vscode.MarkdownString().appendCodeblock(m.text, '').appendMarkdown(m.replacement !== undefined ? '\n\nReplaced by:' : '').appendCodeblock(m.replacement ?? '', '');
    t.iconPath = new vscode.ThemeIcon('symbol-snippet');
    t.command = { command: 'codeatlas.search.openMatch', title: 'Open', arguments: [m] };
    return t;
  }
}

/** The Code Search form (webview view). */
class SearchForm implements vscode.WebviewViewProvider {
  view?: vscode.WebviewView;
  /** Messages for a view that is not resolved yet (e.g. focus the description). */
  private pending: unknown[] = [];

  /** Keep the extension URI for the page script and the handler for its messages. */
  constructor(private readonly extUri: vscode.Uri, private readonly onMessage: (m: Record<string, unknown>) => void) {}

  /** Render the form and wire its messages. */
  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extUri, 'out', 'views')] };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((m: Record<string, unknown>) => {
      if (m.type === 'ready') { for (const p of this.pending.splice(0)) void view.webview.postMessage(p); }
      this.onMessage(m);
    });
    view.onDidDispose(() => { this.view = undefined; });
  }

  /** Post to the form, or keep it until the form is ready. */
  post(msg: unknown): void { if (this.view) void this.view.webview.postMessage(msg); else this.pending.push(msg); }

  /** The page: VS Code theme colours, a strict CSP with a nonce, and the compiled form script. */
  private html(w: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const script = w.asWebviewUri(vscode.Uri.joinPath(this.extUri, 'out', 'views', 'search-page.js'));
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">
body{padding:6px 10px 12px;color:var(--vscode-foreground);font:var(--vscode-font-size) var(--vscode-font-family)}
.row{display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap}
.row>input{flex:1;width:auto;min-width:120px}
textarea,input,select{width:100%;box-sizing:border-box;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,transparent);border-radius:2px;padding:4px 6px;font:inherit}
textarea{font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);resize:vertical}
textarea:focus,input:focus,select:focus{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
select{background:var(--vscode-dropdown-background);color:var(--vscode-dropdown-foreground);border-color:var(--vscode-dropdown-border,transparent)}
button{color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:1px solid var(--vscode-button-border,transparent);border-radius:2px;padding:3px 10px;cursor:pointer;font:inherit}
button:hover{background:var(--vscode-button-hoverBackground)}
button.secondary,.seg button,button.chip{color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
button.secondary:hover,.seg button:hover,button.chip:hover{background:var(--vscode-button-secondaryHoverBackground)}
.seg{display:flex}.seg button{border-radius:0}.seg button:first-child{border-radius:2px 0 0 2px}.seg button:last-child{border-radius:0 2px 2px 0}
.seg button.on{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
button.chip{padding:1px 8px;border-radius:10px;font-family:var(--vscode-editor-font-family)}
button:disabled{opacity:.5;cursor:default}
.muted,.help{color:var(--vscode-descriptionForeground)}.help{margin:4px 0;line-height:1.4}
code{font-family:var(--vscode-editor-font-family);background:var(--vscode-textCodeBlock-background);padding:0 3px;border-radius:2px}
h3{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--vscode-descriptionForeground);margin:14px 0 4px;font-weight:600}
details>summary{cursor:pointer;margin:8px 0 4px}
pre{white-space:pre-wrap;font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);background:var(--vscode-textCodeBlock-background);padding:6px;border-radius:2px;margin:6px 0;max-height:240px;overflow:auto}
pre:empty{display:none}
#status{margin:6px 0}
.explain{border-left:2px solid var(--vscode-textBlockQuote-border);padding:2px 8px;margin:6px 0;background:var(--vscode-textBlockQuote-background)}
</style></head><body>
<h3>Say what to find</h3>
<div class="row"><input id="ask" placeholder="e.g. fetch calls without error handling" aria-label="Describe what to find"><button id="generate">Write query</button></div>
<div class="muted" id="askNote"></div>
<div class="explain" id="explanation" hidden></div>
<div class="row" id="askActions" hidden><button class="secondary" id="refine" title="Apply the description above as a follow-up to the current query">Refine</button><button class="secondary" id="explain">Explain</button><button class="secondary" id="saveRule" title="Write codeatlas/rules/&lt;id&gt;.yml">Save as project rule…</button></div>
<h3>Query</h3>
<div class="row"><div class="seg" role="group" aria-label="Query kind"><button id="modePattern">Pattern</button><button id="modeRule">Rule (YAML)</button></div></div>
<div class="help" id="help"></div>
<textarea id="q" rows="2" spellcheck="false" aria-label="Pattern or rule"></textarea>
<div class="row" id="examples"></div>
<div class="row"><select id="lang" aria-label="Language"></select></div>
<div class="row"><input id="scope" placeholder="Scope: folders or files (blank: everything)" aria-label="Scope"></div>
<details id="replace"><summary>Replace every match</summary>
<input id="rewrite" placeholder="Rewrite, e.g. logger.debug($X)" aria-label="Rewrite template">
<div class="row"><button class="secondary" id="preview" title="Show the rewrite in VS Code's refactor preview">Preview rewrite</button></div>
</details>
<div class="row"><button id="run" title="Search (Ctrl+Enter in the query)">Search</button><button class="secondary" id="clear">Clear</button></div>
<div id="status" class="muted" role="status"></div>
<details id="lab"><summary>Try it on a snippet</summary>
<textarea id="snippet" rows="6" spellcheck="false" placeholder="Paste code to test the query against" aria-label="Snippet"></textarea>
<div class="row"><button class="secondary" id="test">Does it match?</button><button class="secondary" id="tree">Syntax tree</button></div>
<pre id="testOut"></pre>
</details>
<script nonce="${nonce}" src="${script}"></script>
</body></html>`;
  }
}

/** Register Code Search: the form, the results tree and their commands. Labels are translated with vscode.l10n. */
export function registerSearch(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const results = new ResultsTree(store);
  let last: Query | null = null;
  let explanation = '';
  /** Handle a message from the form. */
  const onMessage = (m: Record<string, unknown>) => { void handle(m).catch((e) => form.post({ type: 'status', text: e instanceof Error ? e.message : String(e) })); };
  const form = new SearchForm(ctx.extensionUri, onMessage);
  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider('codeatlas.search', form, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.createTreeView('codeatlas.searchResults', { treeDataProvider: results, showCollapseAll: true }),
  );
  /** The engine's ast-grep module (loaded when first used). */
  const patterns = () => store.core.lib<PatternsModule>('main/patterns.js');
  // syntax trees open as read-only documents (nothing to save when closed)
  const trees = new Map<string, string>();
  let treeCount = 0;
  ctx.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('codeatlas-syntax', { provideTextDocumentContent: (uri) => trees.get(uri.toString()) ?? '' }));

  /** Search the repository and show the matches. */
  const search = async (q: Query): Promise<Result | null> => {
    if (!store.root) { form.post({ type: 'status', text: 'Open a folder first.' }); return null; }
    if (!(q.pattern?.trim() || q.rule?.trim())) { form.post({ type: 'status', text: 'Type a pattern or a rule.' }); return null; }
    form.post({ type: 'status', text: 'Searching…' });
    const r = await vscode.window.withProgress({ location: { viewId: 'codeatlas.searchResults' } }, () => patterns().searchProject(store.root!, { ...q, limit: 500 }));
    last = q;
    results.set(r);
    form.post({ type: 'status', text: `${r.matches.length} match${r.matches.length === 1 ? '' : 'es'} in ${r.files} file${r.files === 1 ? '' : 's'}${r.errors.length ? ` · ${r.errors.length} error(s)` : ''}` });
    if (r.matches.length) await vscode.commands.executeCommand('codeatlas.searchResults.focus').then(undefined, () => undefined);
    return r;
  };

  /** Turn the rewrite of every match into a WorkspaceEdit and show VS Code's refactor preview. */
  const preview = async (q: Query) => {
    if (!q.rewrite && !q.rule) { form.post({ type: 'status', text: 'Type a rewrite template (e.g. logger.debug($X)).' }); return; }
    const r = await search(q);
    if (!r) return;
    const rewrites = r.rewrites || [];
    if (!rewrites.length) { form.post({ type: 'status', text: q.rule && !q.rewrite ? 'The rule has no fix, so nothing to rewrite.' : 'Nothing to rewrite.' }); return; }
    const narrow = store.core.lib<ApplyModule>('shared/applycode.js').narrowEdit;
    const we = new vscode.WorkspaceEdit();
    const skipped: string[] = [];
    for (const w of rewrites) {
      const uri = store.uri(w.file);
      // only files that are still what the search read (an open editor's text included)
      const doc = await vscode.workspace.openTextDocument(uri);
      if (doc.getText() !== w.before) { skipped.push(w.file); continue; }
      const n = narrow(w.before, w.after);
      we.replace(uri, new vscode.Range(n.start.line, n.start.ch, n.end.line, n.end.ch), n.text, { label: `${w.file} (${w.edits} edit${w.edits === 1 ? '' : 's'})`, needsConfirmation: true });
    }
    if (skipped.length) void vscode.window.showWarningMessage(`Skipped (changed since the search): ${skipped.join(', ')}`);
    if (!we.size) return;
    const ok = await vscode.workspace.applyEdit(we, { isRefactoring: true });
    form.post({ type: 'status', text: ok ? `Rewrote ${we.size} file(s) — review and save them.` : 'Rewrite not applied.' });
  };

  /** Ask the AI engine for a query from the description and run it. */
  const ask = async (text: string, refine: boolean, q: Query) => {
    if (!store.root) return;
    if (!text.trim()) { form.post({ type: 'askNote', text: 'Describe what you want to find.' }); return; }
    form.post({ type: 'askNote', text: refine ? 'Refining the query…' : 'Writing and testing a query…' });
    try {
      const r = await store.core.call<Asked>('queryAsk', store.root, text, refine ? { pattern: q.pattern, rule: q.rule, lang: q.lang, rewrite: q.rewrite } : undefined);
      const next: Query = { pattern: r.kind === 'pattern' ? r.pattern : undefined, rule: r.kind === 'rule' ? r.rule : undefined, lang: r.lang, rewrite: r.rewrite, paths: q.paths };
      form.post({ type: 'prefill', query: next });
      explanation = r.explanation;
      form.post({ type: 'explanation', text: r.explanation });
      form.post({ type: 'askNote', text: `Matched ${r.matches} place(s) in ${r.files} file(s).` });
      await search(next);
    } catch (e) { form.post({ type: 'askNote', text: `${e instanceof Error ? e.message : String(e)} (Writing queries from a description needs the AI engine: an API key, or a local AI CLI in the codeatlas.aiEngine setting.)` }); }
  };

  /** Run one form message. */
  const handle = async (m: Record<string, unknown>) => {
    const q = (m.query || {}) as Query;
    switch (m.type) {
      case 'ready': form.post({ type: 'languages', langs: await store.core.call<string[]>('languages') }); break;
      case 'search': await search(q); break;
      case 'preview': await preview(q); break;
      case 'clear': results.set(null); form.post({ type: 'status', text: '' }); break;
      case 'test': {
        const snippet = String(m.snippet || '');
        const lang = q.lang || guessLang(snippet);
        const r = await store.core.call<{ matches: Match[]; output?: string }>('patternTest', lang, snippet, q);
        form.post({ type: 'testOut', text: (q.lang ? '' : `(language guessed: ${lang} — pick one above to change)\n`) + `${r.matches.length} match${r.matches.length === 1 ? '' : 'es'}\n` + r.matches.map((x) => `L${x.line}: ${x.text.split('\n')[0]}  ${Object.entries(x.vars).map(([k, v]) => `$${k}=${v}`).join(' ')}`).join('\n') + (r.output ? `\n\n— after rewrite —\n${r.output}` : '') });
        break;
      }
      case 'tree': {
        const snippet = String(m.snippet || '');
        const lang = q.lang || guessLang(snippet);
        const text = await store.core.call<string>('syntaxTree', lang, snippet);
        const uri = vscode.Uri.from({ scheme: 'codeatlas-syntax', path: `/Syntax tree (${lang}).txt`, query: String(++treeCount) });
        trees.set(uri.toString(), text);
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { viewColumn: vscode.ViewColumn.Beside, preview: true });
        break;
      }
      case 'ask': await ask(String(m.text || ''), !!m.refine, q); break;
      case 'explain': {
        if (!store.root) break;
        form.post({ type: 'explanation', text: 'Explaining…' });
        try { explanation = await store.core.call<string>('queryExplain', store.root, q); form.post({ type: 'explanation', text: explanation }); }
        catch (e) { form.post({ type: 'explanation', text: e instanceof Error ? e.message : String(e) }); }
        break;
      }
      case 'saveRule': await vscode.commands.executeCommand('codeatlas.search.saveRule', q); break;
    }
  };

  /** Register one command. */
  const cmd = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn)); // eslint-disable-line @typescript-eslint/no-explicit-any
  cmd('codeatlas.view.search', async () => { await vscode.commands.executeCommand('codeatlas.search.focus'); form.post({ type: 'focusQuery' }); });
  cmd('codeatlas.search.describe', async () => { await vscode.commands.executeCommand('codeatlas.search.focus'); form.post({ type: 'focusAsk' }); });
  cmd('codeatlas.search.rerun', () => (last ? search(last) : undefined));
  cmd('codeatlas.search.clear', () => { results.set(null); form.post({ type: 'status', text: '' }); });
  cmd('codeatlas.search.openMatch', (m: Match) => vscode.window.showTextDocument(store.uri(m.file), { selection: new vscode.Range(m.line - 1, m.column, m.endLine - 1, m.line === m.endLine ? m.column + m.text.length : Number.MAX_SAFE_INTEGER), preview: true }));
  cmd('codeatlas.search.saveRule', async (q?: Query) => {
    if (!store.root || !q || !(q.pattern || q.rule)) { void vscode.window.showWarningMessage('Type a pattern or a rule first.'); return; }
    const fromYaml = q.rule ? /^id:\s*([^\s#]+)/m.exec(q.rule) : null;
    const id = await vscode.window.showInputBox({ title: 'Save as project rule', prompt: 'Rule id (lowercase letters, digits, dashes). Saved as codeatlas/rules/<id>.yml in this repository.', value: fromYaml ? fromYaml[1] : '', placeHolder: 'e.g. fetch-without-catch', validateInput: (v) => (/^[a-z0-9][a-z0-9-]*$/.test(v) ? undefined : 'Lowercase letters, digits and dashes.') });
    if (!id) return;
    const ok = await vscode.window.showInformationMessage(`Create codeatlas/rules/${id}.yml in this repository?`, { modal: true }, vscode.l10n.t('Create'));
    if (ok !== vscode.l10n.t('Create')) return;
    try {
      const rel = await store.core.call<string>('ruleSave', store.root, { ...q, explanation }, id);
      void vscode.window.showInformationMessage(`Saved ${rel} — re-indexing.`);
      await vscode.window.showTextDocument(store.uri(rel), { preview: true });
      await store.build({ incremental: true });
    } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); }
  });
}
