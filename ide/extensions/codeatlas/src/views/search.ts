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
import * as fs from 'fs';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import type { GraphApi } from './graph';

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

/** The Results view: the last search's counts, errors, and results by file, each a source line with its match highlighted. */
class ResultsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  result: Result | null = null;

  /** Keep the store for file URIs. */
  constructor(private readonly store: AtlasStore) {}

  /** Show a new result, or none (forgets the file lines read for the old one). */
  set(r: Result | null): void {
    this.result = r;
    this.lines.clear();
    void vscode.commands.executeCommand('setContext', 'codeatlas.searchHasResults', !!r);
    this.changed.fire(undefined);
  }

  /** Lines of files read for the labels of the current result. */
  private lines = new Map<string, string[]>();

  /** A match as VS Code's Search shows it: its source line (from a little before the match), with the matched part highlighted. */
  private lineLabel(m: Match): vscode.TreeItemLabel {
    let lines = this.lines.get(m.file);
    if (!lines) { try { lines = fs.readFileSync(this.store.uri(m.file).fsPath, 'utf8').split('\n'); } catch { lines = []; } this.lines.set(m.file, lines); }
    const first = m.text.split('\n')[0];
    const line = lines[m.line - 1] ?? first;
    const at = line.slice(m.column, m.column + first.length) === first ? m.column : line.indexOf(first);
    if (at < 0) return { label: first.trim() };
    // keep some text before the match, like the Search view, and trim the indentation
    const from = Math.max(at - 24, line.length - line.trimStart().length);
    const label = (from > line.length - line.trimStart().length ? '…' : '') + line.slice(from);
    const start = label.length - (line.length - at);
    return { label, highlights: [[start, Math.min(label.length, start + first.length)]] };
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

  /** A row: the summary, an error, a file with its match count, or a match as its highlighted source line with line number, captures and replacement. */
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
    const t = new vscode.TreeItem(this.lineLabel(m));
    const vars = Object.entries(m.vars).filter(([, v]) => v).map(([k, v]) => `$${k}=${v.length > 30 ? v.slice(0, 29) + '…' : v}`).join('  ');
    t.description = `L${m.line}${vars ? `  ${vars}` : ''}${m.replacement !== undefined ? `  → ${m.replacement.split('\n')[0]}` : ''}`;
    t.tooltip = new vscode.MarkdownString().appendCodeblock(m.text, '').appendMarkdown(m.replacement !== undefined ? '\n\nReplaced by:' : '').appendCodeblock(m.replacement ?? '', '');
    t.command = { command: 'codeatlas.search.openMatch', title: 'Open', arguments: [m] };
    return t;
  }
}

/** The Code Search form (webview view), laid out like VS Code's Search view, with Codicons from the bundled font. */
class SearchForm implements vscode.WebviewViewProvider {
  view?: vscode.WebviewView;
  /** Messages for a view that is not resolved yet (e.g. focus the description). */
  private pending: unknown[] = [];

  /** Keep the extension URI for the page script and the handler for its messages. */
  constructor(private readonly extUri: vscode.Uri, private readonly onMessage: (m: Record<string, unknown>) => void) {}

  /** Render the form (its scripts and the Codicon font may load) and wire its messages. */
  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extUri, 'out', 'views'), vscode.Uri.joinPath(this.extUri, 'media')] };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((m: Record<string, unknown>) => {
      if (m.type === 'ready') { for (const p of this.pending.splice(0)) void view.webview.postMessage(p); }
      this.onMessage(m);
    });
    view.onDidDispose(() => { this.view = undefined; });
  }

  /** Post to the form, or keep it until the form is ready. */
  post(msg: unknown): void { if (this.view) void this.view.webview.postMessage(msg); else this.pending.push(msg); }

  /** The page: VS Code theme colours, Codicons, a strict CSP with a nonce, and the compiled form script. */
  private html(w: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const script = w.asWebviewUri(vscode.Uri.joinPath(this.extUri, 'out', 'views', 'search-page.js'));
    const font = w.asWebviewUri(vscode.Uri.joinPath(this.extUri, 'media', 'codicon.ttf'));
    /** A Codicon glyph by its code point. */
    const icon = (cp: number) => `<span class="codicon" aria-hidden="true">&#x${cp.toString(16)};</span>`;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src ${w.cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">
[hidden]{display:none!important}
@font-face{font-family:codicon;src:url("${font}") format("truetype")}
.codicon{font:normal normal normal 16px/1 codicon;display:inline-block;text-rendering:auto;-webkit-font-smoothing:antialiased;user-select:none}
body{padding:4px 12px 12px 4px;color:var(--vscode-foreground);font:var(--vscode-font-size) var(--vscode-font-family)}
.row{display:flex;align-items:flex-start;gap:2px;margin-bottom:4px}
.indent{margin-left:20px}
.field{flex:1;position:relative;display:flex;align-items:flex-start;background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,transparent);border-radius:2px}
.field:focus-within{border-color:var(--vscode-focusBorder)}
textarea,input{flex:1;min-width:0;color:var(--vscode-input-foreground);background:transparent;border:0;outline:0;padding:3px 4px;font:inherit;resize:none}
textarea{line-height:18px;min-height:18px;overflow:auto}
textarea::placeholder,input::placeholder{color:var(--vscode-input-placeholderForeground);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size)}
.mono{font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size)}
.toggles{display:flex;gap:1px;padding:2px 2px 0 0}
.ib{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:1px solid transparent;border-radius:3px;background:transparent;color:var(--vscode-icon-foreground);cursor:pointer}
.ib:hover{background:var(--vscode-toolbar-hoverBackground)}
.ib:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
.toggles .ib{width:20px;height:20px}
.toggles .ib.on{color:var(--vscode-inputOption-activeForeground);background:var(--vscode-inputOption-activeBackground);border-color:var(--vscode-inputOption-activeBorder,transparent)}
.ib.on{background:var(--vscode-toolbar-activeBackground,var(--vscode-toolbar-hoverBackground))}
.chev .codicon{transition:transform .1s}.chev.open .codicon{transform:rotate(90deg)}
.side{display:flex;justify-content:flex-end;gap:2px;margin:-2px 0 2px}
label.small{display:block;margin:2px 0;color:var(--vscode-foreground);font-size:11px}
select{width:100%;color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border,transparent);border-radius:2px;padding:2px 4px;font:inherit;margin-bottom:6px}
.details input{border:1px solid var(--vscode-input-border,transparent);background:var(--vscode-input-background);border-radius:2px;width:100%;box-sizing:border-box;margin-bottom:4px}
.details input:focus{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
button.primary{display:inline-flex;align-items:center;gap:4px;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:1px solid var(--vscode-button-border,transparent);border-radius:2px;padding:3px 10px;cursor:pointer;font:inherit}
button.primary:hover{background:var(--vscode-button-hoverBackground)}
button.link{border:0;background:none;color:var(--vscode-textLink-foreground);cursor:pointer;padding:0 6px 0 0;font:inherit}
button.link:hover{color:var(--vscode-textLink-activeForeground);text-decoration:underline}
#status{color:var(--vscode-descriptionForeground);margin:4px 0 0}#status.error{color:var(--vscode-errorForeground)}#status:empty{display:none}
.muted,#help{color:var(--vscode-descriptionForeground)}
#help{line-height:1.45;margin:6px 0}
code,kbd{font-family:var(--vscode-editor-font-family);font-size:.95em;background:var(--vscode-textCodeBlock-background);padding:0 3px;border-radius:2px}
.examples{margin-top:10px}.chips{display:flex;flex-direction:column;align-items:flex-start;gap:2px;margin-top:4px}
button.chip{border:0;background:none;color:var(--vscode-textLink-foreground);cursor:pointer;padding:1px 0;font:inherit;text-align:left}
button.chip.mono{font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size)}
button.chip:hover{text-decoration:underline}
.explain{border-left:2px solid var(--vscode-textBlockQuote-border);background:var(--vscode-textBlockQuote-background);padding:4px 8px;margin:8px 0}
.explain p{margin:0 0 4px}
details{margin-top:12px}summary{cursor:pointer;color:var(--vscode-foreground)}
details textarea{width:100%;box-sizing:border-box;border:1px solid var(--vscode-input-border,transparent);background:var(--vscode-input-background);border-radius:2px;margin:6px 0 4px;resize:vertical}
pre{white-space:pre-wrap;font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);background:var(--vscode-textCodeBlock-background);padding:6px;border-radius:2px;margin:6px 0;max-height:200px;overflow:auto}
pre:empty{display:none}
</style></head><body>
<div class="row">
  <button class="ib chev" id="replaceToggle" title="Toggle Replace" aria-label="Toggle Replace" aria-expanded="false">${icon(0xeab6)}</button>
  <div class="field"><textarea id="q" rows="1" spellcheck="false" aria-label="Search"></textarea>
    <div class="toggles">
      <button class="ib" id="describeToggle" role="checkbox" title="Describe in Words (the assistant writes the query)" aria-label="Describe in Words">${icon(0xec10)}</button>
      <button class="ib" id="ruleToggle" role="checkbox" title="Use a YAML Rule (inside / has / not)" aria-label="Use a YAML Rule">${icon(0xeb0f)}</button>
    </div></div>
</div>
<div class="row indent" id="replaceRow" hidden>
  <div class="field"><input id="rewrite" class="mono" spellcheck="false" placeholder="Replace, e.g. logger.debug($$$)" aria-label="Replace"></div>
  <button class="ib" id="replaceAll" title="Replace All (opens the refactor preview; Enter)" aria-label="Replace All">${icon(0xeb3c)}</button>
</div>
<div class="side indent">
  <button class="ib" id="helpToggle" title="Syntax Help and Examples" aria-label="Syntax Help and Examples">${icon(0xeb32)}</button>
  <button class="ib" id="detailsToggle" title="Toggle Search Details" aria-label="Toggle Search Details">${icon(0xea7c)}</button>
</div>
<div class="details indent" id="details" hidden>
  <label class="small" for="scope">files to include</label>
  <input id="scope" placeholder="e.g. web/lib, services" spellcheck="false">
  <label class="small" for="lang">language</label>
  <select id="lang" aria-label="Language"></select>
</div>
<div class="indent">
  <button class="primary" id="run"><span id="runLabel">Search</span></button>
  <div id="status" role="status"></div>
  <div class="explain" id="explanation" hidden><p id="explanationText"></p>
    <button class="link" id="refine">Refine…</button><button class="link" id="explain">Explain</button><button class="link" id="saveRule">Save as project rule…</button></div>
  <div id="help"></div>
  <div class="examples" id="examples"><span class="muted">Try:</span><div class="chips" id="exampleChips"></div></div>
  <details id="lab"><summary>Test on a snippet</summary>
    <textarea id="snippet" class="mono" rows="5" spellcheck="false" placeholder="Paste code to try the query on" aria-label="Snippet"></textarea>
    <button class="link" id="test">Does it match?</button><button class="link" id="tree">Show syntax tree</button>
    <pre id="testOut"></pre>
  </details>
</div>
<script nonce="${nonce}" src="${script}"></script>
</body></html>`;
  }
}

/** Register Code Search: the form, the Results tree and their commands (Save as project rule uses the last search when run from the Results title); matches are highlighted on the graph when it is open. Labels are translated with vscode.l10n. */
export function registerSearch(ctx: vscode.ExtensionContext, store: AtlasStore, graph: GraphApi): void {
  const results = new ResultsTree(store);
  let last: Query | null = null;
  let explanation = '';
  /** Handle a message from the form; a failure shows as an error line under the box. */
  const onMessage = (m: Record<string, unknown>) => { void handle(m).catch((e) => form.post({ type: 'status', text: e instanceof Error ? e.message : String(e), error: true })); };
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

  /** Search the repository, show the results and highlight their symbols on the graph; the form only says when there is nothing to show (errors in red). */
  const search = async (q: Query): Promise<Result | null> => {
    if (!store.root) { form.post({ type: 'status', text: 'Open a folder first.', error: true }); return null; }
    if (!(q.pattern?.trim() || q.rule?.trim())) { form.post({ type: 'status', text: 'Type a pattern or a rule.', error: true }); return null; }
    form.post({ type: 'status', text: 'Searching…' });
    const r = await vscode.window.withProgress({ location: { viewId: 'codeatlas.searchResults' } }, () => patterns().searchProject(store.root!, { ...q, limit: 500 }));
    last = q;
    results.set(r);
    // the matches light up on the graph (when it is open), as in the app
    graph.post({ type: 'highlightAt', places: r.matches.map((x) => ({ file: x.file, line: x.line })) });
    // the Results view's first row has the counts; the form only says when there is nothing to show
    form.post({ type: 'status', text: r.matches.length ? '' : r.errors.length ? r.errors[0] : 'No results.', error: !r.matches.length && !!r.errors.length });
    if (r.matches.length) await vscode.commands.executeCommand('codeatlas.searchResults.focus').then(undefined, () => undefined);
    return r;
  };

  /** Replace All: turn the rewrite of every match into a WorkspaceEdit and show VS Code's refactor preview (asks for the replacement first when there is none). */
  const preview = async (q: Query) => {
    if (!q.rewrite && !q.rule) { form.post({ type: 'status', text: 'Type the replacement first (e.g. logger.debug($X)).', error: true }); return; }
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

  /** Ask the AI engine for a query from the description, put it in the box and run it; progress and errors show under the box. */
  const ask = async (text: string, refine: boolean, q: Query) => {
    if (!store.root) return;
    if (!text.trim()) { form.post({ type: 'status', text: 'Describe what you want to find.', error: true }); return; }
    form.post({ type: 'status', text: refine ? 'Refining the query…' : 'Writing and testing a query…' });
    try {
      const r = await store.core.call<Asked>('queryAsk', store.root, text, refine ? { pattern: q.pattern, rule: q.rule, lang: q.lang, rewrite: q.rewrite } : undefined);
      const next: Query = { pattern: r.kind === 'pattern' ? r.pattern : undefined, rule: r.kind === 'rule' ? r.rule : undefined, lang: r.lang, rewrite: r.rewrite, paths: q.paths };
      form.post({ type: 'prefill', query: next });
      explanation = r.explanation;
      form.post({ type: 'explanation', text: r.explanation });
      await search(next);
    } catch (e) { form.post({ type: 'status', error: true, text: `${e instanceof Error ? e.message : String(e)} (Writing queries from a description needs the AI engine: an API key, or a local AI CLI in the codeatlas.aiEngine setting.)` }); }
  };

  /** Run one form message (Clear also clears the graph's highlights). */
  const handle = async (m: Record<string, unknown>) => {
    const q = (m.query || {}) as Query;
    switch (m.type) {
      case 'ready': form.post({ type: 'languages', langs: await store.core.call<string[]>('languages') }); break;
      case 'search': await search(q); break;
      case 'preview': await preview(q); break;
      case 'clear': results.set(null); graph.post({ type: 'highlight', ids: null }); form.post({ type: 'status', text: '' }); break;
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
  cmd('codeatlas.search.clear', () => { results.set(null); graph.post({ type: 'highlight', ids: null }); form.post({ type: 'status', text: '' }); });
  cmd('codeatlas.search.openMatch', (m: Match) => vscode.window.showTextDocument(store.uri(m.file), { selection: new vscode.Range(m.line - 1, m.column, m.endLine - 1, m.line === m.endLine ? m.column + m.text.length : Number.MAX_SAFE_INTEGER), preview: true }));
  cmd('codeatlas.search.saveRule', async (arg?: Query) => {
    const q = arg && (arg.pattern || arg.rule) ? arg : last ?? undefined;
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
