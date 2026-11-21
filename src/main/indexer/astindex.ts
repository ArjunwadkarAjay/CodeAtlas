/*
 * Thin wrapper around the ast-index CLI (npm: @ast-index/cli).
 *
 * Every call uses execFile/spawn with an argument array (never a shell).
 */
import * as fs from 'fs';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import { buildIndex, type RawEdge, type RawFile, type RawInheritance, type RawModule, type RawModuleDep, type RawSymbol } from './build.js';
import type { AstImpactItem } from '../../shared/impact.js';
import type { CodeAtlasIndex } from '../../shared/types.js';

const PLATFORM_PKG: Record<string, string> = {
  'darwin arm64': '@ast-index/cli-darwin-arm64',
  'darwin x64': '@ast-index/cli-darwin-x64',
  'linux x64': '@ast-index/cli-linux-x64',
  'linux arm64': '@ast-index/cli-linux-arm64',
  'win32 x64': '@ast-index/cli-win32-x64',
};

export const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.py', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'Package.swift', 'Gemfile', 'mix.exs', 'composer.json', 'pubspec.yaml'];

const EXE = process.platform === 'win32' ? 'ast-index.exe' : 'ast-index';
const NOT_FOUND = 'ast-index binary not found. Install it with `npm i -g @ast-index/cli` or set its path in Settings.';

export type Progress = (message: string) => void;

/** Locate the ast-index binary: explicit setting → bundled platform package → `ast-index` on PATH. */
export function locateBinary(settingPath?: string): string {
  if (settingPath && fs.existsSync(settingPath)) return settingPath;
  if (process.env.AST_INDEX_BIN && fs.existsSync(process.env.AST_INDEX_BIN)) return process.env.AST_INDEX_BIN;
  const pkg = PLATFORM_PKG[`${process.platform} ${process.arch}`];
  if (pkg) {
    try {
      const dir = path.dirname(require.resolve(`${pkg}/package.json`));
      // Inside a packaged app the binary is unpacked next to the asar archive.
      const bin = path.join(dir, 'bin', EXE).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
      if (fs.existsSync(bin)) return bin;
    } catch { /* not installed */ }
  }
  return 'ast-index';
}

export function run(bin: string, args: string[], opts?: { cwd?: string; timeout?: number }): Promise<string> {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd: o.cwd, maxBuffer: 1024 * 1024 * 512, timeout: o.timeout || 0, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        reject(new Error(code === 'ENOENT' ? NOT_FOUND : `ast-index ${args.join(' ')} failed: ${String(stderr || err.message).trim()}`));
        return;
      }
      resolve(String(stdout));
    });
  });
}

/** Run with streamed stdout/stderr lines (for progress). */
export function runStreaming(bin: string, args: string[], cwd: string, onLine?: Progress): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, windowsHide: true });
    let buf = '';
    const feed = (chunk: Buffer) => {
      buf += chunk.toString();
      let i: number;
      while ((i = buf.search(/[\r\n]/)) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line && onLine) onLine(line);
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (err: NodeJS.ErrnoException) => reject(err.code === 'ENOENT' ? new Error(NOT_FOUND) : err));
    child.on('close', (code) => {
      if (buf.trim() && onLine) onLine(buf.trim());
      if (code === 0) resolve(); else reject(new Error(`ast-index ${args[0]} exited with code ${code}`));
    });
  });
}

export async function query<T>(bin: string, cwd: string, sql: string): Promise<T[]> {
  const out = await run(bin, ['--format', 'json', 'query', sql], { cwd });
  const data = JSON.parse(out) as { rows?: T[]; items?: T[] };
  return data.rows || data.items || [];
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}

export interface IndexOptions {
  binary?: string;
  incremental?: boolean;
  onProgress?: Progress;
}

interface GraphSummary { nodes: number; edges: number; resolved_edges: number; references_seen: number; references_linked: number; by_confidence?: unknown }

/** Index one project with ast-index and return a normalized Code Atlas index. */
export async function indexRepository(repo: string, opts?: IndexOptions): Promise<CodeAtlasIndex> {
  const o = opts || {};
  const bin = locateBinary(o.binary);
  const progress: Progress = o.onProgress || (() => undefined);
  const cwd = path.resolve(repo);

  const version = (await run(bin, ['version'], { cwd }).catch(() => '')).trim();
  progress(`Using ${version || 'ast-index'} (${bin})`);
  progress(o.incremental ? 'Updating index…' : 'Rebuilding index…');
  await runStreaming(bin, [o.incremental ? 'update' : 'rebuild'], cwd, progress);
  progress('Building symbol graph…');
  await runStreaming(bin, ['graph', 'build'], cwd, progress);

  progress('Reading index…');
  const metadata: Record<string, string> = {};
  for (const r of await query<{ key: string; value: string }>(bin, cwd, 'SELECT key, value FROM metadata')) metadata[r.key] = r.value;
  const files = await query<RawFile>(bin, cwd, 'SELECT id, path, root_path FROM files');
  const symbols = await query<RawSymbol>(bin, cwd, 'SELECT id, file_id, name, qualified_name, kind, line, end_line, parent_id, signature FROM symbols');
  const edges = await query<RawEdge>(bin, cwd, 'SELECT source_id, target_id, confidence, candidates, ref_count, line FROM symbol_edges');
  const inheritance = await query<RawInheritance>(bin, cwd, 'SELECT child_id, parent_name, kind FROM inheritance');
  const modules = await query<RawModule>(bin, cwd, 'SELECT id, name, path, kind FROM modules').catch(() => [] as RawModule[]);
  const moduleDeps = await query<RawModuleDep>(bin, cwd, 'SELECT module_id, dep_module_id, dep_kind FROM module_deps').catch(() => [] as RawModuleDep[]);

  // Paths are relative to the project root ast-index detected (may differ from `repo`).
  const root = metadata.project_root || (files[0] && files[0].root_path) || cwd;
  const rootByFile = new Map(files.map((f) => [f.path, f.root_path || root]));

  progress(`Extracting docstrings from ${files.length} files…`);
  const readSource = (rel: string): string | null => {
    const abs = path.join(rootByFile.get(rel) || root, rel);
    try {
      if (fs.statSync(abs).size > 4 * 1024 * 1024) return null;
      return fs.readFileSync(abs, 'utf8');
    } catch { return null; }
  };

  // Directories holding a package manifest become "package" nodes.
  const manifests: Record<string, string> = {};
  const dirs = new Set<string>();
  for (const f of files) {
    let d = path.posix.dirname(f.path);
    while (d && d !== '.' && !dirs.has(d)) { dirs.add(d); d = path.posix.dirname(d); }
  }
  for (const d of dirs) {
    const m = MANIFESTS.find((name) => fs.existsSync(path.join(root, d, name)));
    if (m) manifests[d] = m;
  }

  const [rev, status, branch] = await Promise.all([
    git(root, ['rev-parse', '--short', 'HEAD']),
    git(root, ['status', '--porcelain']),
    git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
  ]);
  let summary: GraphSummary | null = null;
  try { summary = metadata.symbol_graph_summary ? JSON.parse(metadata.symbol_graph_summary) as GraphSummary : null; } catch { summary = null; }

  const index = buildIndex({
    files, symbols, edges, inheritance, modules, moduleDeps,
    packageDirs: Object.keys(manifests), manifests,
    meta: {
      root,
      name: path.basename(root),
      projectLabel: metadata.project_label || undefined,
      rev: rev || undefined,
      branch: branch || undefined,
      dirty: status ? status.length > 0 : false,
      astIndexVersion: version || undefined,
      graph: summary ? {
        nodes: summary.nodes, edges: summary.edges, resolvedEdges: summary.resolved_edges,
        referencesSeen: summary.references_seen, referencesLinked: summary.references_linked,
        byConfidence: summary.by_confidence,
      } : undefined,
    },
  }, readSource);
  const c = index.meta.counts!;
  progress(`Indexed ${c.files} files, ${c.symbols} symbols, ${c.edges} links`);
  return index;
}

/** `ast-index graph impact` for one symbol (JSON). Returns [] on failure. */
export async function graphImpact(bin: string, cwd: string, name: string, opts?: { depth?: number; limit?: number; inFile?: string; includeAmbiguous?: boolean; members?: boolean }): Promise<AstImpactItem[]> {
  const o = opts || {};
  const args = ['--format', 'json', 'graph', 'impact', name, '--depth', String(o.depth || 3), '--limit', String(o.limit || 200)];
  if (o.inFile) args.push('--in-file', o.inFile);
  if (o.includeAmbiguous) args.push('--include-ambiguous');
  if (o.members) args.push('--members');
  try {
    const data = JSON.parse(await run(bin, args, { cwd, timeout: 60000 })) as { items?: AstImpactItem[] };
    return data.items || [];
  } catch {
    return [];
  }
}
