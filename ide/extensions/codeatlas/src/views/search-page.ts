/*
 * The Code Search form inside its webview (a plain browser script, no
 * imports), laid out like VS Code's own Search view: one search box with
 * in-box toggles (describe in words, YAML rule), a Replace row behind the
 * chevron, "files to include" and the language behind "…", examples and
 * syntax help only while the box is empty or on request, and the snippet lab
 * folded away. It only posts messages; the extension runs every search and
 * shows the matches in a native tree. Codicons and VS Code theme colours.
 */

/** The webview API VS Code gives the page. */
declare function acquireVsCodeApi(): { postMessage(msg: unknown): void; getState(): unknown; setState(s: unknown): void };

/** What the box holds: a pattern, a YAML rule, or a description in words. */
type Mode = 'pattern' | 'rule' | 'describe';

/** What the form holds, per mode (pattern, rule and description each keep their own text), with the Replace and details rows' state; kept across reloads of the view. */
interface SearchForm { mode: Mode; pattern: string; rule: string; describe: string; lang: string; scope: string; rewrite: string; replace: boolean; details: boolean; snippet: string }

(() => {
  const vscode = acquireVsCodeApi();
  /** An element by id. */
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const RULE_TEMPLATE = 'id: my-rule\nlanguage: TypeScript\nseverity: warning\nmessage: "Explain the problem with $X"\nrule:\n  pattern: console.log($X)\nfix: logger.debug($X)\n';
  /** Example queries per mode: [label, query, what it finds]. */
  const EXAMPLES: Record<Mode, [string, string, string][]> = {
    pattern: [
      ['console.log($$$)', 'console.log($$$)', 'every console.log call, whatever its arguments'],
      ['fetch($URL, $$$)', 'fetch($URL, $$$)', 'every call to fetch with options'],
      ['$A == null', '$A == null', 'loose null checks'],
      ['await $P', 'await $P', 'every await'],
    ],
    rule: [
      ['fetch without catch', 'id: fetch-without-catch\nlanguage: TypeScript\nrule:\n  pattern: fetch($$$)\n  not:\n    inside:\n      kind: try_statement\n      stopBy: end\n', 'calls to fetch not inside a try block'],
      ['empty catch', 'id: empty-catch\nlanguage: TypeScript\nrule:\n  kind: catch_clause\n  not:\n    has:\n      kind: statement_block\n      has:\n        kind: expression_statement\n        stopBy: end\n', 'catch blocks that do nothing'],
    ],
    describe: [
      ['fetch calls without error handling', 'fetch calls without error handling', ''],
      ['functions with more than 4 parameters', 'functions with more than 4 parameters', ''],
      ['replace console.log with logger.debug', 'replace console.log with logger.debug', ''],
    ],
  };
  const HELP: Record<Mode, string> = {
    pattern: '<code>$X</code> matches any one expression or name, <code>$$$</code> any number of them, and the same name twice must match the same code. Press <kbd>Enter</kbd> to search, <kbd>Shift+Enter</kbd> for a new line.',
    rule: 'A YAML rule says what a pattern cannot: <code>kind</code>, <code>has</code> / <code>inside</code>, <code>not</code>, <code>any</code> / <code>all</code>; <code>fix</code> is its rewrite. <kbd>Ctrl+Enter</kbd> searches. "Test on a snippet" shows the node kinds.',
    describe: 'Say what you are looking for; the assistant writes and tests the query, then searches. Ask to "replace … with …" for a rewrite. <kbd>Enter</kbd> writes the query.',
  };
  const PLACEHOLDER: Record<Mode, string> = { pattern: 'Code shape, e.g. fetch($URL, $$$)', rule: 'YAML rule', describe: 'Describe the code to find' };

  const initial = vscode.getState() as Partial<SearchForm> | undefined;
  const form: SearchForm = { mode: 'pattern', pattern: '', rule: '', describe: '', lang: '', scope: '', rewrite: '', replace: false, details: false, snippet: '', ...initial };
  /** A refine request is pending: the next description applies to the current query. */
  let refining = false;
  /** The language to select once the list arrives (the form's choice before a reload). */
  let wantLang = form.lang;
  let showHelp = false;
  const box = el<HTMLTextAreaElement>('q');

  /** Remember the whole form (every mode's text, rows open or closed) across reloads of the view. */
  const save = () => { vscode.setState(form); };
  /** Grow the box with its text (one line for a pattern, up to 14 for a rule). */
  const fit = () => { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight, form.mode === 'rule' ? 280 : 120)}px`; };
  /** The query the form describes (the last pattern or rule, even while describing). */
  const query = () => {
    const isRule = form.mode === 'rule' || (form.mode === 'describe' && !!form.rule && !form.pattern);
    return {
      pattern: isRule ? undefined : form.pattern || undefined, rule: isRule ? form.rule || undefined : undefined,
      lang: form.lang || undefined, rewrite: form.replace && form.rewrite.trim() ? form.rewrite : undefined,
      paths: form.scope.trim() ? form.scope.split(/[\s,]+/).filter(Boolean) : undefined,
    };
  };
  /** Post a message to the extension with the current query. */
  const post = (type: string, extra: Record<string, unknown> = {}) => { save(); vscode.postMessage({ type, query: query(), ...extra }); };

  /** Show the form for its state: box text, toggles, rows, examples and help. */
  const render = () => {
    const m = form.mode;
    const text = m === 'describe' ? form.describe : m === 'rule' ? form.rule : form.pattern;
    if (box.value !== text) box.value = text; // only when it differs, so the caret stays put while typing
    box.placeholder = refining ? 'Say how to change the current query' : PLACEHOLDER[m];
    box.classList.toggle('mono', m !== 'describe');
    el('describeToggle').classList.toggle('on', m === 'describe');
    el('ruleToggle').classList.toggle('on', m === 'rule');
    el('describeToggle').setAttribute('aria-checked', String(m === 'describe'));
    el('ruleToggle').setAttribute('aria-checked', String(m === 'rule'));
    el('replaceToggle').classList.toggle('open', form.replace);
    el('replaceToggle').setAttribute('aria-expanded', String(form.replace));
    el('replaceRow').hidden = !form.replace || m === 'describe';
    el('replaceToggle').style.visibility = m === 'describe' ? 'hidden' : '';
    el<HTMLInputElement>('rewrite').value = form.rewrite;
    el('detailsToggle').classList.toggle('on', form.details);
    el('details').hidden = !form.details;
    el<HTMLInputElement>('scope').value = form.scope;
    const ex = el('examples');
    ex.hidden = !!box.value.trim() && !showHelp;
    el('help').innerHTML = HELP[m];
    el('help').hidden = !showHelp && !!box.value.trim();
    el('exampleChips').replaceChildren(...EXAMPLES[m].map(([label, text, what]) => {
      const b = document.createElement('button');
      b.className = 'chip' + (m === 'describe' ? '' : ' mono'); b.textContent = label; b.title = what ? `Finds ${what}` : 'Use this description';
      b.onclick = () => { setText(text); box.focus(); if (m !== 'rule') run(); };
      return b;
    }));
    el('runLabel').textContent = m === 'describe' ? 'Write query' : 'Search';
    fit();
    save();
  };
  /** Put text into the box for the current mode. */
  const setText = (t: string) => {
    if (form.mode === 'describe') form.describe = t; else if (form.mode === 'rule') form.rule = t; else form.pattern = t;
    render();
  };
  /** Switch what the box holds (the same toggle again goes back to a pattern). */
  const setMode = (m: Mode) => {
    form.mode = form.mode === m && m !== 'pattern' ? 'pattern' : m;
    if (form.mode === 'rule' && !form.rule.trim()) form.rule = RULE_TEMPLATE;
    if (form.mode !== 'describe') refining = false;
    el('status').textContent = '';
    render();
    box.focus();
  };
  /** Search, or write the query from the description. */
  const run = () => {
    if (form.mode === 'describe') { post('ask', { text: form.describe, refine: refining }); return; }
    post('search');
  };

  box.addEventListener('input', () => { setText(box.value); });
  box.addEventListener('keydown', (e) => {
    const go = form.mode === 'rule' ? e.key === 'Enter' && (e.ctrlKey || e.metaKey) : e.key === 'Enter' && !e.shiftKey;
    if (go) { e.preventDefault(); run(); }
  });
  el('describeToggle').onclick = () => setMode('describe');
  el('ruleToggle').onclick = () => setMode('rule');
  el('replaceToggle').onclick = () => { form.replace = !form.replace; render(); if (form.replace) el('rewrite').focus(); };
  el('detailsToggle').onclick = () => { form.details = !form.details; render(); };
  el('helpToggle').onclick = () => { showHelp = !showHelp; el('helpToggle').classList.toggle('on', showHelp); render(); };
  el('run').onclick = run;
  el('replaceAll').onclick = () => post('preview');
  el<HTMLInputElement>('rewrite').addEventListener('input', (e) => { form.rewrite = (e.target as HTMLInputElement).value; save(); });
  el<HTMLInputElement>('rewrite').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); post('preview'); } });
  el<HTMLInputElement>('scope').addEventListener('input', (e) => { form.scope = (e.target as HTMLInputElement).value; save(); });
  el<HTMLInputElement>('scope').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  el<HTMLSelectElement>('lang').addEventListener('change', (e) => { form.lang = (e.target as HTMLSelectElement).value; wantLang = ''; save(); });
  el<HTMLTextAreaElement>('snippet').value = form.snippet;
  el<HTMLTextAreaElement>('snippet').addEventListener('input', (e) => { form.snippet = (e.target as HTMLTextAreaElement).value; save(); });
  el('test').onclick = () => post('test', { snippet: form.snippet });
  el('tree').onclick = () => post('tree', { snippet: form.snippet });
  el('refine').onclick = () => { refining = true; form.mode = 'describe'; form.describe = ''; render(); box.focus(); };
  el('explain').onclick = () => post('explain');
  el('saveRule').onclick = () => post('saveRule');

  window.addEventListener('message', (ev: MessageEvent) => {
    const m = ev.data as { type: string; [k: string]: unknown };
    if (m.type === 'languages') {
      const sel = el<HTMLSelectElement>('lang');
      sel.replaceChildren(new Option('Any language', ''), ...(m.langs as string[]).map((l) => new Option(l, l)));
      sel.value = form.lang || wantLang;
    } else if (m.type === 'status') { el('status').textContent = String(m.text || ''); el('status').classList.toggle('error', !!m.error); }
    else if (m.type === 'testOut') el('testOut').textContent = String(m.text || '');
    else if (m.type === 'explanation') {
      el('explanation').hidden = !m.text;
      el('explanationText').textContent = String(m.text || '');
    } else if (m.type === 'prefill') {
      // the assistant's query replaces the box (pattern or rule) and the replace row
      const q = m.query as { pattern?: string; rule?: string; lang?: string; rewrite?: string };
      refining = false;
      form.mode = q.rule ? 'rule' : 'pattern';
      if (q.rule) form.rule = q.rule; else form.pattern = q.pattern || '';
      if (q.lang) { form.lang = q.lang; el<HTMLSelectElement>('lang').value = q.lang; }
      form.rewrite = q.rewrite || ''; form.replace = !!q.rewrite;
      render();
    } else if (m.type === 'focusAsk') { if (form.mode !== 'describe') setMode('describe'); else box.focus(); }
    else if (m.type === 'focusQuery') { if (form.mode === 'describe') setMode('pattern'); box.focus(); box.select(); }
  });

  render();
  vscode.postMessage({ type: 'ready' });
})();
