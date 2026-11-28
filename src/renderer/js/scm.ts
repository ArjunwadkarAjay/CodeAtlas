/*
 * Code Atlas renderer — the Source Control view (VS Code-like, core git):
 * branch with ahead / behind and fetch / pull / push, a commit box, merge
 * conflicts, staged and unstaged changes with stage / unstage / discard,
 * side-by-side diffs, file history, and status letters in the explorer and
 * changed-line marks in the editor. Every operation runs in the main process
 * through the system git (src/main/git.ts); destructive ones ask first.
 */
import { $, h, toast, askText, errText, plural, short } from './util.js';
import { state } from './context.js';
import * as workbench from './workbench.js';
import { icon, iconButton } from './icons.js';
import * as dock from './dock.js';
import * as editor from './editor.js';
import type { GitStatusIpc, GitOpName } from '../../shared/ipc.js';

/** One changed file as git status reports it. */
type GitFile = GitStatusIpc['files'][number];
/** One commit in a log. */
interface Commit { sha: string; short: string; author: string; date: string; subject: string }

let st: GitStatusIpc | null = null;
let busy = false;
let history: { file: string; commits: Commit[] } | null = null;
let repoLog: Commit[] | null = null;
let observer: MutationObserver | null = null;

/** Run a git operation on the open repository. */
function op<T = unknown>(name: GitOpName, args?: Record<string, unknown>): Promise<T> {
  if (!state.root) return Promise.reject(new Error('Open a repository first'));
  return window.atlas.gitOp(state.root, null, name, args) as Promise<T>;
}

/** Run an operation with the busy state, then refresh; errors are shown. */
async function run(label: string, fn: () => Promise<unknown>, done?: string): Promise<boolean> {
  if (busy) return false;
  busy = true;
  setBusy(label);
  try { await fn(); if (done) toast(done); return true; }
  catch (e) { toast(errText(e), 'error', 9000); return false; }
  finally { busy = false; setBusy(''); await refresh(); }
}

/** Show what is running (hidden when nothing is). */
function setBusy(label: string): void { const el = document.getElementById('scmBusy'); if (el) { el.textContent = label ? `${label}…` : ''; el.hidden = !label; } }

/** Load the status, re-render, update the title-bar count, explorer letters and editor change marks. */
export async function refresh(): Promise<void> {
  if (!state.root || state.workspace) { st = null; render(); return; }
  try { st = await op<GitStatusIpc>('status'); } catch (e) { st = null; toast(errText(e), 'error'); }
  render();
  workbench.setViewBadge('scm', st && st.files.length ? String(st.files.length) : '');
  decorateExplorer();
  const cur = editor.currentPath();
  if (cur) void markLines(cur);
}

/** The status letter of a file for display. */
const letter = (f: GitFile, staged: boolean) => (f.untracked ? 'U' : f.conflict ? '!' : (staged ? f.index : f.work).replace('.', ''));
const LETTER_TITLE: Record<string, string> = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Untracked', '!': 'Merge conflict', T: 'Type changed' };

/** One change row: file icon, name and folder, hover actions (open, discard, stage / unstage) and the status letter. */
function row(f: GitFile, staged: boolean): HTMLElement {
  const l = letter(f, staged);
  const name = f.path.split('/').pop() || f.path;
  const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
  return h('li.scm-row', { 'data-path': f.path, 'data-staged': String(staged), title: `${f.path}${f.from ? ` (from ${f.from})` : ''} — ${LETTER_TITLE[l] || l}` },
    h('button.scm-name', { onclick: () => { void (f.untracked || l === 'D' ? dock.openFile(f.path) : diff(f.path, staged)); } }, icon('file'), h('span.scm-file', name), dir ? h('span.scm-dir', short(dir, 48)) : ''),
    h('span.scm-actions',
      iconButton('external', 'Open file', () => { void dock.openFile(f.path); }),
      staged
        ? iconButton('minus', 'Unstage', () => { void run('Unstaging', () => op('unstage', { paths: [f.path] })); }, { cls: 'scm-unstage' })
        : iconButton('undo', f.untracked ? 'Delete this new file' : 'Discard changes', () => { void discard([f]); }, { cls: 'scm-discard' }),
      ...(!staged ? [iconButton('plus', 'Stage', () => { void run('Staging', () => op('stage', { paths: [f.path] })); }, { cls: 'scm-stage' })] : [])),
    h(`span.scm-letter.l-${l === '!' ? 'C' : l}`, l));
}

/** Discard changes of files after confirmation (deleting new files). */
async function discard(files: GitFile[]): Promise<void> {
  const fresh = files.filter((f) => f.untracked || f.index === 'A');
  const msg = files.length === 1
    ? (fresh.length ? `Delete the new file ${files[0].path}? This cannot be undone.` : `Discard your changes to ${files[0].path}? This cannot be undone.`)
    : `Discard changes in ${plural(files.length, 'file')}${fresh.length ? ` and delete ${plural(fresh.length, 'new file')}` : ''}? This cannot be undone.`;
  if (!window.confirm(msg)) return;
  const ok = await run('Discarding', () => op('discard', { paths: files.map((f) => f.path) }));
  if (ok) for (const f of files) if (editor.textOf(f.path) != null && !editor.isDirty(f.path)) { /* reopened on next view */ }
}

/** Commit staged changes (or, when nothing is staged, everything after asking). Asks when the message does not fit the project's commit convention. */
export async function commit(): Promise<void> {
  if (!st) await refresh();
  if (!st || !st.repo) { toast('Not a git repository'); return; }
  const box = document.getElementById('scmMessage') as HTMLTextAreaElement | null;
  let msg = box ? box.value.trim() : '';
  if (!msg) { msg = (await askText('Commit message', { placeholder: 'Describe the change', ok: 'Commit' })) || ''; if (!msg) return; }
  // the project's commit-message convention (codeatlas/rules.yml, adopted from Discover): warn, never block
  try {
    const cm = state.root ? (await window.atlas.rulesList(state.root)).commitMessage : undefined;
    if (cm && !new RegExp(cm.pattern).test(msg.split('\n')[0]) && !window.confirm(`This project's commit messages follow "${cm.name || cm.pattern}"${cm.example ? `, e.g. "${cm.example}"` : ''}.\n\n"${msg.split('\n')[0]}" does not. Commit anyway?`)) return;
  } catch { /* no rules config: nothing to check */ }
  const staged = st.files.some((f) => f.staged);
  if (!staged) {
    if (!st.files.length) { toast('Nothing to commit'); return; }
    if (!window.confirm(`Nothing is staged. Stage all ${plural(st.files.length, 'change')} and commit them?`)) return;
  }
  if (editor.dirtyFiles().length && !window.confirm(`${plural(editor.dirtyFiles().length, 'file')} in the editor have unsaved changes that will not be part of this commit. Commit anyway?`)) return;
  const ok = await run('Committing', async () => { if (!staged) await op('stageAll'); const sha = await op<string>('commit', { message: msg }); toast(`Committed ${sha}`); });
  if (ok && box) box.value = '';
  repoLog = null;
}

/** Side-by-side diff of a file: HEAD ↔ working tree (or HEAD ↔ staged). */
export async function diff(rel: string, staged = false): Promise<void> {
  try {
    const left = await op<string>('show', { path: rel, rev: 'HEAD' });
    let right: string;
    if (staged) right = await op<string>('show', { path: rel, rev: ':' });
    else { const buf = editor.textOf(rel); right = buf != null ? buf : (await window.atlas.readSource(state.root!, rel)).text || ''; }
    await dock.compare(rel, left, right, 'HEAD', staged ? 'Staged' : editor.isDirty(rel) ? 'Working tree (unsaved)' : 'Working tree');
  } catch (e) { toast(errText(e), 'error'); }
}

/** Show the commits that changed a file (in the Source Control view). */
export async function fileHistory(rel: string): Promise<void> {
  try {
    const commits = await op<Commit[]>('log', { path: rel, limit: 100 });
    history = { file: rel, commits };
    showView();
    render();
  } catch (e) { toast(errText(e), 'error'); }
}

/** Diff of a file in one commit. */
async function commitDiff(sha: string, rel: string, label: string): Promise<void> {
  try { const r = await op<{ before: string; after: string }>('commitFile', { sha, path: rel }); await dock.compare(rel, r.before, r.after, `${sha.slice(0, 7)}^`, label); }
  catch (e) { toast(errText(e), 'error'); }
}

/** Switch branch (picker), or create one. */
export async function switchBranch(): Promise<void> {
  const name = await askText('Switch branch', { label: 'Branch name (local, or a remote one like origin/feature)', placeholder: 'main', ok: 'Switch' });
  if (!name) return;
  await checkout(name);
}
/** Switch to a branch (refused by git when local changes would be overwritten). */
async function checkout(name: string): Promise<void> {
  if (editor.dirtyFiles().length && !window.confirm('Some files in the editor have unsaved changes. Switch anyway? (They stay in the editor.)')) return;
  if (await run(`Switching to ${name}`, () => op('checkout', { name }), `On ${name}`)) await reindex();
}
/** Create a branch from HEAD and switch to it. */
export async function createBranch(): Promise<void> {
  const name = await askText('Create branch', { label: 'A new branch from the current commit; you switch to it.', placeholder: 'feature/my-change', ok: 'Create' });
  if (!name) return;
  if (await run(`Creating ${name}`, () => op('createBranch', { name }), `Created and switched to ${name}`)) await reindex();
}
/** Pull (fast-forward only), then re-index. */
export async function pull(): Promise<void> { if (await run('Pulling', () => op('pull'), 'Pulled')) await reindex(); }
/** Push the current branch. */
export async function push(): Promise<void> { await run('Pushing', () => op('push'), 'Pushed'); }
/** Fetch all remotes. */
export async function fetch(): Promise<void> { await run('Fetching', () => op('fetch'), 'Fetched'); }
/** Stage the file in the editor. */
export async function stageCurrent(): Promise<void> { const p = editor.currentPath(); if (!p) { toast('Open a file first'); return; } await run('Staging', () => op('stage', { paths: [p] }), `Staged ${p}`); }
/** Unstage the file in the editor. */
export async function unstageCurrent(): Promise<void> { const p = editor.currentPath(); if (!p) { toast('Open a file first'); return; } await run('Unstaging', () => op('unstage', { paths: [p] }), `Unstaged ${p}`); }
/** Discard the changes of the file in the editor (asks first). */
export async function discardCurrent(): Promise<void> {
  const p = editor.currentPath();
  if (!p) { toast('Open a file first'); return; }
  if (!st) await refresh();
  const f = st && st.files.find((x) => x.path === p);
  if (!f) { toast('No changes in this file'); return; }
  await discard([f]);
  await dock.revertFile(p, true);
}

/** Re-index after the working tree changed under us (branch switch, pull). */
async function reindex(): Promise<void> {
  const btn = document.getElementById('btnReindex') as HTMLButtonElement | null;
  if (btn && !btn.disabled) btn.click();
}

/** Show the Source Control view (set by app.ts). */
export let showView: () => void = () => undefined;
/** Set how to show the view. */
export function setShowView(fn: () => void): void { showView = fn; }

/** Status letters on explorer rows (and on folders that contain changes). */
function decorateExplorer(): void {
  const by = new Map<string, string>();
  const dirs = new Set<string>();
  for (const f of (st && st.files) || []) {
    by.set(f.path, f.untracked ? 'U' : f.conflict ? 'C' : (f.work !== '.' ? f.work : f.index));
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  for (const el of document.querySelectorAll<HTMLElement>('#explorer .row-item[data-path]')) {
    const p = el.dataset.path || '';
    const l = by.get(p);
    if (l) el.dataset.git = l; else delete el.dataset.git;
    el.classList.toggle('git-dir', dirs.has(p));
  }
}

/** Changed-line marks in the editor for a file. */
async function markLines(rel: string): Promise<void> {
  if (!st || !st.repo || !st.files.some((f) => f.path === rel)) { editor.setChangeMarks(rel, []); return; }
  try { editor.setChangeMarks(rel, await op<{ line: number; end: number; kind: 'added' | 'modified' | 'deleted' }[]>('lineMarks', { path: rel })); } catch { /* not tracked */ }
}

/** Render the view: branch with sync actions, commit box, changes with hover actions, history. */
export function render(): void {
  const host = $('#scmView');
  if (!host) return;
  host.textContent = '';
  host.appendChild(h('p.view-intro.small', 'Your git changes: stage, commit, switch branches and sync, like VS Code. It uses the git on your computer and its credentials.'));
  /** An empty state with an icon and a sentence. */
  const note = (t: string) => host.appendChild(h('div.empty-state', icon('info'), h('span', t)));
  if (!state.root) { note('Open a repository to see its changes.'); return; }
  if (state.workspace) { note('Open a single repository to use source control (workspaces span several).'); return; }
  if (!st) { note('Loading…'); return; }
  if (!st.repo) { note('This folder is not a git repository.'); return; }
  const s = st;
  host.appendChild(h('div.scm-branch',
    h('button.scm-branch-btn#scmBranch', { title: 'Switch or create a branch', onclick: () => { void branchMenu(); } }, icon('branch'), h('b', s.detached ? 'detached HEAD' : s.branch || '(no branch)'), icon('chevron-down', 'caret')),
    s.upstream ? h('span.scm-sync', { title: `Tracking ${s.upstream}: ${s.ahead} to push, ${s.behind} to pull` }, icon('arrow-up'), String(s.ahead), icon('arrow-down'), String(s.behind)) : h('span.muted.small', 'no upstream'),
    h('span.grow'),
    iconButton('arrow-down', 'Pull (fast-forward only)', () => { void pull(); }, { id: 'scmPull' }),
    iconButton('arrow-up', s.upstream ? `Push to ${s.upstream}` : 'Push and set the upstream', () => { void push(); }, { id: 'scmPush' }),
    iconButton('sync', 'Fetch all remotes', () => { void fetch(); }, { id: 'scmFetch' })));
  host.appendChild(h('div.scm-busy.small#scmBusy', { hidden: true }));
  const ta = h('textarea#scmMessage', { rows: 3, placeholder: `Message (${navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}+Enter to commit)`, spellcheck: 'true' }) as HTMLTextAreaElement;
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void commit(); } });
  const staged = s.files.filter((f) => f.staged && !f.conflict);
  const changes = s.files.filter((f) => f.unstaged && !f.conflict);
  const conflicts = s.files.filter((f) => f.conflict);
  host.appendChild(h('div.scm-commit', ta, h('button.primary#scmCommit', { disabled: !s.files.length, onclick: () => { void commit(); } }, icon('check2'), staged.length ? `Commit ${plural(staged.length, 'staged file')}` : 'Commit all')));
  if (!s.files.length) host.appendChild(h('div.empty-state', icon('check2'), h('span', 'No changes. The working tree matches the last commit.')));
  if (conflicts.length) host.appendChild(group('Merge conflicts', conflicts, false, h('span.small.muted', 'Resolve in the editor, then stage.')));
  if (staged.length) host.appendChild(group('Staged changes', staged, true, iconButton('minus', 'Unstage all', () => { void run('Unstaging', () => op('unstageAll')); }, { id: 'scmUnstageAll' })));
  if (changes.length) host.appendChild(group('Changes', changes, false,
    iconButton('undo', 'Discard all changes', () => { void discard(changes); }, { id: 'scmDiscardAll' }),
    iconButton('plus', 'Stage all', () => { void run('Staging', () => op('stageAll')); }, { id: 'scmStageAll' })));
  if (history) {
    const hist = history;
    host.appendChild(h('details.scm-group#scmHistory', { open: true }, h('summary', icon('chevron-right', 'twisty'), h('span.scm-gtitle', `History · ${hist.file.split('/').pop()}`), h('span.count', String(hist.commits.length)), h('span.scm-gactions', iconButton('x', 'Close the history', () => { history = null; render(); }))),
      hist.commits.length ? h('ul.scm-log', ...hist.commits.map((c) => h('li', { title: `${c.sha}\n${c.author} · ${c.date}` }, icon('commit'), h('div', h('button.link', { onclick: () => { void commitDiff(c.sha, hist.file, c.short); } }, c.subject), h('div.muted.small', `${c.short} · ${c.author} · ${c.date.slice(0, 10)}`)))))
        : h('p.muted.small', 'No commits touch this file yet.')));
  }
  const logBox = h('details.scm-group#scmLog', { ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open && !repoLog) void loadLog(); } }, h('summary', icon('chevron-right', 'twisty'), h('span.scm-gtitle', 'Recent commits')));
  if (repoLog) logBox.appendChild(h('ul.scm-log', ...repoLog.map((c) => h('li', { title: `${c.sha}\n${c.author} · ${c.date}` }, icon('commit'), h('div', h('div.scm-subj', c.subject), h('div.muted.small', `${c.short} · ${c.author} · ${c.date.slice(0, 10)}`))))));
  host.appendChild(logBox);
}

/** Load the repository log. */
async function loadLog(): Promise<void> { try { repoLog = await op<Commit[]>('log', { limit: 30 }); } catch (e) { toast(errText(e), 'error'); repoLog = []; } render(); const d = document.getElementById('scmLog') as HTMLDetailsElement | null; if (d) d.open = true; }

/** A collapsible group of change rows with its count and group actions. */
function group(title: string, files: GitFile[], staged: boolean, ...actions: (HTMLElement | null)[]): HTMLElement {
  return h('details.scm-group', { open: true, 'data-group': staged ? 'staged' : title === 'Changes' ? 'changes' : 'conflicts' },
    h('summary', icon('chevron-right', 'twisty'), h('span.scm-gtitle', title), h('span.count', String(files.length)), h('span.scm-gactions', ...actions)),
    h('ul.scm-rows', ...files.map((f) => row(f, staged))));
}

/** Branch picker: local branches, remote branches, create. */
async function branchMenu(): Promise<void> {
  let list: { name: string; current: boolean; remote: boolean }[] = [];
  try { list = await op('branches'); } catch (e) { toast(errText(e), 'error'); return; }
  const dlg = h('dialog.ask-text#branchDialog',
    h('div.ask-body', h('h3', 'Switch branch'),
      h('button.tiny.primary#branchCreate', { onclick: () => { dlg.close(); void createBranch(); } }, '+ Create branch…'),
      h('div.small.muted', 'Local'),
      h('ul.scm-branches', ...list.filter((b) => !b.remote).map((b) => h('li', h('button.link', { 'data-branch': b.name, disabled: b.current, onclick: () => { dlg.close(); void checkout(b.name); } }, b.current ? `● ${b.name}` : b.name)))),
      list.some((b) => b.remote) ? h('div.small.muted', 'Remote') : null,
      h('ul.scm-branches', ...list.filter((b) => b.remote).map((b) => h('li', h('button.link', { 'data-branch': b.name, onclick: () => { dlg.close(); void checkout(b.name); } }, b.name))))),
    h('div.ask-actions', h('button', { onclick: () => dlg.close() }, 'Cancel'))) as HTMLDialogElement;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

/** Wire hooks: title-bar actions, editor marks, explorer letters, refresh on save and focus. */
export function init(): void {
  workbench.setViewActions('scm', () => (st && st.repo ? [
    { icon: 'check2', title: 'Commit (Ctrl/Cmd+Enter in the message)', id: 'scmCommitTop', run: () => { void commit(); } },
    { icon: 'refresh', title: 'Refresh', id: 'scmRefresh', run: () => { void refresh(); } },
  ] : [{ icon: 'refresh', title: 'Refresh', id: 'scmRefresh', run: () => { void refresh(); } }]));
  dock.fileHooks.opened = (rel) => { void markLines(rel); };
  dock.fileHooks.compareWithHead = (rel) => { void diff(rel); };
  dock.fileHooks.history = (rel) => { void fileHistory(rel); };
  const prevSaved = dock.fileHooks.saved;
  dock.fileHooks.saved = (rel) => { prevSaved(rel); void refresh(); };
  window.addEventListener('focus', () => { if (state.root) void refresh(); });
  const ex = document.getElementById('explorer');
  if (ex && !observer) { observer = new MutationObserver(() => decorateExplorer()); observer.observe(ex, { childList: true, subtree: true }); }
}

/** Test hook. */
export const _test = { status: () => st };
