/*
 * Workspaces: a folder holding several repositories / services that are
 * built separately (microservices, polyrepo checkouts, a "projects" folder).
 *
 * Each project is indexed on its own with ast-grep (its own root, cache and
 * project rules), the per-project
 * indexes are merged under "repository"/"package" nodes, and links.ts tries
 * to connect them (HTTP routes, message topics, package dependencies).
 */
import * as fs from 'fs';
import * as path from 'path';
import { indexProject, rescanProject, cachedFingerprints, cacheFolder, type IndexOptions, type Progress } from './project.js';
import { applyBaseline } from '../baseline.js';
import { attachHealth } from '../health.js';
import { linkProjects } from './links.js';
import { ignoredPaths, listTree, DEFAULT_INDEX_IGNORE } from './tree.js';
import { languageLabel } from './langs.js';
import * as M from '../../shared/model.js';
import type { CodeAtlasIndex, DocInfo, IndexNode, WorkspaceProject } from '../../shared/types.js';
import { dirDoc } from '../../shared/dirdoc.js';
import { analyzeDesign } from '../../shared/design.js';

const MANIFESTS = ['package.json', 'go.mod', 'pyproject.toml', 'setup.py', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'Package.swift', 'Gemfile', 'mix.exs', 'composer.json', 'pubspec.yaml', 'requirements.txt'];
/** Dependency / vendored folders contain manifests but are never projects of their own. */
const NEVER_PROJECTS = new Set(['node_modules', 'vendor', 'Pods', 'site-packages', '__pycache__']);

/** How a folder is indexed: automatically, as one project, or as several. */
export type WorkspaceMode = 'auto' | 'single' | 'multi';

/** Facts about a project folder: git repository and manifest. */
export interface ProjectInfo { git: boolean; manifest: string | null }
/** A project found under a folder. */
export interface DetectedProject extends ProjectInfo { dir: string; rel: string }

/** Does a folder directly hold a file with an extension? */
function hasExt(dir: string, ext: string): boolean {
  try { return fs.readdirSync(dir).some((f) => f.endsWith(ext)); } catch { return false; }
}

/** Detect whether a folder is a git repository or has a package manifest. */
export function projectInfo(dir: string): ProjectInfo {
  const git = fs.existsSync(path.join(dir, '.git'));
  const manifest = MANIFESTS.find((m) => fs.existsSync(path.join(dir, m))) ||
    (hasExt(dir, '.csproj') ? '*.csproj' : hasExt(dir, '.sln') ? '*.sln' : null);
  return { git, manifest };
}

/**
 * Find independently buildable projects below `root` (depth ≤ maxDepth); a
 * project is not searched further. Git-ignored folders, dot-folders and
 * dependency folders are never projects.
 */
export async function detectProjects(root: string, maxDepth = 3): Promise<DetectedProject[]> {
  const res: DetectedProject[] = [];
  let frontier: string[] = [''];
  for (let depth = 1; depth <= maxDepth && frontier.length; depth++) {
    const cands: string[] = [];
    for (const rel of frontier) {
      let entries: fs.Dirent[] = [];
      try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || NEVER_PROJECTS.has(e.name)) continue;
        cands.push(rel ? `${rel}/${e.name}` : e.name);
      }
    }
    const ignored = await ignoredPaths(root, cands.map((c) => ({ rel: c, dir: true })));
    const next: string[] = [];
    for (const c of cands) {
      if (ignored.has(c)) continue;
      const dir = path.join(root, c);
      const info = projectInfo(dir);
      if (info.git || info.manifest) res.push({ dir, rel: c, ...info });
      else next.push(c);
    }
    frontier = next;
  }
  return res;
}

/** The decision to index a folder as one project or several, with its reason. */
export interface WorkspacePlan { mode: 'single' | 'multi'; reason: string; projects: DetectedProject[]; rootInfo: ProjectInfo }

/** Decide between indexing `root` as one project or as a workspace. */
export async function planWorkspace(root: string, pref: WorkspaceMode = 'auto'): Promise<WorkspacePlan> {
  const rootInfo = projectInfo(root);
  const projects = await detectProjects(root);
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
export function prefixIndex(index: CodeAtlasIndex, prefix: string): Pick<CodeAtlasIndex, 'nodes' | 'edges' | 'findings' | 'sites'> {
  const P = (s: string) => `${prefix}/${s}`;
  const nodes = index.nodes.map((n): IndexNode => {
    const c: IndexNode = { ...n, id: P(n.id), path: n.path ? P(n.path) : n.path, parent: n.parent ? P(n.parent) : prefix };
    if (c.receiver) c.receiver = P(c.receiver);
    return c;
  });
  const edges = index.edges.map((e) => ({ ...e, from: P(e.from), to: P(e.to) }));
  const findings = (index.findings || []).map((f) => ({ ...f, file: P(f.file), node: f.node ? P(f.node) : f.node }));
  const sites = (index.sites || []).map((s) => ({ ...s, file: P(s.file) }));
  return { nodes, edges, findings, sites };
}

/** Options for indexing a folder of projects. */
export interface FolderIndexOptions extends IndexOptions { workspaceMode?: WorkspaceMode }

/** One project's index and metadata to merge into a workspace graph. */
export interface MergeEntry { prefix: string; index?: CodeAtlasIndex; root?: string; git?: boolean; manifest?: string | null; error?: string }

/** Read a file up to a size limit, or null. */
function readFileCapped(abs: string): string | null {
  try { if (fs.statSync(abs).size > 4 * 1024 * 1024) return null; return fs.readFileSync(abs, 'utf8'); } catch { return null; }
}

/** Index a folder: a single project, or every project of a workspace (merged + linked). Records the links phase and the total time. Early views and changed-path hints apply to single projects only. Multi-project graphs get one health report over the merged graph. The merged graph's findings are matched against the baseline. */
export async function indexFolder(folder: string, opts?: FolderIndexOptions): Promise<CodeAtlasIndex> {
  const o = opts || {};
  const root = path.resolve(folder);
  const progress: Progress = o.onProgress || (() => undefined);
  const plan = await planWorkspace(root, o.workspaceMode || 'auto');

  if (plan.mode === 'single') {
    const started = Date.now();
    const index = await indexProject(root, o);
    progress('Linking packages…');
    const base = index.meta.root || root;
    const t = Date.now();
    index.meta.links = linkProjects(index, (rel) => readFileCapped(path.join(base, rel)));
    index.meta.timings = { ...(index.meta.timings || {}), links: Date.now() - t, total: Date.now() - started };
    index.meta.workspace = { mode: 'single', reason: plan.reason };
    return index;
  }

  progress(`Workspace: ${plan.projects.length} projects (${plan.reason})`);
  const entries: MergeEntry[] = [];
  for (let i = 0; i < plan.projects.length; i++) {
    const p = plan.projects[i];
    progress(`[${i + 1}/${plan.projects.length}] Indexing ${p.rel}…`);
    try {
      // The workspace folder's own codeatlas/rules apply to every project in it.
      const sub = await indexProject(p.dir, { ...o, onPartial: undefined, changed: undefined, rulesDirs: [path.join(root, 'codeatlas', 'rules'), ...(o.rulesDirs || [])], onProgress: (m) => progress(`[${p.rel}] ${m}`) });
      const subRoot = path.resolve(sub.meta.root || p.dir);
      let prefix = path.relative(root, subRoot).split(path.sep).join('/');
      if (!prefix || prefix.startsWith('..')) prefix = p.rel;
      entries.push({ prefix, index: sub, root: subRoot, git: p.git, manifest: p.manifest });
    } catch (err) {
      progress(`[${p.rel}] failed: ${(err as Error).message}`);
      entries.push({ prefix: p.rel, error: (err as Error).message });
    }
  }
  const merged = mergeIndexes(entries, { root, name: path.basename(root), reason: plan.reason, progress, tree: await listTree(root, { showHidden: o.showHidden, hideGitIgnored: o.hideGitIgnored, hideOtherIgnored: o.hideOtherIgnored, ignoreFiles: o.ignoreFiles, indexIgnore: o.indexIgnore || DEFAULT_INDEX_IGNORE }) });
  // Code health of the whole workspace: copies across projects, one score; each project's coverage is kept.
  if (!o.noScan) {
    const fps = new Map<string, number[] | undefined>();
    for (const e of entries) if (e.index && e.root) for (const [f, fp] of cachedFingerprints(e.root)) fps.set(e.prefix ? `${e.prefix}/${f}` : f, fp);
    try { await attachHealth(merged, root, { fps, cacheDir: cacheFolder(root), reuseCoverage: true }); } catch (err) { progress(`Code health: ${(err as Error).message}`); }
    applyBaseline(merged, root);
  }
  return merged;
}

/** Rules or design config changed, not the code: re-run the rules, links and design analysis on the stored graph (single projects); null → index normally. */
export async function rescanFolder(folder: string, prev: CodeAtlasIndex, opts?: FolderIndexOptions): Promise<CodeAtlasIndex | null> {
  const o = opts || {};
  const root = path.resolve(folder);
  if (!prev.meta.workspace || prev.meta.workspace.mode !== 'single') return null;
  const started = Date.now();
  const index = await rescanProject(root, prev, o);
  if (!index) return null;
  const base = index.meta.root || root;
  const t = Date.now();
  index.meta.links = linkProjects(index, (rel) => readFileCapped(path.join(base, rel)));
  index.meta.timings = { ...(index.meta.timings || {}), links: Date.now() - t, total: Date.now() - started };
  return index;
}

/**
 * Merge per-project indexes under repository/package nodes and link them.
 * With `root`, sources are read from root/prefix/...; otherwise each entry's
 * own root is used and recorded in meta.roots (registry workspaces).
 */
/** A repository's root README (or package doc) as the doc of its node. */
function rootDoc(dir: string): DocInfo | null {
  if (!dir) return null;
  return dirDoc('', (rel) => { try { const f = path.join(dir, rel); return fs.statSync(f).size > 512 * 1024 ? null : fs.readFileSync(f, 'utf8'); } catch { return null; } });
}

/** Merge per-project indexes into one graph under repository nodes and link them across projects. */
export function mergeIndexes(entries: MergeEntry[], info: { root?: string; name: string; reason?: string; progress?: Progress; tree?: { files: string[]; dirs: string[] } }): CodeAtlasIndex {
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
      doc: rootDoc(roots[prefix]) || undefined,
    });
    const pre = prefixIndex(sub, prefix);
    merged.nodes.push(...pre.nodes);
    merged.edges.push(...pre.edges);
    (merged.findings = merged.findings || []).push(...(pre.findings || []));
    (merged.sites = merged.sites || []).push(...(pre.sites || []));
    for (const r of sub.rules || []) {
      const ex = (merged.rules = merged.rules || []).find((x) => x.id === r.id);
      if (ex) ex.matches += r.matches; else merged.rules.push({ ...r });
    }
    projects.push({
      path: prefix, root: roots[prefix], rev: sub.meta.rev, branch: sub.meta.branch, dirty: sub.meta.dirty, label: sub.meta.projectLabel,
      counts: sub.meta.counts, git: e.git, manifest: e.manifest,
    });
  }

  const prefixes = Object.keys(roots).sort((a, b) => b.length - a.length);
  // The workspace folder's own files and folders (outside every project) are shown too.
  if (info.tree) {
    const inProject = (p: string) => prefixes.some((pre) => p === pre || p.startsWith(pre + '/'));
    for (const d of info.tree.dirs) if (!inProject(d)) ensureDir(d);
    for (const f of info.tree.files) {
      if (inProject(f)) continue;
      const dir = path.posix.dirname(f);
      if (dir !== '.') ensureDir(dir);
      merged.nodes.push({ id: f, kind: 'file', name: path.posix.basename(f), parent: dir === '.' ? null : dir, path: f, language: languageLabel(f) });
    }
  }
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
  // Whole-workspace design view (findings stay per project, where they were computed).
  merged.design = analyzeDesign(merged);
  const amb = stats.httpAmbiguous + stats.messagesAmbiguous;
  progress(`Workspace indexed: ${ok.length} projects · ${stats.http} HTTP links · ${stats.messages} topic links · ${stats.packages + stats.imports} package links${amb ? ` · ${amb} ambiguous (not linked)` : ''}`);
  return merged;
}
