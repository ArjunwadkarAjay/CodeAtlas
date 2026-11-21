/*
 * Code Atlas renderer — OpenWiki (LangChain's `openwiki` CLI) integration.
 *
 *   Wiki ▾ menu   generate / update / ask / visualize the repository wiki,
 *                 link repositories into workspaces (`openwiki link`),
 *                 choose the active workspace, install agent integrations
 *   Inspector     "Wiki" section: OpenWiki pages whose sources cite the node
 *
 * Interactive commands run in a terminal tab of the dock (the CLI's own
 * prompts and TUI); the AI token is injected by the main process only.
 */
import { $, h, plural, toast } from './util.js';
import { state } from './context.js';
import { runInTerminal, openFile } from './dock.js';
import type { IndexNode } from '../../shared/types.js';
import type { WikiAction, WorkspaceSummary } from '../../shared/ipc.js';

const HOSTS = ['claude', 'codex', 'cursor', 'opencode', 'copilot', 'kiro', 'omp', 'antigravity', 'bob'];

let openWorkspace: (name: string, sync?: boolean) => Promise<void> = async () => undefined;
let onWorkspacesChanged: (list: WorkspaceSummary[]) => void = () => undefined;

/** Run an OpenWiki command in a terminal tab. */
export async function run(action: WikiAction, arg?: string): Promise<void> {
  if (action !== 'link' && !state.root) { toast('Open a repository first', 'error'); return; }
  const status = await window.atlas.openwikiStatus();
  if (!status.available) { toast(status.error || 'OpenWiki is not available', 'error'); return; }
  const s = state.settings;
  if ((action === 'init' || action === 'update' || action === 'chat') && !s.aiProvider) {
    toast('Using OpenWiki\'s own provider config (~/.openwiki). Set a provider and token in Settings to use them here.');
  }
  await runInTerminal(() => window.atlas.wikiRun(state.root, action, arg), (code) => { void after(action, code); });
}

async function after(action: WikiAction, code: number | null): Promise<void> {
  if (action === 'link') {
    const list = await window.atlas.listWorkspaces();
    onWorkspacesChanged(list);
    toast(list.length ? `${plural(list.length, 'OpenWiki workspace')} — open one from Wiki ▾` : 'No OpenWiki workspaces yet');
  } else if ((action === 'init' || action === 'update') && code === 0) {
    toast('Wiki updated — the inspector now lists pages per node');
    if (state.selected) void section(state.selected);
  }
}

function closeMenu(): void { const m = document.getElementById('wikiMenu'); if (m) m.remove(); }

async function showMenu(anchor: HTMLElement): Promise<void> {
  if (document.getElementById('wikiMenu')) { closeMenu(); return; }
  const [status, list] = await Promise.all([window.atlas.openwikiStatus(), window.atlas.listWorkspaces()]);
  const item = (label: string, title: string, fn: () => unknown, disabled?: boolean) =>
    h('button.menu-item', { title, disabled: disabled ? true : null, onclick: () => { closeMenu(); void fn(); } }, label);
  const repo = !!state.root && !String(state.root).startsWith('workspace:');
  const menu = h('div.popup-menu#wikiMenu',
    h('div.menu-head', 'OpenWiki', h('span.muted.small', status.available ? ` · ${status.via}${status.node ? ' · node ' + status.node : ''}` : ' · unavailable')),
    status.available ? null : h('div.warn', status.error || ''),
    item('Generate wiki (--init)', 'openwiki --init in this repository (writes openwiki/)', () => run('init'), !repo || !status.available),
    item('Update wiki (--update)', 'openwiki --update: refresh pages whose sources changed', () => run('update'), !repo || !status.available),
    item('Ask the wiki…', 'openwiki interactive chat in this repository', () => run('chat'), !repo || !status.available),
    item('Visualize', 'openwiki visualize: graph + reader in the browser', () => run('visualize'), !repo || !status.available),
    h('div.menu-sep'),
    item('Link repositories… (openwiki link)', 'Create or edit named workspaces of repositories with OpenWiki\'s manager', () => run('link'), !status.available),
    h('div.menu-head', 'Workspaces', h('span.muted.small', ` · ${status.configDir}`)),
    ...(list.length ? list.map((w) => h('div.menu-row',
      h('button.menu-item', { title: `Open the merged code graph\n${w.repos.join('\n')}`, onclick: () => { closeMenu(); void openWorkspace(w.name); } },
        `${w.name}`, h('span.muted.small', ` · ${plural(w.repos.length, 'repo')}${w.indexed ? '' : ' · not built'}${w.missing ? ` · ${w.missing} missing` : ''}`)),
      h('button.tiny', { title: 'Rebuild the merged graph (re-sync every repo)', onclick: () => { closeMenu(); void openWorkspace(w.name, true); } }, '⟳'),
      repo ? h('button.tiny', { title: 'openwiki workspace use — make this the active workspace for this repository', onclick: () => { closeMenu(); void useWorkspace(w.name); } }, 'use') : null))
      : [h('div.muted.small.menu-note', 'None yet. Generate each repository\'s wiki, then link them.')]),
    repo && list.length ? item('Clear active workspace', 'openwiki workspace clear', () => workspaceCmd('clear')) : null,
    h('div.menu-sep'),
    h('div.menu-row', h('span.small', 'Agent integration '),
      ...HOSTS.slice(0, 5).map((host) => h('button.tiny', { title: `openwiki integrations install ${host}`, disabled: status.available ? null : true, onclick: () => { closeMenu(); void run('integrations', host); } }, host))),
  );
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${r.bottom + 4}px`;
  menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
  document.body.appendChild(menu);
  setTimeout(() => document.addEventListener('mousedown', function off(e) {
    if (!menu.contains(e.target as Node) && e.target !== anchor) { closeMenu(); document.removeEventListener('mousedown', off); }
  }), 0);
}

async function workspaceCmd(sub: 'use' | 'current' | 'clear', name?: string): Promise<void> {
  if (!state.root) return;
  try {
    const r = await window.atlas.wikiWorkspace(state.root, sub, name);
    toast(r.output || (r.code ? 'openwiki failed' : 'done'), r.code ? 'error' : undefined);
  } catch (e) { toast((e as Error).message, 'error'); }
}
const useWorkspace = (name: string) => workspaceCmd('use', name);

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

export function init(hooks: { openWorkspace: typeof openWorkspace; onWorkspacesChanged: typeof onWorkspacesChanged }): void {
  openWorkspace = hooks.openWorkspace;
  onWorkspacesChanged = hooks.onWorkspacesChanged;
  const btn = $('#btnWiki');
  btn.onclick = () => { void showMenu(btn); };
}
