'use strict';
/*
 * Workspaces: a folder holding several repositories / services that are
 * built separately (microservices, polyrepo checkouts, a "projects" folder).
 *
 * Each project is indexed on its own with ast-index (in its own directory, so
 * it gets its own project root and language settings), the per-project
 * indexes are merged under "repository" nodes, and then links.js tries to
 * connect them (HTTP routes, message topics, package dependencies).
 */
const fs = require('fs');
const path = require('path');
const { indexRepository } = require('./astindex.js');
const { linkProjects } = require('./links.js');
const M = require('../../shared/model.js');

const MANIFESTS = ['package.json', 'go.mod', 'pyproject.toml', 'setup.py', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'Package.swift', 'Gemfile', 'mix.exs', 'composer.json', 'pubspec.yaml', 'requirements.txt'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', 'out', 'target', '.venv', 'venv', 'env', '__pycache__',
  '.next', '.nuxt', 'coverage', '.idea', '.vscode', 'Pods', 'DerivedData', '.gradle', '.terraform', 'bin', 'obj', 'tmp', '.cache']);

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }
function has(p, name) { return fs.existsSync(path.join(p, name)) || (name.startsWith('*') && hasExt(p, name.slice(1))); }
function hasExt(dir, ext) { try { return fs.readdirSync(dir).some((f) => f.endsWith(ext)); } catch (_) { return false; } }

function projectInfo(dir) {
  const git = fs.existsSync(path.join(dir, '.git'));
  const manifest = MANIFESTS.find((m) => has(dir, m)) || (hasExt(dir, '.csproj') ? '*.csproj' : hasExt(dir, '.sln') ? '*.sln' : null);
  return { git, manifest };
}

/**
 * Find independently buildable projects below `root` (depth ≤ maxDepth).
 * A directory that is a project is not searched further.
 */
function detectProjects(root, maxDepth) {
  const limit = maxDepth || 3;
  const res = [];
  const walk = (dir, depth) => {
    if (depth > limit) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      const info = projectInfo(p);
      if (info.git || info.manifest) {
        res.push({ dir: p, rel: path.relative(root, p).split(path.sep).join('/'), git: info.git, manifest: info.manifest });
      } else {
        walk(p, depth + 1);
      }
    }
  };
  walk(root, 1);
  return res;
}

/**
 * Decide between indexing `root` as one project or as a workspace.
 * @param {'auto'|'single'|'multi'} pref
 */
function planWorkspace(root, pref) {
  const rootInfo = projectInfo(root);
  const projects = detectProjects(root);
  const nestedGit = projects.filter((p) => p.git).length;
  let mode = 'single';
  let reason = 'Single project';
  if (pref === 'multi') { mode = projects.length >= 1 ? 'multi' : 'single'; reason = 'Workspace mode forced in settings'; }
  else if (pref === 'single') { mode = 'single'; reason = 'Single-project mode forced in settings'; }
  else if (nestedGit >= 2) { mode = 'multi'; reason = `${nestedGit} nested git repositories`; }
  else if (!rootInfo.git && !rootInfo.manifest && projects.length >= 2) { mode = 'multi'; reason = `${projects.length} separately built projects, no root manifest`; }
  return { mode, reason, projects: mode === 'multi' ? projects : [], rootInfo };
}

/** Prefix every id/path/parent of a sub-index with `prefix/`. */
function prefixIndex(index, prefix) {
  const P = (s) => (s == null ? s : prefix + '/' + s);
  const nodes = index.nodes.map((n) => {
    const c = Object.assign({}, n, { id: P(n.id), path: n.path ? P(n.path) : n.path, parent: n.parent ? P(n.parent) : prefix });
    if (c.receiver) c.receiver = P(c.receiver);
    return c;
  });
  const edges = index.edges.map((e) => Object.assign({}, e, { from: P(e.from), to: P(e.to) }));
  return { nodes, edges };
}

/**
 * Index a folder: a single project, or every project of a workspace (merged + linked).
 * @param {string} folder
 * @param {{binary?:string, incremental?:boolean, workspaceMode?:'auto'|'single'|'multi', onProgress?:(m:string)=>void}} [opts]
 */
async function indexFolder(folder, opts) {
  const o = opts || {};
  const root = path.resolve(folder);
  const progress = o.onProgress || (() => {});
  const plan = planWorkspace(root, o.workspaceMode || 'auto');
  const readFrom = (base) => (rel) => {
    const abs = path.join(base, rel);
    try { if (fs.statSync(abs).size > 4 * 1024 * 1024) return null; return fs.readFileSync(abs, 'utf8'); } catch (_) { return null; }
  };

  if (plan.mode === 'single') {
    const index = await indexRepository(root, o);
    progress('Linking packages…');
    const stats = linkProjects(index, readFrom(index.meta.root || root));
    index.meta.links = stats;
    index.meta.workspace = { mode: 'single', reason: plan.reason };
    return index;
  }

  progress(`Workspace: ${plan.projects.length} projects (${plan.reason})`);
  const merged = { format: M.INDEX_FORMAT, meta: {}, nodes: [], edges: [] };
  const dirs = new Set();
  const ensureDir = (d) => {
    if (!d || d === '.' || dirs.has(d)) return;
    const parent = path.posix.dirname(d);
    ensureDir(parent);
    dirs.add(d);
    merged.nodes.push({ id: d, kind: 'dir', name: path.posix.basename(d), parent: parent === '.' ? null : parent, path: d });
  };
  const projects = [];
  for (let i = 0; i < plan.projects.length; i++) {
    const p = plan.projects[i];
    progress(`[${i + 1}/${plan.projects.length}] Indexing ${p.rel}…`);
    let sub;
    try {
      sub = await indexRepository(p.dir, Object.assign({}, o, { onProgress: (m) => progress(`[${p.rel}] ${m}`) }));
    } catch (err) {
      progress(`[${p.rel}] failed: ${err.message}`);
      projects.push({ path: p.rel, error: err.message });
      continue;
    }
    // ast-index may pick a different project root (e.g. a marker higher up); keep paths relative to it.
    const subRoot = path.resolve(sub.meta.root || p.dir);
    let prefix = path.relative(root, subRoot).split(path.sep).join('/');
    if (!prefix || prefix.startsWith('..')) prefix = p.rel;
    ensureDir(path.posix.dirname(prefix));
    const parentDir = path.posix.dirname(prefix);
    merged.nodes.push({
      id: prefix, kind: p.git ? 'repository' : 'package', name: path.posix.basename(prefix), parent: parentDir === '.' ? null : parentDir, path: prefix,
      manifest: p.manifest || undefined, git: p.git || undefined, rev: sub.meta.rev, branch: sub.meta.branch, dirty: sub.meta.dirty,
      language: sub.meta.projectLabel,
    });
    const pre = prefixIndex(sub, prefix);
    // The sub-index's own top-level nodes now hang under the repository node.
    merged.nodes.push(...pre.nodes);
    merged.edges.push(...pre.edges);
    projects.push({ path: prefix, rev: sub.meta.rev, branch: sub.meta.branch, dirty: sub.meta.dirty, label: sub.meta.projectLabel, counts: sub.meta.counts, git: p.git, manifest: p.manifest });
  }

  progress('Linking services (HTTP routes, topics, packages)…');
  const stats = linkProjects(merged, readFrom(root));
  const sum = (k) => projects.reduce((a, p) => a + ((p.counts && p.counts[k]) || 0), 0);
  merged.meta = {
    generatedAt: new Date().toISOString(),
    generator: 'code-atlas',
    root,
    name: path.basename(root),
    projectLabel: `Workspace · ${projects.length} projects`,
    rev: projects.length === 1 ? projects[0].rev : undefined,
    dirty: projects.some((p) => p.dirty),
    astIndexVersion: undefined,
    workspace: { mode: 'multi', reason: plan.reason, projects },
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
  progress(`Workspace indexed: ${projects.length} projects · ${stats.http} HTTP links · ${stats.messages} topic links · ${stats.packages + stats.imports} package links` +
    (stats.httpAmbiguous + stats.messagesAmbiguous ? ` · ${stats.httpAmbiguous + stats.messagesAmbiguous} ambiguous (not linked)` : ''));
  return merged;
}

module.exports = { indexFolder, planWorkspace, detectProjects, prefixIndex };
