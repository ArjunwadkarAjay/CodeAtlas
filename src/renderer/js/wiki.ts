/*
 * Code Atlas renderer — the docs wiki (OpenWiki format, in openwiki/ of each repository).
 *
 *   Generate / Update   the selected AI engine writes the pages through OpenWiki's own
 *                       tools (page-job lifecycle, claims, indexes) — no OpenWiki model or key
 *   Ask the wiki        the AI engine searches and reads the wiki, then checks the code
 *   Browse as a site    the only action that runs the OpenWiki program (`visualize`)
 *   Workspaces          linked repositories, kept in the wiki registry by the app
 *   Inspector           "Wiki" section: pages whose sources cite the node
 */
import { $, h, plural, toast } from './util.js';
import { state, actions, aiReady } from './context.js';
import { runInTerminal, openFile } from './dock.js';
import * as ai from './ai.js';
import type { IndexNode } from '../../shared/types.js';
import type { WikiAction, WorkspaceSummary } from '../../shared/ipc.js';

/** Opens a workspace graph (set at startup). */
let openWorkspace: (name: string, sync?: boolean) => Promise<void> = async () => undefined;
/** Called when the workspace list changes (set at startup). */
let onWorkspacesChanged: (list: WorkspaceSummary[]) => void = () => undefined;

/** Run a wiki action: generate / update / ask on the AI engine, browse with the wiki program, link in the app. */
export async function run(action: WikiAction, arg?: string): Promise<void> {
  void arg;
  if (action === 'link') { await linkDialog(); return; }
  if (!state.root || String(state.root).startsWith('workspace:')) { toast('Open a repository first', 'error'); return; }
  if (action === 'init' || action === 'update') { ai.generateWiki(action); return; }
  if (action === 'chat') { await ai.askWiki(); return; }
  if (action === 'visualize') {
    const status = await window.atlas.openwikiStatus();
    if (!status.available) { toast(status.error || 'The wiki site viewer is not available', 'error'); return; }
    await runInTerminal(() => window.atlas.wikiRun(state.root, 'visualize'), () => undefined);
  }
}

/** Items re-render the view after acting (it stays open in the side bar). */
function closeMenu(): void { setTimeout(() => { if (document.getElementById('wikiMenu')) void renderView(); }, 300); }

/** Render the docs wiki view into the side bar. */
export async function renderView(): Promise<void> {
  const host = document.getElementById('wikiView');
  if (!host) return;
  const list = await window.atlas.listWorkspaces();
  const item = (label: string, title: string, fn: () => unknown, disabled?: boolean) =>
    h('button.menu-item', { title, disabled: disabled ? true : null, onclick: () => { closeMenu(); void fn(); } }, label);
  const repo = !!state.root && !String(state.root).startsWith('workspace:');
  const ready = aiReady();
  const menu = h('div.popup-menu#wikiMenu',
    h('div.menu-head', 'Docs wiki', h('span.muted.small', ready ? ' · written by the AI assistant' : ' · needs the AI assistant')),
    ready ? null : h('div.menu-note.small', 'Generating and asking use the AI engine from Settings. ', h('button.link', { onclick: () => { void actions.openSettings('ai'); } }, 'Set up AI')),
    item('Generate wiki', 'Write the wiki pages for this repository with the AI assistant', () => run('init'), !repo || !ready),
    item('Update wiki', 'Refresh the pages whose sources changed', () => run('update'), !repo || !ready),
    item('Ask the wiki…', 'Answer a question from the wiki, checked against the code', () => run('chat'), !repo || !ready),
    item('Browse as a site', 'Open the wiki as a browsable site', () => run('visualize'), !repo),
    h('div.menu-sep'),
    item('Link repositories…', 'Create a named workspace of repositories that have a wiki', () => run('link')),
    h('div.menu-head', 'Workspaces', h('span.muted.small', ' · linked repositories')),
    ...(list.length ? list.map((w) => h('div.menu-row',
      h('button.menu-item', { title: `Open the merged code graph\n${w.repos.join('\n')}`, onclick: () => { closeMenu(); void openWorkspace(w.name); } },
        `${w.name}`, h('span.muted.small', ` · ${plural(w.repos.length, 'repo')}${w.indexed ? '' : ' · not built'}${w.missing ? ` · ${w.missing} missing` : ''}`)),
      h('button.tiny', { title: 'Rebuild the merged graph (re-sync every repo)', onclick: () => { closeMenu(); void openWorkspace(w.name, true); } }, '⟳'),
      repo ? h('button.tiny', { title: 'Make this the active workspace for this repository', onclick: () => { closeMenu(); void workspaceCmd('use', w.name); } }, 'use') : null,
      h('button.tiny', { title: 'Remove this workspace (the repositories and their wikis stay)', onclick: () => { void unlink(w.name); } }, '×')))
      : [h('div.muted.small.menu-note', 'None yet. Generate each repository\'s wiki, then link them.')]),
    repo && list.length ? item('Clear active workspace', 'Stop using a workspace for this repository', () => workspaceCmd('clear')) : null,
  );
  host.textContent = '';
  host.appendChild(menu);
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

/** Wire up the docs wiki view. */
export function init(hooks: { openWorkspace: typeof openWorkspace; onWorkspacesChanged: typeof onWorkspacesChanged }): void {
  openWorkspace = hooks.openWorkspace;
  onWorkspacesChanged = hooks.onWorkspacesChanged;

}
