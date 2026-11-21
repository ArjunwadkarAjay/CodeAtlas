/*
 * Workspace registry (like `openwiki link` / `openwiki workspace`).
 *
 *   ~/.codeatlas/registry.json        (or $CODEATLAS_CONFIG_DIR)
 *   { "version": 1, "active": "shop" | null,
 *     "workspaces": { "shop": { "repos": ["/abs/web", "/abs/inventory"], "created": "…", "updated": "…" } } }
 *   ~/.codeatlas/workspaces/<name>/index.json   merged + cross-linked code graph
 *   ~/.codeatlas/workspaces/<name>/wiki/        workspace wiki (services.md links the repos)
 *
 * Repos keep their own index and wiki, can belong to several workspaces and
 * need not share a parent directory. Search scope follows OpenWiki's rules:
 * a repo in no workspace searches itself; in one workspace searches it; in
 * several uses the active workspace, otherwise `workspace_required`.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as store from './store.js';
import { detectProjects, projectInfo, mergeIndexes, type MergeEntry } from './indexer/workspace.js';
import type { Progress } from './indexer/project.js';
import type { CodeAtlasIndex } from '../shared/types.js';

export interface WorkspaceEntry { repos: string[]; created: string; updated?: string }
export interface Registry { version: 1; active: string | null; workspaces: Record<string, WorkspaceEntry> }

export function configDir(): string {
  return process.env.CODEATLAS_CONFIG_DIR || path.join(os.homedir(), '.codeatlas');
}
const registryFile = () => path.join(configDir(), 'registry.json');

export function load(): Registry {
  const r = store.readJSON<Partial<Registry>>(registryFile(), {});
  return { version: 1, active: r.active || null, workspaces: r.workspaces || {} };
}
function save(reg: Registry): Registry { store.writeJSON(registryFile(), reg, true); return reg; }

function validName(name: string): string {
  if (!/^[A-Za-z0-9][\w.-]{0,63}$/.test(name || '')) throw new Error(`Invalid workspace name "${name}" (letters, digits, . _ -)`);
  return name;
}

/**
 * Register repositories in a workspace. Each folder is either a project or a
 * folder of projects (its nested git repos / manifests are registered).
 */
export async function link(dirs: string[], opts?: { name?: string }): Promise<{ name: string; repos: string[]; added: string[] }> {
  const reg = load();
  const list = (dirs.length ? dirs : [process.cwd()]).map((d) => path.resolve(d));
  const name = validName((opts && opts.name) || path.basename(list[0]));
  const repos: string[] = [];
  for (const d of list) {
    if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw new Error(`Not a folder: ${d}`);
    const info = projectInfo(d);
    const nested = await detectProjects(d);
    if ((info.git || info.manifest) && !nested.some((p) => p.git)) repos.push(d);
    else if (nested.length) repos.push(...nested.map((p) => p.dir));
    else repos.push(d);
  }
  const now = new Date().toISOString();
  const ws = reg.workspaces[name] || { repos: [], created: now };
  ws.repos = [...new Set(ws.repos.concat(repos))].sort();
  ws.updated = now;
  reg.workspaces[name] = ws;
  if (!reg.active) reg.active = name;
  save(reg);
  return { name, repos: ws.repos, added: repos };
}

export function unlink(name: string, repo?: string): Registry {
  const reg = load();
  if (!reg.workspaces[name]) throw new Error(`No workspace "${name}"`);
  if (repo) {
    const r = path.resolve(repo);
    reg.workspaces[name].repos = reg.workspaces[name].repos.filter((x) => x !== r);
  } else {
    delete reg.workspaces[name];
    if (reg.active === name) reg.active = null;
  }
  return save(reg);
}

export function use(name: string): Registry {
  const reg = load();
  if (!reg.workspaces[validName(name)]) throw new Error(`No workspace "${name}". Known: ${Object.keys(reg.workspaces).join(', ') || 'none'}`);
  reg.active = name;
  return save(reg);
}
export function clear(): Registry { const reg = load(); reg.active = null; return save(reg); }
export function current(): string | null { return load().active; }

export interface WorkspaceSummary { name: string; active: boolean; repos: string[]; created: string; updated?: string; indexed: boolean }

export function list(): WorkspaceSummary[] {
  const reg = load();
  return Object.entries(reg.workspaces).map(([name, ws]) => ({
    name, active: reg.active === name, repos: ws.repos, created: ws.created, updated: ws.updated,
    indexed: fs.existsSync(path.join(configDir(), 'workspaces', name, 'index.json')),
  }));
}

/** Walk up to the nearest folder with a codeatlas/ store, .git or a manifest. */
export function findRepoRoot(dir: string): string {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, store.DIR, '.cache', 'index.json'))) return d;
    if (projectInfo(d).git) return d;
    const up = path.dirname(d);
    if (up === d) return path.resolve(dir);
    d = up;
  }
}

/** Nearest registered repo containing `dir`. */
export function repoOf(dir: string): string | null {
  const d = path.resolve(dir);
  let best: string | null = null;
  for (const ws of Object.values(load().workspaces)) {
    for (const r of ws.repos) if ((d === r || d.startsWith(r + path.sep)) && (!best || r.length > best.length)) best = r;
  }
  return best;
}

export type Scope =
  | { type: 'self'; repo: string }
  | { type: 'workspace'; name: string; repos: string[] }
  | { type: 'error'; error: 'workspace_required'; workspaces: string[] };

/** Search scope for a directory (OpenWiki rules). */
export function scopeFor(dir: string, explicitWorkspace?: string): Scope {
  const reg = load();
  if (explicitWorkspace) {
    const ws = reg.workspaces[explicitWorkspace];
    if (!ws) throw new Error(`No workspace "${explicitWorkspace}"`);
    return { type: 'workspace', name: explicitWorkspace, repos: ws.repos };
  }
  const repo = repoOf(dir) || findRepoRoot(dir);
  const member = Object.entries(reg.workspaces).filter(([, ws]) => ws.repos.includes(repo));
  if (!member.length) return { type: 'self', repo };
  if (member.length === 1) return { type: 'workspace', name: member[0][0], repos: member[0][1].repos };
  const act = member.find(([n]) => n === reg.active);
  if (act) return { type: 'workspace', name: act[0], repos: act[1].repos };
  return { type: 'error', error: 'workspace_required', workspaces: member.map(([n]) => n) };
}

export function workspaceDir(name: string): string { return path.join(configDir(), 'workspaces', validName(name)); }

/**
 * Build (or refresh) a workspace's merged, cross-linked index and its wiki.
 * Repos without an index are synced first; with `sync: true` all are synced.
 */
export async function buildWorkspace(name: string, opts?: { sync?: boolean; packDirs?: string[]; rulesDirs?: string[]; onProgress?: Progress }): Promise<{ index: CodeAtlasIndex; dir: string; wiki: store.WikiWriteResult }> {
  const o = opts || {};
  const progress: Progress = o.onProgress || (() => undefined);
  const ws = load().workspaces[name];
  if (!ws) throw new Error(`No workspace "${name}"`);
  const entries: MergeEntry[] = [];
  const used = new Set<string>();
  for (const repo of ws.repos) {
    const base = path.basename(repo);
    let prefix = base;
    for (let k = 2; used.has(prefix); k++) prefix = `${base}-${k}`;
    used.add(prefix);
    let index = store.loadIndex(repo);
    if (!index || o.sync) {
      progress(`[${prefix}] syncing…`);
      try {
        const res = await store.sync(repo, { agents: 'existing', packDirs: o.packDirs, rulesDirs: o.rulesDirs, onProgress: (m) => progress(`[${prefix}] ${m}`) });
        index = res.index || store.loadIndex(repo);
      } catch (e) {
        entries.push({ prefix, error: (e as Error).message });
        continue;
      }
    }
    if (!index) { entries.push({ prefix, error: 'no index' }); continue; }
    const info = projectInfo(repo);
    entries.push({ prefix, index, root: repo, git: info.git, manifest: info.manifest });
  }
  const merged = mergeIndexes(entries, { name, reason: `registered workspace "${name}"`, progress });
  const dir = workspaceDir(name);
  store.writeJSON(path.join(dir, 'index.json'), merged);
  const wiki = store.writeWiki(path.join(dir, 'wiki'), merged);
  progress(`Workspace "${name}": ${entries.length} repos · wiki ${wiki.written.length} pages updated → ${dir}`);
  return { index: merged, dir, wiki };
}

export function loadWorkspaceIndex(name: string): CodeAtlasIndex | null {
  return store.readJSON<CodeAtlasIndex | null>(path.join(workspaceDir(name), 'index.json'), null);
}
