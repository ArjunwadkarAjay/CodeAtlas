/*
 * Per-repository Code Atlas store and sync.
 *
 *   <repo>/codeatlas/                 committed: the generated wiki
 *     index.md quickstart.md services.md log.md code/**.md
 *     .page-manifest.json .last-update.json .gitignore
 *     .cache/index.json               ignored: the code graph (codeatlas.index/v1)
 *     .state.json                     ignored: fingerprint of the last indexed tree
 *
 * `sync` is incremental: when the git HEAD + working tree status (or, without
 * git, file mtimes/sizes) are unchanged since the last run, it does no work
 * except refreshing .last-update.json — like OpenWiki's no-op update.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { indexFolder, type WorkspaceMode } from './indexer/workspace.js';
import type { Progress } from './indexer/project.js';
import { buildPages, renderPages, type PageManifest } from './wiki/generate.js';
import { appVersion } from './paths.js';
import type { CodeAtlasIndex } from '../shared/types.js';

export const DIR = 'codeatlas';
export const GENERATOR = `code-atlas/${appVersion()}`;
const SKIP = new Set(['node_modules', '.git', DIR, 'dist', 'build', 'out', 'target', '.venv', 'venv', '__pycache__', '.next', 'coverage', 'vendor', '.gradle', 'DerivedData', 'Pods']);

export interface StorePaths { dir: string; cacheDir: string; index: string; state: string; manifest: string; lastUpdate: string; log: string; gitignore: string }

export function paths(root: string): StorePaths {
  const dir = path.join(root, DIR);
  return {
    dir,
    cacheDir: path.join(dir, '.cache'),
    index: path.join(dir, '.cache', 'index.json'),
    state: path.join(dir, '.state.json'),
    manifest: path.join(dir, '.page-manifest.json'),
    lastUpdate: path.join(dir, '.last-update.json'),
    log: path.join(dir, 'log.md'),
    gitignore: path.join(dir, '.gitignore'),
  };
}

export function readJSON<T>(f: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return fallback; }
}
export function writeJSON(f: string, data: unknown, pretty?: boolean): void {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data, null, pretty ? 2 : 0) + (pretty ? '\n' : ''));
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? null : String(out))));
}

export interface Fingerprint { value: string; rev: string | null; vcs: 'git' | 'files' }

/** Content fingerprint of the working tree (excluding the codeatlas/ folder). */
export async function fingerprint(root: string): Promise<Fingerprint> {
  const head = await git(root, ['rev-parse', 'HEAD']);
  const h = crypto.createHash('sha1');
  if (head) {
    h.update(head);
    // Our own outputs (wiki folder, agent pointer files) must not count as changes.
    const status = (await git(root, ['status', '--porcelain', '--untracked-files=all', '--', '.',
      `:(exclude)${DIR}`, ':(exclude)AGENTS.md', ':(exclude)CLAUDE.md'])) || '';
    h.update(status);
    // Porcelain paths are relative to the repository top level, which may be above `root`.
    const top = ((await git(root, ['rev-parse', '--show-toplevel'])) || root).trim();
    // Modified files: include their mtimes so repeated edits re-trigger.
    for (const line of status.split('\n')) {
      const f = line.slice(3).trim().replace(/^"|"$/g, '').split(' -> ').pop();
      if (!f) continue;
      try { const st = fs.statSync(path.join(top, f)); h.update(`${f}:${st.mtimeMs}:${st.size}`); } catch { h.update(`${f}:gone`); }
    }
    return { value: h.digest('hex'), rev: head.trim().slice(0, 7), vcs: 'git' };
  }
  let count = 0;
  const walk = (dir: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (SKIP.has(e.name) || (e.name.startsWith('.') && e.isDirectory())) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && count++ < 200000) { const st = fs.statSync(p); h.update(`${path.relative(root, p)}:${st.mtimeMs}:${st.size}\n`); }
    }
  };
  walk(root);
  return { value: h.digest('hex'), rev: null, vcs: 'files' };
}

/** Load a repo's stored index (meta.root re-anchored to the repo). */
export function loadIndex(root: string): CodeAtlasIndex | null {
  const idx = readJSON<CodeAtlasIndex | null>(paths(root).index, null);
  if (!idx) return null;
  idx.meta = idx.meta || {};
  idx.meta.root = path.resolve(root);
  return idx;
}

// ------------------------------------------------------------ agents pointer

const START = '<!-- CODEATLAS:START -->';
const END = '<!-- CODEATLAS:END -->';

export function agentsBlock(index: CodeAtlasIndex | null): string {
  const multi = !!(index && index.meta.workspace && index.meta.workspace.mode === 'multi');
  return [
    START,
    '## Code Atlas wiki (generated — do not edit inside this block)',
    '',
    `This repository has a generated code wiki in \`${DIR}/\`, rebuilt from the ast-grep code graph by \`codeatlas sync\`.`,
    '',
    `- Start with \`${DIR}/quickstart.md\`, then \`${DIR}/index.md\`. Per-directory pages are in \`${DIR}/code/\`.`,
    '- Each symbol section cites `repo://path#Lstart-Lend` and lists its callers, callees, tests and routes.',
    `- Cross-service links (HTTP routes, message topics, package dependencies): \`${DIR}/services.md\`${multi ? ' (this folder is indexed as a workspace of separately built projects)' : ''}.`,
    '- Search code and docs, across the linked workspace if any: `codeatlas search "<query>"`. Read a symbol: `codeatlas read <id>`.',
    '- Before changing a symbol, check its blast radius: `codeatlas impact <symbol>` (lists affected tests).',
    '- MCP: `codeatlas mcp` exposes `codeatlas_search`, `codeatlas_read`, `codeatlas_impact`, `codeatlas_list_workspaces`.',
    '- Propose larger changes as a `codeatlas.proposal/v1` JSON file so they can be reviewed on the graph.',
    END,
  ].join('\n');
}

export type AgentsMode = 'auto' | 'always' | 'existing' | 'never';

/**
 * Insert / refresh the pointer block. AGENTS.md is created when missing
 * (modes "auto" / "always"); CLAUDE.md is only refreshed when it exists.
 */
export function updateAgentFiles(root: string, index: CodeAtlasIndex | null, mode: AgentsMode = 'auto'): string[] {
  if (mode === 'never') return [];
  const changed: string[] = [];
  const block = agentsBlock(index);
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const f = path.join(root, name);
    let text: string | null = null;
    try { text = fs.readFileSync(f, 'utf8'); } catch { text = null; }
    if (text == null) {
      if (name === 'CLAUDE.md' || mode === 'existing') continue;
      text = '';
    }
    const a = text.indexOf(START), b = text.indexOf(END);
    const next = a >= 0 && b > a
      ? text.slice(0, a) + block + text.slice(b + END.length)
      : (text.trimEnd() ? text.trimEnd() + '\n\n' : '') + block + '\n';
    if (next !== text) { fs.writeFileSync(f, next); changed.push(name); }
  }
  return changed;
}

// ------------------------------------------------------------ wiki

export interface WikiWriteResult { written: string[]; removed: string[]; total: number }

/** Write wiki pages for an index into `dir`; only changed pages are rewritten. */
export function writeWiki(dir: string, index: CodeAtlasIndex, now?: string): WikiWriteResult {
  fs.mkdirSync(dir, { recursive: true });
  const manifestFile = path.join(dir, '.page-manifest.json');
  const prev = readJSON<Partial<PageManifest>>(manifestFile, { pages: {} });
  const { files, manifest } = renderPages(buildPages(index), prev, { now: now || new Date().toISOString(), generator: GENERATOR });
  const written: string[] = [], removed: string[] = [];
  for (const [rel, text] of files) {
    const f = path.join(dir, rel);
    let cur: string | null = null;
    try { cur = fs.readFileSync(f, 'utf8'); } catch { cur = null; }
    if (cur !== text) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, text);
      written.push(rel);
    }
  }
  for (const rel of Object.keys(prev.pages || {})) {
    if (files.has(rel)) continue;
    try { fs.unlinkSync(path.join(dir, rel)); removed.push(rel); } catch { /* already gone */ }
  }
  writeJSON(manifestFile, manifest, true);
  return { written, removed, total: files.size };
}

function appendLog(file: string, entry: string): void {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch {
    text = '---\ntype: "log"\ntitle: "Sync log"\n---\n# Sync log\n\nNewest first. Written by `codeatlas sync`.\n';
  }
  const i = text.indexOf('\n## ');
  const head = i >= 0 ? text.slice(0, i) : text.trimEnd() + '\n';
  const entries = (i >= 0 ? text.slice(i) : '').split(/\n(?=## )/).map((s) => s.trim()).filter(Boolean).slice(0, 199);
  fs.writeFileSync(file, head.trimEnd() + '\n\n' + entry.trim() + '\n' + (entries.length ? '\n' + entries.join('\n\n') + '\n' : ''));
}

// ------------------------------------------------------------ sync

export interface SyncOptions {
  force?: boolean;
  wiki?: boolean;
  agents?: AgentsMode;
  workspaceMode?: WorkspaceMode;
  /** extra language-pack directories */
  packDirs?: string[];
  docs?: import('./rules.js').DocsMode;
  /** extra scan-rule directories */
  rulesDirs?: string[];
  onProgress?: Progress;
}
export interface SyncResult { changed: boolean; reason: 'clean' | 'incremental' | 'full'; index: CodeAtlasIndex | null; wiki: WikiWriteResult | null; agents: string[] }

interface SyncState { fingerprint?: string; rev?: string | null; vcs?: string; indexedAt?: string; generatorVersion?: string; workspaceMode?: string }

/** Bring a repository's index + wiki up to date. */
export async function sync(root: string, opts?: SyncOptions): Promise<SyncResult> {
  const o = opts || {};
  const r = path.resolve(root);
  const p = paths(r);
  const progress: Progress = o.onProgress || (() => undefined);
  const fp = await fingerprint(r);
  const state = readJSON<SyncState>(p.state, {});
  const now = new Date().toISOString();
  const hasIndex = fs.existsSync(p.index);
  const mode = o.workspaceMode || 'auto';

  if (!o.force && hasIndex && state.fingerprint === fp.value && state.generatorVersion === appVersion() && state.workspaceMode === mode) {
    writeJSON(p.lastUpdate, { checkedAt: now, result: 'clean', rev: fp.rev, indexedAt: state.indexedAt, generator: GENERATOR }, true);
    progress('Up to date — nothing to do.');
    return { changed: false, reason: 'clean', index: loadIndex(r), wiki: null, agents: [] };
  }

  const incremental = hasIndex && !o.force && state.workspaceMode === mode;
  progress(incremental ? 'Changes detected — updating index…' : 'Building index…');
  const index = await indexFolder(r, { incremental, workspaceMode: mode, packDirs: o.packDirs, rulesDirs: o.rulesDirs, docs: o.docs, onProgress: progress });
  const stored: CodeAtlasIndex = JSON.parse(JSON.stringify(index)) as CodeAtlasIndex;
  stored.meta.root = '../..'; // relative to codeatlas/.cache/ — loadIndex re-anchors it
  writeJSON(p.index, stored);
  fs.writeFileSync(p.gitignore, '# Code Atlas: machine-local cache and state\n.cache/\n.state.json\n');

  let wiki: WikiWriteResult | null = null;
  if (o.wiki !== false) {
    progress('Writing wiki…');
    wiki = writeWiki(p.dir, index, now);
    const c = index.meta.counts;
    appendLog(p.log, `## ${now} · ${fp.rev ? fp.rev + (index.meta.dirty ? '+dirty' : '') : 'no-git'}\n\n` +
      `- ${incremental ? 'incremental' : 'full'} index: ${c ? `${c.files} files, ${c.symbols} symbols, ${c.edges} links` : ''}\n` +
      `- pages: ${wiki.written.length} updated${wiki.written.length ? ' (' + wiki.written.slice(0, 12).join(', ') + (wiki.written.length > 12 ? ', …' : '') + ')' : ''}, ${wiki.removed.length} removed, ${wiki.total} total`);
  }
  const agents = updateAgentFiles(r, index, o.agents || 'auto');
  writeJSON(p.state, { fingerprint: fp.value, rev: fp.rev, vcs: fp.vcs, indexedAt: now, generatorVersion: appVersion(), workspaceMode: mode }, true);
  writeJSON(p.lastUpdate, { checkedAt: now, result: 'updated', rev: fp.rev, indexedAt: now, generator: GENERATOR, pagesUpdated: wiki ? wiki.written.length : 0 }, true);
  progress(`Synced: ${wiki ? wiki.written.length + ' wiki pages updated' : 'index only'}${agents.length ? ', ' + agents.join(' & ') + ' updated' : ''}.`);
  return { changed: true, reason: incremental ? 'incremental' : 'full', index, wiki, agents };
}

export interface Watcher { close(): void; trigger(): void }

/** Watch a repository and sync on changes (debounced). */
export function watch(root: string, opts: SyncOptions & { debounceMs?: number }, onResult?: (err: Error | null, res?: SyncResult) => void): Watcher {
  const r = path.resolve(root);
  let timer: NodeJS.Timeout | null = null;
  let running = false, again = false;
  const schedule = () => { if (timer) clearTimeout(timer); timer = setTimeout(run, opts.debounceMs || 1500); };
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    try { const res = await sync(r, opts); if (onResult) onResult(null, res); } catch (e) { if (onResult) onResult(e as Error); }
    running = false;
    if (again) { again = false; schedule(); }
  };
  const watcher = fs.watch(r, { recursive: true }, (_ev, file) => {
    const f = String(file || '').split(path.sep).join('/');
    if (!f || f === DIR || f.startsWith(DIR + '/') || /^(AGENTS|CLAUDE)\.md$/.test(f)) return;
    if (/(^|\/)(\.git|node_modules|__pycache__|\.venv|dist|build|target|\.next)(\/|$)/.test(f)) return;
    schedule();
  });
  return { close() { if (timer) clearTimeout(timer); watcher.close(); }, trigger: schedule };
}
