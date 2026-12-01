/*
 * Code Atlas renderer — the docs wiki (OpenWiki format, in openwiki/ of each repository).
 *
 *   Generate / Update   the selected AI engine writes the pages through OpenWiki's own
 *                       tools (page-job lifecycle, claims, indexes) — no OpenWiki model or key
 *   Ask the wiki        the AI engine searches and reads the wiki, then checks the code
 *   Browse as a site    the only action that runs the OpenWiki program (`visualize`)
 *   Workspaces          linked repositories, kept in the wiki registry by the app
 *   Inspector           "Wiki" section: pages whose sources cite the node
 *
 * The view has three sections: Code documentation (inline docs in the code: coverage, add docs
 * everywhere in one go, the docs check), Docs wiki (the generated site, with an out-of-date
 * notice when cited sources changed after a page) and Workspaces (linked repositories).
 */
import { $, h, plural, toast } from './util.js';
import { t } from './i18n.js';
import { BEHAVIOUR_DIR, BRIEF_FILE } from '../../shared/behaviour.js';
import { state, actions, aiReady } from './context.js';
import { docsCoverage } from '../../shared/aggregate.js';
import { icon, actionItem } from './icons.js';
import * as workbench from './workbench.js';
import { runInTerminal, openFile } from './dock.js';
import * as ai from './ai.js';
import type { IndexNode } from '../../shared/types.js';
import type { WikiAction, WorkspaceSummary } from '../../shared/ipc.js';

/** Opens a workspace graph (set at startup). */
let openWorkspace: (name: string, sync?: boolean) => Promise<void> = async () => undefined;
/** Called when the workspace list changes (set at startup). */
let onWorkspacesChanged: (list: WorkspaceSummary[]) => void = () => undefined;

/** Run a wiki action: generate / update / ask on the AI engine (generate waits for the brief step), browse with the wiki program, link in the app. */
export async function run(action: WikiAction, arg?: string): Promise<void> {
  void arg;
  if (action === 'link') { await linkDialog(); return; }
  if (!state.root || String(state.root).startsWith('workspace:')) { toast('Open a repository first', 'error'); return; }
  if (action === 'init' || action === 'update') { await ai.generateWiki(action); return; }
  if (action === 'chat') { await ai.askWiki(); return; }
  if (action === 'visualize') {
    const status = await window.atlas.openwikiStatus();
    if (!status.available) { toast(status.error || 'The wiki site viewer is not available', 'error'); return; }
    await runInTerminal(() => window.atlas.wikiRun(state.root, 'visualize'), () => undefined);
  }
}

/** Items re-render the view after acting (it stays open in the side bar). */
function closeMenu(): void { setTimeout(() => { if (document.getElementById('wikiMenu')) void renderView(); }, 300); }

/** Sections of the Docs view. */
type WikiSub = 'code' | 'wiki' | 'workspaces';
let sub: WikiSub = 'code';
/** Switch the view's section. */
export function showSub(s2: WikiSub): void { sub = s2; void renderView(); }

/** Render the docs view into the side bar: an explanation (behind ?), sub-tabs Inline docs, Wiki, Workspaces. */
export async function renderView(): Promise<void> {
  const host = document.getElementById('wikiView');
  if (!host) return;
  const tabs = h('div.subtabs#wikiTabs', { role: 'tablist' }, ...([['code', 'Inline docs'], ['wiki', 'Wiki'], ['workspaces', 'Workspaces']] as [WikiSub, string][])
    .map(([k, t]) => h('button', { class: k === sub ? 'on' : '', 'data-sub': k, role: 'tab', onclick: () => showSub(k) }, t)));
  const intro = h('p.view-intro.small', 'Documentation in two layers: ', h('b', 'inline docs'), ' (docstrings, file headers and folder READMEs in the code, checked by the docs rules) and the ', h('b', 'docs wiki'), ' (pages generated from the code and those docs, searchable by the assistant).');
  const body = sub === 'code' ? codeDocs() : sub === 'wiki' ? await wikiSection() : await workspacesSection();
  host.textContent = '';
  host.append(intro, tabs, body);
}

/** Inline docs: a coverage card, action rows (document everything, the selection, check my changes) and the most undocumented folders. Actions stay clickable without AI (they ask to set it up); each folder has a Document button. */
function codeDocs(): HTMLElement {
  const box = h('div.wiki-sec#codeDocs');
  if (!state.base || !state.model) { box.appendChild(h('div.empty-state', icon('info'), h('span', 'Open a repository to see its documentation coverage.'))); return box; }
  const ready = aiReady();
  const cov = docsCoverage(state.base.nodes);
  const docs = (state.base.findings || []).filter((f) => f.category === 'docs');
  box.append(
    h('div.card.cov-card',
      h('div.card-title', 'Coverage', h('span.muted', ` · ${plural(docs.length, 'gap')}`)),
      h('table.cov-table', ...cov.map((c) => {
        const pct = c.total ? Math.round((100 * c.have) / c.total) : 0;
        return h('tr', h('td.cov-l', c.level), h('td.cov-bar', h('span', { style: { width: `${pct}%` }, class: pct >= 80 ? 'good' : pct >= 50 ? 'mid' : 'low' })), h('td.cov-n', `${c.have}/${c.total}`));
      }))),
    ...(ready ? [] : [h('div.dnote', icon('sparkle'), h('div', 'Writing docs uses the AI assistant. ', h('button.link', { onclick: () => { void actions.openSettings('ai'); } }, 'Set up AI')))]),
    actionItem('sparkle', docs.length ? `Document all missing (${docs.length})` : 'Everything is documented', docs.length ? 'Folders, then files, then symbols, in batches; every change can be reviewed and reverted.' : 'The docs rules find nothing missing.', () => { void ai.documentEverything(); }, { id: 'docsEverything', primary: true, disabled: !docs.length }),
    actionItem('edit', 'Document the selection', state.selected ? `Write the docs of ${state.model.get(state.selected)?.name || state.selected}.` : 'Select a symbol, file or folder on the graph first.', () => { if (state.selected) ai.addDocs(state.selected); else toast('Select a symbol, file or folder on the graph first'); }),
    actionItem('check2', 'Check docs for my changes', 'Did the docs of changed code change too? (uncommitted changes vs the last commit)', () => { void ai.checkUncommitted(); }));
  // Where the gaps are: top-level folders with the most docs findings.
  const by = new Map<string, number>();
  for (const f of docs) { const top = f.file.split('/').slice(0, 2).join('/'); by.set(top, (by.get(top) || 0) + 1); }
  const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  /** The docs findings under a folder (or file). */
  const under = (dir: string) => docs.filter((f) => f.file === dir || f.file.startsWith(dir + '/'));
  if (top.length) box.append(
    h('div.sec-label.row-label', 'Most undocumented', h('button.tiny.primary', { title: 'Write every missing doc, folders first (asks before it starts)', onclick: () => { void ai.documentEverything(); } }, icon('sparkle'), `Document all (${docs.length})`)),
    h('ul.plain-list.undoc-list', ...top.map(([dir, n]) => h('li.undoc-row',
      h('button.list-row', { title: 'Show it on the graph', onclick: () => { if (state.model && state.model.get(dir)) actions.reveal(dir); } }, icon('folder'), h('span.mono.grow', dir), h('span.count', String(n))),
      h('button.tiny.undoc-doc', { title: `Write the ${n} missing docs under ${dir}`, onclick: () => { const id = state.model && state.model.get(dir) ? dir : ''; ai.documentMissing(id, under(dir)); } }, icon('edit'), 'Document')))));
  return box;
}

/** Docs wiki: a status card, the out-of-date notice, action rows (generate, update, ask, browse), and the Wiki brief, Behaviour docs and AI context files cards. */
async function wikiSection(): Promise<HTMLElement> {
  const repo = !!state.root && !String(state.root).startsWith('workspace:');
  const ready = aiReady();
  const box = h('div.wiki-sec#wikiSite');
  let st: { exists: boolean; pages: number; sources: number; stale: { page: string; title: string; changed: string[] }[] } = { exists: false, pages: 0, sources: 0, stale: [] };
  if (repo) { try { st = await window.atlas.wikiStatus(state.root!); } catch { /* keep empty */ } }
  /** One action row: icon, title and what it does. */
  const row = (ic: Parameters<typeof icon>[0], label: string, desc: string, fn: () => unknown, disabled?: boolean, id?: string) =>
    actionItem(ic, label, desc, () => { void fn(); setTimeout(() => { void renderView(); }, 300); }, { id, disabled });
  box.append(
    h('div.card', h('div.card-title', icon('book'), st.exists ? 'Wiki' : 'No wiki yet'), h('div.small.muted', !repo ? 'Open a repository to work with its wiki.' : st.exists ? `${plural(st.pages, 'page')} in the wiki, citing ${plural(st.sources, 'source file')}.` : 'No wiki yet in this repository. Generate one from the code and its docs.')),
    ...(st.stale.length ? [h('div.dnote.warn-note#wikiStale', icon('info'), h('div', h('b', `Wiki is out of date: ${plural(st.stale.length, 'page')}`), ` cite files changed after the page was written (${st.stale.slice(0, 3).map((p) => p.title).join(', ')}${st.stale.length > 3 ? ', …' : ''}). `,
      h('button.link', { disabled: !ready, onclick: () => { void run('update'); } }, 'Update wiki')))] : []),
    ...(ready ? [] : [h('div.dnote', icon('sparkle'), h('div', 'Generating and asking use the AI engine from Settings. ', h('button.link', { onclick: () => { void actions.openSettings('ai'); } }, 'Set up AI')))]),
    row('sparkle', st.exists ? 'Regenerate wiki' : 'Generate wiki', 'The assistant writes the pages from the code and its inline docs.', () => run('init'), !repo || !ready, 'wikiGenerate'),
    row('refresh', 'Update wiki', 'Refresh only the pages whose sources changed.', () => run('update'), !repo || !ready || !st.exists, 'wikiUpdate'),
    row('chat', 'Ask the wiki…', 'Answer a question from the wiki, checked against the code.', () => run('chat'), !repo || !ready, 'wikiAsk'),
    row('globe', 'Browse as a site', 'Open the wiki as a browsable site.', () => run('visualize'), !repo || !st.exists, 'wikiBrowse'));
  if (repo) box.append(await briefCard(), await behaviourCard(ready), await aiContextCard());
  return box;
}

/** The wiki brief (OpenWiki's openwiki/INSTRUCTIONS.md): which one is used, Create / Edit / Reset to default. */
async function briefCard(): Promise<HTMLElement> {
  const root = state.root!;
  let b = { exists: false, isDefault: false, text: '', defaultText: '' };
  try { b = await window.atlas.wikiBrief(root); } catch { /* none */ }
  /** Write the default brief (reset asks first). */
  const create = async (mode: 'create' | 'reset') => {
    if (mode === 'reset' && !window.confirm(`Replace ${BRIEF_FILE} with the Code Atlas behaviour brief? Your edits to it are lost (they stay in git history).`)) return;
    try { await window.atlas.wikiBriefWrite(root, mode); toast(mode === 'reset' ? 'The wiki brief is reset to the default' : `Added ${BRIEF_FILE}`); void renderView(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return h('div.card#wikiBrief',
    h('div.card-title', icon('edit'), t('Wiki brief'), h('span.muted.small', ` · ${BRIEF_FILE}`)),
    h('div.small.muted', !b.exists ? 'No brief yet. The brief tells the wiki writer what to cover; the Code Atlas brief adds the behaviour docs (business logic, terms, C4, requirements, app flows).'
      : b.isDefault ? 'Using the Code Atlas behaviour brief. The wiki reads it on every generate and update.' : 'A custom brief. The wiki reads it on every generate and update.'),
    h('div.ai-actions',
      !b.exists ? h('button.tiny.primary#briefCreate', { onclick: () => { void create('create'); } }, icon('plus'), t('Create brief')) : h('button.tiny#briefEdit', { onclick: () => { void openFile(BRIEF_FILE); } }, icon('edit'), t('Edit')),
      b.exists && !b.isDefault ? h('button.tiny#briefReset', { onclick: () => { void create('reset'); } }, t('Reset to default')) : null));
}

/** The checklist labels of shared/behaviour.ts checkBehaviour, listed here so they are translated. */
export const BEHAVIOUR_LABELS = (): string[] => [t('Business logic'), t('Terms'), t('C4 level 1 (context)'), t('C4 level 2 (containers)'), t('Requirements (EARS)'), t('App flows (use cases)'), t('Every domain covered')];

/** The behaviour docs (openwiki/behaviour): the checklist, Write behaviour docs with AI and Fill gaps. */
async function behaviourCard(ready: boolean): Promise<HTMLElement> {
  let st: Awaited<ReturnType<typeof window.atlas.behaviourStatus>> = { exists: false, dir: BEHAVIOUR_DIR, files: 0, items: [] };
  try { st = await window.atlas.behaviourStatus(state.root!); } catch { /* none */ }
  const gaps = st.items.filter((i) => i.status !== 'ok');
  const done = st.items.length - gaps.length;
  return h('div.card#behaviourDocs',
    h('div.card-title', icon('check2'), t('Behaviour docs'), h('span.muted.small', ` · ${t('{done}/{total} complete', { done, total: st.items.length })}`)),
    h('div.small.muted', 'What the system does, for people and the assistant: business logic, terms (domains and cross-repo terms), C4 levels 1 and 2, requirements (EARS) and app flows (use cases) per domain, in the wiki\'s behaviour folder.'),
    h('ul.plain-list.beh-list', ...st.items.map((i) => h('li.beh-item', { class: `beh-item ${i.status}`, 'data-item': i.id, title: i.detail },
      h('span.beh-dot', { 'aria-label': i.status }),
      i.file ? h('button.link', { onclick: () => { void openFile(`${BEHAVIOUR_DIR}/${i.file}`); } }, t(i.label)) : h('span', t(i.label)),
      h('span.muted.small.grow', i.status === 'ok' ? ` ${i.detail}` : i.status === 'missing' ? ` ${t('missing')}` : ` ${t('incomplete')}`)))),
    h('div.ai-actions',
      h('button.tiny.primary#behaviourWrite', { disabled: !ready, title: 'The assistant reads the code and its docs and writes every part', onclick: () => { void ai.writeBehaviourDocs(); } }, icon('sparkle'), st.exists ? t('Rewrite with AI') : t('Write behaviour docs with AI')),
      st.exists && gaps.length ? h('button.tiny#behaviourFill', { disabled: !ready, title: gaps.map((g) => `${g.label}: ${g.detail}`).join('\n'), onclick: () => { void ai.writeBehaviourDocs(gaps); } }, icon('wand'), t('Fill gaps ({n})', { n: gaps.length })) : null));
}

/** The AI instruction files (AGENTS.md, CLAUDE.md, GEMINI.md, Copilot): is the Code Atlas block in each, and Update. With the setting on, it says the files are kept up to date automatically. */
async function aiContextCard(): Promise<HTMLElement> {
  const root = state.root!;
  let list: Awaited<ReturnType<typeof window.atlas.aiContextStatus>> = [];
  try { list = await window.atlas.aiContextStatus(root); } catch { list = []; }
  const word = { 'no-file': 'not in the repository', missing: 'no Code Atlas section', outdated: 'section out of date', current: 'up to date' } as const;
  const todo = list.some((f) => (f.file === 'AGENTS.md' && f.state !== 'current') || f.state === 'missing' || f.state === 'outdated');
  return h('div.card#aiContext',
    h('div.card-title', icon('sparkle'), t('AI context files')),
    h('div.small.muted', 'The instructions coding assistants read. The Code Atlas section tells them where the behaviour docs are, to read them before changing behaviour and to update them (and the inline docs and wiki) in the same change. Only that section is written; the rest of each file is kept.'),
    h('ul.plain-list.beh-list', ...list.map((f) => h('li.beh-item', { class: `beh-item ${f.state === 'current' ? 'ok' : f.state === 'no-file' ? 'none' : 'incomplete'}`, 'data-file': f.file },
      h('span.beh-dot'), f.state === 'no-file' ? h('span.mono', f.file) : h('button.link.mono', { onclick: () => { void openFile(f.file); } }, f.file), h('span.muted.small.grow', ` ${t(word[f.state])}`)))),
    state.settings && state.settings.aiContextAuto !== false
      ? h('div.small.muted#aiContextAuto', icon('check'), ` ${t('Kept up to date automatically when the repository opens.')} `, h('button.link', { onclick: () => { void actions.openSettings('docs'); } }, t('Change')), ' · ', h('button.link#aiContextWrite', { onclick: () => { void writeAiContext(); } }, t('Update now')))
      : h('div.ai-actions', h('button.tiny#aiContextWrite', { class: todo ? 'tiny primary' : 'tiny', onclick: () => { void writeAiContext(); } }, icon('edit'), t('Update AI context files'))));
}

/** Write the Code Atlas section into AGENTS.md (and the other instruction files that exist), after confirmation. */
export async function writeAiContext(): Promise<void> {
  if (!state.root || String(state.root).startsWith('workspace:')) { toast('Open a repository first', 'error'); return; }
  const list = await window.atlas.aiContextStatus(state.root);
  const will = list.filter((f) => f.state !== 'current' && (f.state !== 'no-file' || f.file === 'AGENTS.md')).map((f) => f.state === 'no-file' ? `create ${f.file}` : `update the Code Atlas section of ${f.file}`);
  if (!will.length) { toast('The AI context files are up to date'); return; }
  if (!window.confirm(`Write the Code Atlas section (behaviour docs and keeping docs in sync) into the repository:\n\n- ${will.join('\n- ')}\n\nThe rest of each file is kept.`)) return;
  try {
    const r = await window.atlas.aiContextWrite(state.root);
    toast(r.filter((x) => x.action !== 'unchanged').map((x) => `${x.action} ${x.file}`).join(', ') || 'Nothing to change');
    void renderView();
  } catch (e) { toast((e as Error).message, 'error'); }
}

/** Create the default wiki brief (Docs ▸ Wiki), unless there is one. */
export async function createBrief(): Promise<void> {
  if (!state.root || String(state.root).startsWith('workspace:')) { toast('Open a repository first', 'error'); return; }
  const done = await window.atlas.wikiBriefWrite(state.root, 'create');
  toast(done ? `Added ${BRIEF_FILE}` : `${BRIEF_FILE} already exists — opened it`);
  if (!done) void openFile(BRIEF_FILE);
  sub = 'wiki';
  void renderView();
}

/** Workspaces: linked repositories opened as one graph. */
async function workspacesSection(): Promise<HTMLElement> {
  const list = await window.atlas.listWorkspaces();
  const repo = !!state.root && !String(state.root).startsWith('workspace:');
  const item = (label: string, title: string, fn: () => unknown, disabled?: boolean) =>
    h('button.menu-item', { title, disabled: disabled ? true : null, onclick: () => { closeMenu(); void fn(); } }, label);
  return h('div.popup-menu#wikiMenu',
    h('div.small.muted', 'A workspace opens several repositories (each with a wiki) as one graph, with links between them, and lets the assistant search all their wikis.'),
    item('Link repositories…', 'Create a named workspace of repositories that have a wiki', () => run('link')),
    h('div.menu-head', 'Workspaces', h('span.muted.small', ' · linked repositories')),
    ...(list.length ? list.map((w) => h('div.menu-row',
      h('button.menu-item', { title: `Open the merged code graph\n${w.repos.join('\n')}`, onclick: () => { closeMenu(); void openWorkspace(w.name); } },
        `${w.name}`, h('span.muted.small', ` · ${plural(w.repos.length, 'repo')}${w.indexed ? '' : ' · not built'}${w.missing ? ` · ${w.missing} missing` : ''}`)),
      h('button.tiny', { title: 'Rebuild the merged graph (re-sync every repo)', onclick: () => { closeMenu(); void openWorkspace(w.name, true); } }, '⟳'),
      repo ? h('button.tiny', { title: 'Make this the active workspace for this repository', onclick: () => { closeMenu(); void workspaceCmd('use', w.name); } }, 'use') : null,
      h('button.tiny', { title: 'Remove this workspace (the repositories and their wikis stay)', onclick: () => { void unlink(w.name); } }, '×')))
      : [h('div.muted.small.menu-note', 'None yet. Generate each repository\'s wiki, then link them.')]),
    repo && list.length ? item('Clear active workspace', 'Stop using a workspace for this repository', () => workspaceCmd('clear')) : null);
}

/** Set, show or clear the active workspace of the open repository. */
async function workspaceCmd(sub: 'use' | 'current' | 'clear', name?: string): Promise<void> {
  if (!state.root) return;
  try {
    const r = await window.atlas.wikiWorkspace(state.root, sub, name);
    toast(r.output || (r.code ? 'That did not work' : 'done'), r.code ? 'error' : undefined);
  } catch (e) { toast((e as Error).message, 'error'); }
}

/** Remove a workspace after confirmation. */
async function unlink(name: string): Promise<void> {
  if (!window.confirm(`Remove the workspace "${name}"? The repositories and their wikis are not touched.`)) return;
  try { onWorkspacesChanged(await window.atlas.wikiUnlink(name)); toast(`Removed ${name}`); void renderView(); } catch (e) { toast((e as Error).message, 'error'); }
}

/** Link repositories: pick a name and at least two repositories that have a wiki. */
async function linkDialog(): Promise<void> {
  const cands = await window.atlas.wikiCandidates(state.root && !String(state.root).startsWith('workspace:') ? state.root : null);
  const list = h('div.link-list');
  const rows = new Map<string, HTMLInputElement>();
  const addRow = (c: { root: string; name: string; hasWiki: boolean }) => {
    if (rows.has(c.root)) return;
    const cb = h('input', { type: 'checkbox', disabled: c.hasWiki ? null : true }) as HTMLInputElement;
    rows.set(c.root, cb);
    list.appendChild(h('label', { title: c.root }, cb, h('span', c.name), h('span.muted.small', c.hasWiki ? c.root : 'no wiki yet — generate it first')));
  };
  cands.forEach(addRow);
  const name = h('input#linkName', { type: 'text', placeholder: 'Workspace name, e.g. Shop', spellcheck: 'false' }) as HTMLInputElement;
  const err = h('div.warn.small');
  err.hidden = true;
  const dlg = h('dialog.link-dlg#linkDialog',
    h('form', { method: 'dialog' },
      h('div.ask-body', h('h3', 'Link repositories'),
        h('div.small.muted', 'A workspace opens several repositories as one graph and lets the AI search all their wikis.'),
        name, list,
        h('div', h('button.tiny', { type: 'button', onclick: async () => {
          const picked = await window.atlas.chooseFolders();
          for (const p of picked) { const more = await window.atlas.wikiCandidates(p); more.filter((m) => m.root === p || p.startsWith(m.root)).forEach(addRow); if (!more.length) addRow({ root: p, name: p.split(/[\\/]/).pop() || p, hasWiki: false }); }
        } }, 'Add folders…')), err),
      h('div.ask-actions', h('button', { value: 'cancel', type: 'submit' }, 'Cancel'), h('button.primary#linkSave', { value: 'ok', type: 'submit' }, 'Link')))) as HTMLDialogElement;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  ($('form', dlg) as HTMLFormElement).addEventListener('submit', async (e) => {
    const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
    if (!submitter || submitter.value !== 'ok') return;
    e.preventDefault();
    const roots = [...rows].filter(([, cb]) => cb.checked).map(([r]) => r);
    try {
      const listNow = await window.atlas.wikiLink(name.value.trim(), roots);
      onWorkspacesChanged(listNow);
      toast(`Linked ${plural(roots.length, 'repository')} as ${name.value.trim()}`);
      dlg.close();
      void renderView();
    } catch (x) { err.hidden = false; err.textContent = (x as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  });
  dlg.showModal();
  name.focus();
}

/** Inspector: OpenWiki pages documenting `id` (its file, or files below a folder). */
export async function section(id: string): Promise<void> {
  const box = document.getElementById('wikiBox');
  const model = state.model;
  const n: IndexNode | undefined = model ? model.get(id) : undefined;
  if (!box || !n || !state.root) return;
  const rel = n.kind === 'repository' || n.kind === 'package' || n.kind === 'dir' ? n.id : n.path;
  if (rel == null) return;
  let pages: { page: string; title: string; summary?: string }[] = [];
  try { pages = await window.atlas.wikiPages(state.root, rel); } catch { pages = []; }
  if (state.selected !== id) return;
  box.textContent = '';
  if (!pages.length) return;
  const ul = h('ul.rel-list');
  for (const p of pages.slice(0, 12)) {
    ul.appendChild(h('li', { title: p.summary || p.page, onclick: () => { void openFile(p.page); } }, h('span.nm', p.title), h('span.where', p.page)));
  }
  box.appendChild(h('div.sec', h('h4', `Wiki · ${pages.length}`), ul));
}

/** Wire up the docs wiki view and its title-bar actions. */
export function init(hooks: { openWorkspace: typeof openWorkspace; onWorkspacesChanged: typeof onWorkspacesChanged }): void {
  workbench.setViewActions('wiki', () => [
    { icon: 'sparkle', title: 'Add inline docs to everything', run: () => { void ai.documentEverything(); } },
    { icon: 'chat', title: 'Ask the wiki…', run: () => { void run('chat'); } },
    { icon: 'link', title: 'Link repositories into a workspace…', run: () => { void run('link'); } },
    { icon: 'refresh', title: 'Refresh', run: () => { void renderView(); } },
  ]);
  openWorkspace = hooks.openWorkspace;
  onWorkspacesChanged = hooks.onWorkspacesChanged;

}
