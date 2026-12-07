/*
 * The Code Search form inside its webview (a plain browser script, no
 * imports): pattern or YAML rule, language, scope, rewrite template, example
 * queries, the "say what to find" line, and the snippet lab (does it match?,
 * syntax tree). It only posts messages; the extension runs every search and
 * shows the results in a native tree. Styled with VS Code's theme variables.
 */

/** The webview API VS Code gives the page. */
declare function acquireVsCodeApi(): { postMessage(msg: unknown): void; getState(): unknown; setState(s: unknown): void };

/** What the form holds (kept across reloads of the view). */
interface SearchForm { mode: 'pattern' | 'rule'; text: string; lang: string; scope: string; rewrite: string; ask: string; snippet: string }

(() => {
  const vscode = acquireVsCodeApi();
  /** An element by id. */
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const RULE_TEMPLATE = 'id: my-rule\nlanguage: TypeScript\nseverity: warning\nmessage: "Explain the problem with $X"\nrule:\n  pattern: console.log($X)\nfix: logger.debug($X)\n';
  const EXAMPLES: Record<'pattern' | 'rule', [string, string, string][]> = {
    pattern: [
      ['console.log($$$)', 'console.log($$$)', 'every console.log call, whatever its arguments'],
      ['fetch($URL, $$$)', 'fetch($URL, $$$)', 'every call to fetch'],
      ['$A == null', '$A == null', 'loose null checks'],
      ['await $P', 'await $P', 'every await'],
    ],
    rule: [
      ['fetch without catch', 'id: fetch-without-catch\nlanguage: TypeScript\nrule:\n  pattern: fetch($$$)\n  not:\n    inside:\n      kind: try_statement\n      stopBy: end\n', 'calls to fetch not inside a try block'],
      ['empty catch', 'id: empty-catch\nlanguage: TypeScript\nrule:\n  kind: catch_clause\n  not:\n    has:\n      kind: statement_block\n      has:\n        kind: expression_statement\n        stopBy: end\n', 'catch blocks that do nothing'],
    ],
  };
  let mode: 'pattern' | 'rule' = 'pattern';
  const initial = vscode.getState() as SearchForm | undefined;
  /** The language to select once the list arrives (the form's choice before a reload). */
  let wantLang = initial?.lang || '';

  /** The query the form describes. */
  const query = () => {
    const text = el<HTMLTextAreaElement>('q').value;
    const scope = el<HTMLInputElement>('scope').value.trim();
    const rewrite = el<HTMLInputElement>('rewrite').value;
    return {
      pattern: mode === 'pattern' ? text : undefined, rule: mode === 'rule' ? text : undefined,
      lang: el<HTMLSelectElement>('lang').value || undefined, rewrite: rewrite.trim() ? rewrite : undefined,
      paths: scope ? scope.split(/[\s,]+/).filter(Boolean) : undefined,
    };
  };

  /** Remember the form across reloads of the view. */
  const save = () => {
    const s: SearchForm = { mode, text: el<HTMLTextAreaElement>('q').value, lang: el<HTMLSelectElement>('lang').value || wantLang, scope: el<HTMLInputElement>('scope').value, rewrite: el<HTMLInputElement>('rewrite').value, ask: el<HTMLInputElement>('ask').value, snippet: el<HTMLTextAreaElement>('snippet').value };
    vscode.setState(s);
  };

  /** Switch between a pattern and a YAML rule, with help and examples for each. */
  const setMode = (m: 'pattern' | 'rule') => {
    mode = m;
    el('modePattern').classList.toggle('on', m === 'pattern');
    el('modeRule').classList.toggle('on', m === 'rule');
    el('modePattern').setAttribute('aria-pressed', String(m === 'pattern'));
    el('modeRule').setAttribute('aria-pressed', String(m === 'rule'));
    const q = el<HTMLTextAreaElement>('q');
    q.placeholder = m === 'pattern' ? 'Code with placeholders, e.g.  fetch($URL, $$$ARGS)' : 'Rule (YAML)';
    if (m === 'rule' && !q.value.trim()) q.value = RULE_TEMPLATE;
    q.rows = m === 'rule' ? 9 : 2;
    el('help').innerHTML = m === 'pattern'
      ? '<b>Pattern</b>: code with placeholders. <code>$X</code> matches any one expression or name; <code>$$$</code> any number of them. The same name twice must match the same code.'
      : '<b>Rule (YAML)</b>: for what a pattern cannot say — <code>kind</code>, <code>has</code> / <code>inside</code>, <code>not</code>, <code>any</code> / <code>all</code>. "Syntax tree" below shows the node kinds.';
    const ex = el('examples');
    ex.replaceChildren(Object.assign(document.createElement('span'), { className: 'muted', textContent: 'Start from:' }));
    for (const [label, text, what] of EXAMPLES[m]) {
      const b = document.createElement('button');
      b.className = 'chip'; b.textContent = label; b.title = `Finds ${what} — click to use it`;
      b.onclick = () => { q.value = text; q.focus(); save(); };
      ex.appendChild(b);
    }
    save();
  };

  /** Fill the form (from "say what to find", or the extension). */
  const prefill = (q: { pattern?: string; rule?: string; lang?: string; rewrite?: string }) => {
    setMode(q.rule ? 'rule' : 'pattern');
    el<HTMLTextAreaElement>('q').value = q.rule || q.pattern || '';
    if (q.lang) { el<HTMLSelectElement>('lang').value = q.lang; wantLang = el<HTMLSelectElement>('lang').value ? '' : q.lang; }
    el<HTMLInputElement>('rewrite').value = q.rewrite || '';
    if (q.rewrite) el<HTMLDetailsElement>('replace').open = true;
    save();
  };

  /** Post a message to the extension. */
  const post = (type: string, extra: Record<string, unknown> = {}) => { save(); vscode.postMessage({ type, query: query(), ...extra }); };
  el('modePattern').onclick = () => setMode('pattern');
  el('modeRule').onclick = () => setMode('rule');
  el('run').onclick = () => post('search');
  el('preview').onclick = () => post('preview');
  el('clear').onclick = () => post('clear');
  el('test').onclick = () => post('test', { snippet: el<HTMLTextAreaElement>('snippet').value });
  el('tree').onclick = () => post('tree', { snippet: el<HTMLTextAreaElement>('snippet').value });
  el('generate').onclick = () => post('ask', { text: el<HTMLInputElement>('ask').value, refine: false });
  el('refine').onclick = () => post('ask', { text: el<HTMLInputElement>('ask').value, refine: true });
  el('explain').onclick = () => post('explain');
  el('saveRule').onclick = () => post('saveRule');
  el('ask').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); post('ask', { text: el<HTMLInputElement>('ask').value, refine: false }); } });
  el('q').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); post('search'); } });
  for (const id of ['q', 'scope', 'rewrite', 'ask', 'snippet', 'lang']) el(id).addEventListener('change', save);

  window.addEventListener('message', (ev: MessageEvent) => {
    const m = ev.data as { type: string; [k: string]: unknown };
    if (m.type === 'languages') {
      const sel = el<HTMLSelectElement>('lang');
      const keep = sel.value || wantLang;
      sel.replaceChildren(new Option('Language (from rule / all)', ''), ...(m.langs as string[]).map((l) => new Option(l, l)));
      sel.value = keep; wantLang = '';
    } else if (m.type === 'status') el('status').textContent = String(m.text || '');
    else if (m.type === 'testOut') el('testOut').textContent = String(m.text || '');
    else if (m.type === 'askNote') el('askNote').textContent = String(m.text || '');
    else if (m.type === 'explanation') { const x = el('explanation'); x.hidden = !m.text; x.textContent = String(m.text || ''); el('askActions').hidden = false; }
    else if (m.type === 'prefill') prefill(m.query as { pattern?: string; rule?: string; lang?: string; rewrite?: string });
    else if (m.type === 'focusAsk') el('ask').focus();
    else if (m.type === 'focusQuery') el('q').focus();
  });

  const s = initial;
  if (s) {
    el<HTMLTextAreaElement>('q').value = s.text; el<HTMLInputElement>('scope').value = s.scope; el<HTMLInputElement>('rewrite').value = s.rewrite;
    el<HTMLInputElement>('ask').value = s.ask; el<HTMLTextAreaElement>('snippet').value = s.snippet;
    if (s.rewrite) el<HTMLDetailsElement>('replace').open = true;
  }
  setMode(s?.mode || 'pattern');
  vscode.postMessage({ type: 'ready' });
})();
