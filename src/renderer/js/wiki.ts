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

/** Opens a workspace (set at startup). */
let openWorkspace: (name: string, sync?: boolean) => Promise<void> = async () => undefined;
/** Called when the workspace list changes (set at startup). */
let onWorkspacesChanged: (list: WorkspaceSummary[]) => void = () => undefined;

/** Run an OpenWiki command in a terminal tab. */
export async function run(action: WikiAction, arg?: string): Promise<void> {
  if (action !== 'link' && !state.root) { toast('Open a repository first', 'error'); return; }
  const status = await window.atlas.openwikiStatus();
  if (!status.available) { toast(status.error || 'The docs wiki is not available', 'error'); return; }
  const s = state.settings;
  if ((action === 'init' || action === 'update' || action === 'chat') && !s.aiProvider) {
    toast('Using the AI configuration already on this computer. Set a provider and token in Settings ▸ AI assistant to use them here.');
  }
  await runInTerminal(() => window.atlas.wikiRun(state.root, action, arg), (code) => { void after(action, code); });
}

/** Follow up a finished wiki command. */
async function after(action: WikiAction, code: number | null): Promise<void> {
  if (action === 'link') {
    const list = await window.atlas.listWorkspaces();
    onWorkspacesChanged(list);
    void renderView();
    toast(list.length ? `${plural(list.length, 'workspace')} — open one from Wiki ▾` : 'No workspaces yet');
  } else if ((action === 'init' || action === 'update') && code === 0) {
    toast('Wiki updated — the inspector now lists pages per node');
    if (state.selected) void section(state.selected);
  }
}

/** Items re-render the view after acting (it stays open in the side bar). */
function closeMenu(): void { setTimeout(() => { if (document.getElementById('wikiMenu')) void renderView(); }, 300); }

/** Render the OpenWiki view into the side bar. */
export async function renderView(): Promise<void> {
  const host = document.getElementById('wikiView');
  if (!host) return;
  const [status, list] = await Promise.all([window.atlas.openwikiStatus(), window.atlas.listWorkspaces()]);
  const item = (label: string, title: string, fn: () => unknown, disabled?: boolean) =>
    h('button.menu-item', { title, disabled: disabled ? true : null, onclick: () => { closeMenu(); void fn(); } }, label);
  const repo = !!state.root && !String(state.root).startsWith('workspace:');
  const menu = h('div.popup-menu#wikiMenu',
    h('div.menu-head', 'Docs wiki', h('span.muted.small', status.available ? ' · ready' : ' · unavailable')),
    status.available ? null : h('div.warn', status.error || ''),
    item('Generate wiki', 'Write documentation pages for this repository', () => run('init'), !repo || !status.available),
    item('Update wiki', 'Refresh the pages whose source files changed', () => run('update'), !repo || !status.available),
    item('Ask the wiki…', 'Ask questions about this repository in a terminal chat', () => run('chat'), !repo || !status.available),
    item('Browse as a site', 'Open the wiki as a browsable site', () => run('visualize'), !repo || !status.available),
    h('div.menu-sep'),
    item('Link repositories…', 'Create or edit named workspaces of repositories', () => run('link'), !status.available),
    h('div.menu-head', 'Workspaces', h('span.muted.small', ' · linked repositories')),
    ...(list.length ? list.map((w) => h('div.menu-row',
      h('button.menu-item', { title: `Open the merged code graph\n${w.repos.join('\n')}`, onclick: () => { closeMenu(); void openWorkspace(w.name); } },
        `${w.name}`, h('span.muted.small', ` · ${plural(w.repos.length, 'repo')}${w.indexed ? '' : ' · not built'}${w.missing ? ` · ${w.missing} missing` : ''}`)),
      h('button.tiny', { title: 'Rebuild the merged graph (re-sync every repo)', onclick: () => { closeMenu(); void openWorkspace(w.name, true); } }, '⟳'),
      repo ? h('button.tiny', { title: 'Make this the active workspace for this repository', onclick: () => { closeMenu(); void useWorkspace(w.name); } }, 'use') : null))
      : [h('div.muted.small.menu-note', 'None yet. Generate each repository\'s wiki, then link them.')]),
    repo && list.length ? item('Clear active workspace', 'Stop using a workspace for this repository', () => workspaceCmd('clear')) : null,
    h('div.menu-sep'),
    h('div.menu-row', h('span.small', 'Share with coding tools '),
      ...HOSTS.slice(0, 5).map((host) => h('button.tiny', { title: `Share the docs wiki with ${host}`, disabled: status.available ? null : true, onclick: () => { closeMenu(); void run('integrations', host); } }, host))),
  );
  host.textContent = '';
  host.appendChild(menu);
}

/** Run a workspace command (use, current, clear). */
async function workspaceCmd(sub: 'use' | 'current' | 'clear', name?: string): Promise<void> {
  if (!state.root) return;
  try {
    const r = await window.atlas.wikiWorkspace(state.root, sub, name);
    toast(r.output || (r.code ? 'The wiki command failed' : 'done'), r.code ? 'error' : undefined);
  } catch (e) { toast((e as Error).message, 'error'); }
}
/** Use a workspace for this repository. */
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

/** Wire up the docs wiki view. */
export function init(hooks: { openWorkspace: typeof openWorkspace; onWorkspacesChanged: typeof onWorkspacesChanged }): void {
  openWorkspace = hooks.openWorkspace;
  onWorkspacesChanged = hooks.onWorkspacesChanged;

}
