/*
 * Workspaces: a folder holding several repositories / services that are
 * built separately (microservices, polyrepo checkouts, a "projects" folder).
 *
 * Each project is indexed on its own with ast-index (in its own directory, so
 * it gets its own project root and language settings), the per-project
 * indexes are merged under "repository"/"package" nodes, and links.ts tries
 * to connect them (HTTP routes, message topics, package dependencies).
 */
import * as fs from 'fs';
import * as path from 'path';
import { indexRepository, type IndexOptions, type Progress } from './astindex.js';
import { linkProjects } from './links.js';
import * as M from '../../shared/model.js';
import type { CodeAtlasIndex, IndexNode, WorkspaceProject } from '../../shared/types.js';

const MANIFESTS = ['package.json', 'go.mod', 'pyproject.toml', 'setup.py', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'Package.swift', 'Gemfile', 'mix.exs', 'composer.json', 'pubspec.yaml', 'requirements.txt'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', 'out', 'target', '.venv', 'venv', 'env', '__pycache__',
  '.next', '.nuxt', 'coverage', '.idea', '.vscode', 'Pods', 'DerivedData', '.gradle', '.terraform', 'bin', 'obj', 'tmp', '.cache', 'codeatlas']);

export type WorkspaceMode = 'auto' | 'single' | 'multi';

export interface ProjectInfo { git: boolean; manifest: string | null }
export interface DetectedProject extends ProjectInfo { dir: string; rel: string }

function hasExt(dir: string, ext: string): boolean {
  try { return fs.readdirSync(dir).some((f) => f.endsWith(ext)); } catch { return false; }
}

export function projectInfo(dir: string): ProjectInfo {
  const git = fs.existsSync(path.join(dir, '.git'));
  const manifest = MANIFESTS.find((m) => fs.existsSync(path.join(dir, m))) ||
    (hasExt(dir, '.csproj') ? '*.csproj' : hasExt(dir, '.sln') ? '*.sln' : null);
  return { git, manifest };
}

/** Find independently buildable projects below `root` (depth ≤ maxDepth); a project is not searched further. */
export function detectProjects(root: string, maxDepth = 3): DetectedProject[] {
  const res: DetectedProject[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      const info = projectInfo(p);
      if (info.git || info.manifest) res.push({ dir: p, rel: path.relative(root, p).split(path.sep).join('/'), ...info });
      else walk(p, depth + 1);
    }
  };
  walk(root, 1);
  return res;
}

export interface WorkspacePlan { mode: 'single' | 'multi'; reason: string; projects: DetectedProject[]; rootInfo: ProjectInfo }

/** Decide between indexing `root` as one project or as a workspace. */
export function planWorkspace(root: string, pref: WorkspaceMode = 'auto'): WorkspacePlan {
  const rootInfo = projectInfo(root);
  const projects = detectProjects(root);
  const nestedGit = projects.filter((p) => p.git).length;
  let mode: 'single' | 'multi' = 'single';
  let reason = 'Single project';
  if (pref === 'multi') { mode = projects.length >= 1 ? 'multi' : 'single'; reason = 'Workspace mode forced in settings'; }
  else if (pref === 'single') reason = 'Single-project mode forced in settings';
  else if (nestedGit >= 2) { mode = 'multi'; reason = `${nestedGit} nested git repositories`; }
  else if (!rootInfo.git && !rootInfo.manifest && projects.length >= 2) { mode = 'multi'; reason = `${projects.length} separately built projects, no root manifest`; }
  return { mode, reason, projects: mode === 'multi' ? projects : [], rootInfo };
}

/** Prefix every id/path/parent of a sub-index with `prefix/`. */
export function prefixIndex(index: CodeAtlasIndex, prefix: string): Pick<CodeAtlasIndex, 'nodes' | 'edges'> {
  const P = (s: string) => `${prefix}/${s}`;
  const nodes = index.nodes.map((n): IndexNode => {
    const c: IndexNode = { ...n, id: P(n.id), path: n.path ? P(n.path) : n.path, parent: n.parent ? P(n.parent) : prefix };
    if (c.receiver) c.receiver = P(c.receiver);
    return c;
  });
  const edges = index.edges.map((e) => ({ ...e, from: P(e.from), to: P(e.to) }));
  return { nodes, edges };
}

export interface FolderIndexOptions extends IndexOptions { workspaceMode?: WorkspaceMode }

export interface MergeEntry { prefix: string; index?: CodeAtlasIndex; root?: string; git?: boolean; manifest?: string | null; error?: string }

function readFileCapped(abs: string): string | null {
  try { if (fs.statSync(abs).size > 4 * 1024 * 1024) return null; return fs.readFileSync(abs, 'utf8'); } catch { return null; }
}

/** Index a folder: a single project, or every project of a workspace (merged + linked). */
export async function indexFolder(folder: string, opts?: FolderIndexOptions): Promise<CodeAtlasIndex> {
  const o = opts || {};
  const root = path.resolve(folder);
  const progress: Progress = o.onProgress || (() => undefined);
  const plan = planWorkspace(root, o.workspaceMode || 'auto');

  if (plan.mode === 'single') {
    const index = await indexRepository(root, o);
    progress('Linking packages…');
    const base = index.meta.root || root;
    index.meta.links = linkProjects(index, (rel) => readFileCapped(path.join(base, rel)));
    index.meta.workspace = { mode: 'single', reason: plan.reason };
    return index;
  }

  progress(`Workspace: ${plan.projects.length} projects (${plan.reason})`);
  const entries: MergeEntry[] = [];
  for (let i = 0; i < plan.projects.length; i++) {
    const p = plan.projects[i];
    progress(`[${i + 1}/${plan.projects.length}] Indexing ${p.rel}…`);
    try {
      const sub = await indexRepository(p.dir, { ...o, onProgress: (m) => progress(`[${p.rel}] ${m}`) });
      // ast-index may pick a different project root (e.g. a marker higher up); keep paths relative to it.
      const subRoot = path.resolve(sub.meta.root || p.dir);
      let prefix = path.relative(root, subRoot).split(path.sep).join('/');
      if (!prefix || prefix.startsWith('..')) prefix = p.rel;
      entries.push({ prefix, index: sub, root: subRoot, git: p.git, manifest: p.manifest });
    } catch (err) {
      progress(`[${p.rel}] failed: ${(err as Error).message}`);
      entries.push({ prefix: p.rel, error: (err as Error).message });
    }
  }
  return mergeIndexes(entries, { root, name: path.basename(root), reason: plan.reason, progress });
}

/**
 * Merge per-project indexes under repository/package nodes and link them.
 * With `root`, sources are read from root/prefix/...; otherwise each entry's
 * own root is used and recorded in meta.roots (registry workspaces).
 */
export function mergeIndexes(entries: MergeEntry[], info: { root?: string; name: string; reason?: string; progress?: Progress }): CodeAtlasIndex {
  const progress: Progress = info.progress || (() => undefined);
  const merged: CodeAtlasIndex = { format: M.INDEX_FORMAT, meta: {}, nodes: [], edges: [] };
  const dirs = new Set<string>();
  const ensureDir = (d: string) => {
    if (!d || d === '.' || dirs.has(d)) return;
    const parent = path.posix.dirname(d);
    ensureDir(parent);
    dirs.add(d);
    merged.nodes.push({ id: d, kind: 'dir', name: path.posix.basename(d), parent: parent === '.' ? null : parent, path: d });
  };
  const projects: WorkspaceProject[] = [];
  const roots: Record<string, string> = {};
  for (const e of entries) {
    if (e.error || !e.index) { projects.push({ path: e.prefix, error: e.error || 'no index' }); continue; }
    const sub = e.index;
    const prefix = e.prefix;
    roots[prefix] = e.root || sub.meta.root || '';
    ensureDir(path.posix.dirname(prefix));
    const parentDir = path.posix.dirname(prefix);
    merged.nodes.push({
      id: prefix, kind: e.git ? 'repository' : 'package', name: path.posix.basename(prefix), parent: parentDir === '.' ? null : parentDir, path: prefix,
      manifest: e.manifest || undefined, git: e.git || undefined, rev: sub.meta.rev, branch: sub.meta.branch, dirty: sub.meta.dirty,
      language: sub.meta.projectLabel,
    });
    const pre = prefixIndex(sub, prefix);
    merged.nodes.push(...pre.nodes);
    merged.edges.push(...pre.edges);
    projects.push({
      path: prefix, root: roots[prefix], rev: sub.meta.rev, branch: sub.meta.branch, dirty: sub.meta.dirty, label: sub.meta.projectLabel,
      counts: sub.meta.counts, git: e.git, manifest: e.manifest, astIndexVersion: sub.meta.astIndexVersion,
    });
  }

  const prefixes = Object.keys(roots).sort((a, b) => b.length - a.length);
  const readSource = (rel: string): string | null => {
    if (info.root) return readFileCapped(path.join(info.root, rel));
    const pre = prefixes.find((p) => rel === p || rel.startsWith(p + '/'));
    return pre ? readFileCapped(path.join(roots[pre], rel.slice(pre.length + 1))) : null;
  };
  progress('Linking services (HTTP routes, topics, packages)…');
  const stats = linkProjects(merged, readSource);
  const ok = projects.filter((p) => !p.error);
  const sum = (k: 'referencesResolved' | 'referencesTotal' | 'documented' | 'documentable') => ok.reduce((a, p) => a + ((p.counts && p.counts[k]) || 0), 0);
  merged.meta = {
    generatedAt: new Date().toISOString(),
    generator: 'code-atlas',
    root: info.root,
    roots: info.root ? undefined : roots,
    name: info.name,
    projectLabel: `Workspace · ${ok.length} projects`,
    rev: ok.length === 1 ? ok[0].rev : undefined,
    dirty: ok.some((p) => p.dirty),
    astIndexVersion: ok[0] && ok[0].astIndexVersion,
    workspace: { mode: 'multi', name: info.name, reason: info.reason, projects },
    links: stats,
    counts: {
      nodes: merged.nodes.length,
      symbols: merged.nodes.filter((n) => !['dir', 'file', 'repository', 'package'].includes(n.kind)).length,
      files: merged.nodes.filter((n) => n.kind === 'file').length,
      edges: merged.edges.length,
      calls: merged.edges.filter((e) => e.relation === 'calls').length,
      referencesResolved: sum('referencesResolved'), referencesTotal: sum('referencesTotal'),
      documented: sum('documented'), documentable: sum('documentable'),
    },
  };
  const amb = stats.httpAmbiguous + stats.messagesAmbiguous;
  progress(`Workspace indexed: ${ok.length} projects · ${stats.http} HTTP links · ${stats.messages} topic links · ${stats.packages + stats.imports} package links${amb ? ` · ${amb} ambiguous (not linked)` : ''}`);
  return merged;
}
