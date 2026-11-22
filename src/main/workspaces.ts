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
 *
 * Cross-repo links suggested by the AI and accepted by the user are durable
 * (not cache): ~/.codeatlas/links/<workspace id>.json ($CODEATLAS_HOME). They
 * are added as edges (resolution "ai") whenever the workspace graph loads;
 * rule-based links are never overridden.
 */
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import * as store from './store.js';
import * as ow from './openwiki.js';
import { projectInfo, mergeIndexes, type MergeEntry } from './indexer/workspace.js';
import type { Progress } from './indexer/project.js';
import type { DocsMode } from './rules.js';
import type { CodeAtlasIndex, IndexEdge } from '../shared/types.js';

/** A cross-repository link suggested by the assistant and accepted by the user. */
export interface AiLink { from: string; to: string; relation: string; evidence: string[]; rationale: string }

const LINK_RELATIONS = new Set(['http_calls', 'messages', 'depends_on', 'calls', 'imports', 'uses']);
/** Path of the file holding a workspace's accepted AI links. */
function linksFile(id: string): string {
  return path.join(process.env.CODEATLAS_HOME || path.join(os.homedir(), '.codeatlas'), 'links', `${safe(id)}.json`);
}

/** Read the accepted AI links of a workspace. */
export function readAiLinks(key: string): AiLink[] {
  const ws = ow.findWorkspace(ow.readRegistry(), key);
  return ws ? store.readJSON<AiLink[]>(linksFile(ws.id), []) : [];
}

/** Persist accepted links (merged with earlier ones, deduplicated). */
export function saveAiLinks(key: string, links: AiLink[], replace = false): AiLink[] {
  const ws = resolve(key);
  const clean = links.filter((l) => l && l.from && l.to && l.from !== l.to)
    .map((l) => ({ from: String(l.from), to: String(l.to), relation: LINK_RELATIONS.has(l.relation) ? l.relation : 'depends_on', evidence: (l.evidence || []).map(String).slice(0, 6), rationale: String(l.rationale || '').slice(0, 500) }));
  const all = (replace ? [] : readAiLinks(ws.id)).concat(clean);
  const seen = new Set<string>();
  const out = all.filter((l) => { const k = `${l.from}\u0000${l.to}\u0000${l.relation}`; if (seen.has(k)) return false; seen.add(k); return true; });
  store.writeJSON(linksFile(ws.id), out, true);
  return out;
}

/** Add accepted AI links as edges where both ends exist and no edge of that relation does. */
export function applyAiLinks(index: CodeAtlasIndex, links: AiLink[]): number {
  const ids = new Set(index.nodes.map((n) => n.id));
  const have = new Set(index.edges.map((e) => `${e.from}\u0000${e.to}\u0000${e.relation}`));
  let added = 0;
  for (const l of links) {
    const k = `${l.from}\u0000${l.to}\u0000${l.relation}`;
    if (!ids.has(l.from) || !ids.has(l.to) || have.has(k)) continue;
    const edge: IndexEdge = { from: l.from, to: l.to, relation: l.relation, confidence: 'unique', count: 1, resolution: 'ai', crossProject: true,
      detail: [l.rationale, ...l.evidence].filter(Boolean).join(' · ').slice(0, 300) };
    index.edges.push(edge);
    have.add(k);
    added++;
  }
  return added;
}

/** A workspace as listed in the app: its repos, how many are missing and whether its graph is built. */
export interface WorkspaceSummary { id: string; name: string; repos: string[]; missing: number; indexed: boolean; hasWiki: boolean[] }

/** List the registered workspaces with their build state. */
export function list(reg = ow.readRegistry()): WorkspaceSummary[] {
  return reg.workspaces.map((w) => ({
    id: w.id, name: w.name, repos: w.wikis.map((x) => x.root), missing: w.missing.length,
    indexed: fs.existsSync(indexFile(w.id)), hasWiki: w.wikis.map((x) => ow.hasWiki(x.root)),
  }));
}

/** Turn a workspace id into a safe file name. */
const safe = (id: string) => id.replace(/[^\w.-]/g, '_');
/** Cache folder of one workspace. */
export function workspaceDir(id: string): string { return path.join(store.cacheBase(), 'workspaces', safe(id)); }
/** Path of a workspace's merged index file. */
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

/** Find a workspace in the registry by name or id; throws when unknown. */
function resolve(key: string, reg = ow.readRegistry()): ow.OwWorkspace {
  const ws = ow.findWorkspace(reg, key);
  if (!ws) throw new Error(`No OpenWiki workspace "${key}". Create one with "Link repositories…" (openwiki link).`);
  return ws;
}

/** Options for building a workspace graph. */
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
  const ai = applyAiLinks(merged, readAiLinks(ws.id));
  progress(`Workspace "${ws.name}": ${entries.length} repos merged${ai ? `, ${ai} accepted AI links` : ''}`);
  return { index: merged, dir, workspace: ws };
}

/** Load a workspace's cached merged index, or null when it is not built. */
export function loadWorkspaceIndex(key: string): CodeAtlasIndex | null {
  const ws = ow.findWorkspace(ow.readRegistry(), key);
  const index = ws ? store.readJSON<CodeAtlasIndex | null>(indexFile(ws.id), null) : null;
  if (index && ws) applyAiLinks(index, readAiLinks(ws.id));
  return index;
}
