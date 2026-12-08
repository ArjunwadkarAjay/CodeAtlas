/*
 * The Flow page inside its webview (a plain browser script, no imports): a session selector, then the selected
 * session's loop as a row of stages (passed, current, still to do), its note and whether it waits for you, and what it
 * did — its proposal (Review, Intent), the files it changed (open, Show changes, Revert), its recent tool calls and
 * its last test run. It renders the FlowModel the extension posts (src/shared/chatbridge.ts) and only posts the
 * user's choices back; VS Code theme colours and Codicons.
 */

/** The webview API VS Code gives the page. */
declare function acquireVsCodeApi(): { postMessage(msg: unknown): void; getState(): unknown; setState(s: unknown): void };

/** One session as the extension sends it (chatbridge FlowModel plus a title). */
interface FlowSession {
  chat: string; title: string; mode: 'plan' | 'auto'; kind: 'proposal' | 'code';
  stages: { id: string; label: string; state: 'done' | 'current' | 'todo' }[];
  note: string; waiting: boolean; busy: boolean; files: string[]; tools: { name: string; status: string }[]; tests: string;
  proposal: { title: string; file: string } | null; error: string;
}

(() => {
  const vscode = acquireVsCodeApi();
  const root = document.getElementById('root') as HTMLElement;
  let sessions: FlowSession[] = [];
  let selected = String((vscode.getState() as { chat?: string } | undefined)?.chat || '');

  /** An element with a class and text. */
  const h = (tag: string, cls = '', text = ''): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  /** A codicon. */
  const icon = (name: string): HTMLElement => h('span', `codicon codicon-${name}`);
  /** A button that posts a command. */
  const button = (label: string, cmd: string, arg: string, secondary = false): HTMLElement => {
    const b = h('button', secondary ? 'secondary' : '', label);
    b.addEventListener('click', () => vscode.postMessage({ type: 'run', command: cmd, arg }));
    return b;
  };
  /** A titled section. */
  const section = (title: string): HTMLElement => { const s = h('section'); s.appendChild(h('h3', '', title)); return s; };

  /** Draw the selector and the selected session. */
  const render = () => {
    root.textContent = '';
    if (!sessions.length) {
      root.appendChild(h('p', 'empty', 'No chat yet. Ask @codeatlas in the chat view; each chat\'s progress shows here.'));
      const b = button('Open Chat', 'open-chat', ''); root.appendChild(b);
      return;
    }
    if (!sessions.some((s) => s.chat === selected)) selected = sessions[0].chat;
    const pick = h('select') as HTMLSelectElement;
    pick.setAttribute('aria-label', 'Chat');
    for (const s of sessions) {
      const o = h('option', '', `${s.waiting ? '● ' : ''}${s.title}`) as HTMLOptionElement;
      o.value = s.chat; o.selected = s.chat === selected;
      pick.appendChild(o);
    }
    pick.addEventListener('change', () => { selected = pick.value; vscode.setState({ chat: selected }); render(); });
    root.appendChild(pick);
    const s = sessions.find((x) => x.chat === selected)!;

    const head = h('div', 'head');
    head.appendChild(h('span', `badge ${s.mode}`, s.mode === 'plan' ? 'Plan' : 'Agent'));
    head.appendChild(h('span', 'kind', s.kind === 'proposal' ? 'Proposal' : 'Code session'));
    if (s.busy) { const b = h('span', 'busy'); b.appendChild(icon('loading codicon-modifier-spin')); b.appendChild(document.createTextNode(' Working')); head.appendChild(b); }
    root.appendChild(head);

    const stages = h('ol', 'stages');
    for (const st of s.stages) {
      const li = h('li', st.state);
      li.appendChild(icon(st.state === 'done' ? 'pass-filled' : st.state === 'current' ? (s.waiting ? 'bell-dot' : 'circle-large-filled') : 'circle-large-outline'));
      li.appendChild(h('span', '', st.label));
      if (st.state === 'current') li.setAttribute('aria-current', 'step');
      stages.appendChild(li);
    }
    root.appendChild(stages);
    if (s.note) { const n = h('p', s.waiting ? 'note waiting' : 'note'); if (s.waiting) n.appendChild(icon('bell-dot')); n.appendChild(document.createTextNode(' ' + s.note)); root.appendChild(n); }
    if (s.error) root.appendChild(h('p', 'error', s.error));

    if (s.proposal) {
      const sec = section('Proposal');
      sec.appendChild(h('p', '', s.proposal.title));
      sec.appendChild(button('Review', 'review-proposal', s.proposal.file));
      sec.appendChild(button('Intent', 'proposal-intent', s.proposal.file, true));
      root.appendChild(sec);
    }
    if (s.files.length) {
      const sec = section(`Changed files (${s.files.length})`);
      const ul = h('ul', 'files');
      for (const f of s.files) {
        const li = h('li'); const a = h('a', '', f) as HTMLAnchorElement;
        a.href = '#'; a.addEventListener('click', (e) => { e.preventDefault(); vscode.postMessage({ type: 'run', command: 'open-file', arg: f }); });
        li.appendChild(icon('file')); li.appendChild(a); ul.appendChild(li);
      }
      sec.appendChild(ul);
      sec.appendChild(button('Show changes', 'show-changes', s.chat));
      sec.appendChild(button('Revert all', 'revert', s.chat, true));
      root.appendChild(sec);
    }
    if (s.tests) { const sec = section('Tests'); sec.appendChild(h('p', /^Failed/.test(s.tests) ? 'error' : '', s.tests)); root.appendChild(sec); }
    if (s.tools.length) {
      const sec = section('Recent tool calls');
      const ul = h('ul', 'tools');
      for (const t of s.tools) { const li = h('li'); li.appendChild(icon(t.status === 'ok' ? 'check' : t.status === 'error' ? 'error' : 'loading codicon-modifier-spin')); li.appendChild(h('span', '', t.name)); ul.appendChild(li); }
      sec.appendChild(ul);
      root.appendChild(sec);
    }
  };

  window.addEventListener('message', (e: MessageEvent<{ type: string; sessions?: FlowSession[]; chat?: string }>) => {
    if (e.data.type === 'state') { sessions = e.data.sessions || []; render(); }
    if (e.data.type === 'select' && e.data.chat) { selected = e.data.chat; vscode.setState({ chat: selected }); render(); }
  });
  vscode.postMessage({ type: 'ready' });
  render();
})();
