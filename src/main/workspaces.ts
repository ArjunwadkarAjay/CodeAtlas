/*
 * Workspace graphs for OpenWiki workspaces.
 *
 * Membership comes from OpenWiki's registry (`openwiki link`, see
 * openwiki.ts); Code Atlas only builds the merged, cross-linked code graph
 * of the member repositories and caches it:
 *
 *   ~/.cache/codeatlas/workspaces/<workspace id>/index.json
 *
 * Repos without a stored index are synced first; with `sync: true` all are.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as store from './store.js';
import * as ow from './openwiki.js';
import { projectInfo, mergeIndexes, type MergeEntry } from './indexer/workspace.js';
import type { Progress } from './indexer/project.js';
import type { DocsMode } from './rules.js';
import type { CodeAtlasIndex } from '../shared/types.js';

export interface WorkspaceSummary { id: string; name: string; repos: string[]; missing: number; indexed: boolean; hasWiki: boolean[] }

export function list(reg = ow.readRegistry()): WorkspaceSummary[] {
  return reg.workspaces.map((w) => ({
    id: w.id, name: w.name, repos: w.wikis.map((x) => x.root), missing: w.missing.length,
    indexed: fs.existsSync(indexFile(w.id)), hasWiki: w.wikis.map((x) => ow.hasWiki(x.root)),
  }));
}

const safe = (id: string) => id.replace(/[^\w.-]/g, '_');
export function workspaceDir(id: string): string { return path.join(store.cacheBase(), 'workspaces', safe(id)); }
const indexFile = (id: string) => path.join(workspaceDir(id), 'index.json');

/** Walk up to the nearest folder with .git or a project manifest. */
export function findRepoRoot(dir: string): string {
  let d = path.resolve(dir);
  for (;;) {
    if (projectInfo(d).git) return d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  d = path.resolve(dir);
  for (;;) {
    if (projectInfo(d).manifest) return d;
    const up = path.dirname(d);
    if (up === d) return path.resolve(dir);
    d = up;
  }
}

function resolve(key: string, reg = ow.readRegistry()): ow.OwWorkspace {
  const ws = ow.findWorkspace(reg, key);
  if (!ws) throw new Error(`No OpenWiki workspace "${key}". Create one with "Link repositories…" (openwiki link).`);
  return ws;
}

export interface BuildOptions { sync?: boolean; packDirs?: string[]; rulesDirs?: string[]; docs?: DocsMode; onProgress?: Progress }

/** Build (or refresh) a workspace's merged, cross-linked code graph. */
export async function buildWorkspace(key: string, opts?: BuildOptions): Promise<{ index: CodeAtlasIndex; dir: string; workspace: ow.OwWorkspace }> {
  const o = opts || {};
  const progress: Progress = o.onProgress || (() => undefined);
  const ws = resolve(key);
  const entries: MergeEntry[] = [];
  const used = new Set<string>();
  for (const wiki of ws.wikis) {
    const repo = wiki.root;
    const base = path.basename(repo);
    let prefix = base;
    for (let k = 2; used.has(prefix); k++) prefix = `${base}-${k}`;
    used.add(prefix);
    if (!fs.existsSync(repo)) { entries.push({ prefix, error: `missing folder ${repo}` }); continue; }
    let index = o.sync ? null : store.loadIndex(repo);
    if (!index) {
      progress(`[${prefix}] syncing…`);
      try {
        index = (await store.sync(repo, { packDirs: o.packDirs, rulesDirs: o.rulesDirs, docs: o.docs, onProgress: (m) => progress(`[${prefix}] ${m}`) })).index;
      } catch (e) {
        entries.push({ prefix, error: (e as Error).message });
        continue;
      }
    }
    if (!index) { entries.push({ prefix, error: 'no index' }); continue; }
    const info = projectInfo(repo);
    entries.push({ prefix, index, root: repo, git: info.git, manifest: info.manifest });
  }
  const merged = mergeIndexes(entries, { name: ws.name, reason: `OpenWiki workspace "${ws.name}"`, progress });
  merged.meta.workspace = { ...(merged.meta.workspace || { mode: 'multi' }), name: ws.name };
  const dir = workspaceDir(ws.id);
  store.writeJSON(indexFile(ws.id), merged);
  progress(`Workspace "${ws.name}": ${entries.length} repos merged`);
  return { index: merged, dir, workspace: ws };
}

export function loadWorkspaceIndex(key: string): CodeAtlasIndex | null {
  const ws = ow.findWorkspace(ow.readRegistry(), key);
  return ws ? store.readJSON<CodeAtlasIndex | null>(indexFile(ws.id), null) : null;
}
