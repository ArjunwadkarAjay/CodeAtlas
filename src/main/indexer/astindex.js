'use strict';
/*
 * Thin wrapper around the ast-index CLI (npm: @ast-index/cli).
 *
 * Every call uses execFile/spawn with an argument array (never a shell).
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { buildIndex } = require('./build.js');

const PLATFORM_PKG = {
  'darwin arm64': '@ast-index/cli-darwin-arm64',
  'darwin x64': '@ast-index/cli-darwin-x64',
  'linux x64': '@ast-index/cli-linux-x64',
  'linux arm64': '@ast-index/cli-linux-arm64',
  'win32 x64': '@ast-index/cli-win32-x64',
};

const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.py', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Package.swift', 'Gemfile', 'mix.exs', 'composer.json', 'pubspec.yaml', '*.csproj'];

const EXE = process.platform === 'win32' ? 'ast-index.exe' : 'ast-index';

/**
 * Locate the ast-index binary: explicit setting → bundled platform package →
 * `ast-index` on PATH.
 */
function locateBinary(settingPath) {
  if (settingPath && fs.existsSync(settingPath)) return settingPath;
  const pkg = PLATFORM_PKG[`${process.platform} ${process.arch}`];
  if (pkg) {
    try {
      const dir = path.dirname(require.resolve(`${pkg}/package.json`));
      let bin = path.join(dir, 'bin', EXE);
      // Inside a packaged app the binary is unpacked next to the asar archive.
      bin = bin.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
      if (fs.existsSync(bin)) return bin;
    } catch (_) { /* not installed */ }
  }
  return 'ast-index';
}

function run(bin, args, opts) {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd: o.cwd, maxBuffer: 1024 * 1024 * 512, env: Object.assign({}, process.env, o.env || {}), timeout: o.timeout || 0, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const e = new Error(`ast-index ${args.join(' ')} failed: ${(stderr || err.message).toString().trim()}`);
          e.code = err.code;
          if (err.code === 'ENOENT') e.message = 'ast-index binary not found. Install it with `npm i -g @ast-index/cli` or set its path in Settings.';
          return reject(e);
        }
        resolve(stdout.toString());
      });
  });
}

/** Run with streamed stderr/stdout lines (for progress). */
function runStreaming(bin, args, opts, onLine) {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: o.cwd, windowsHide: true });
    let buf = '';
    const feed = (chunk) => {
      buf += chunk.toString();
      let i;
      while ((i = buf.search(/[\r\n]/)) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line && onLine) onLine(line);
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (err) => {
      if (err.code === 'ENOENT') err.message = 'ast-index binary not found. Install it with `npm i -g @ast-index/cli` or set its path in Settings.';
      reject(err);
    });
    child.on('close', (code) => {
      if (buf.trim() && onLine) onLine(buf.trim());
      code === 0 ? resolve() : reject(new Error(`ast-index ${args[0]} exited with code ${code}`));
    });
  });
}

async function query(bin, cwd, sql) {
  const out = await run(bin, ['--format', 'json', 'query', sql], { cwd });
  const data = JSON.parse(out);
  return data.rows || data.items || [];
}

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true }, (err, stdout) => resolve(err ? null : stdout.toString().trim()));
  });
}

/**
 * Index a repository and return a normalized Code Atlas index.
 * @param {string} repo folder chosen by the user
 * @param {{binary?:string, incremental?:boolean, onProgress?:(msg:string)=>void}} [opts]
 */
async function indexRepository(repo, opts) {
  const o = opts || {};
  const bin = locateBinary(o.binary);
  const progress = o.onProgress || (() => {});
  const cwd = path.resolve(repo);

  const version = (await run(bin, ['version'], { cwd }).catch(() => '')).trim();
  progress(`Using ${version || 'ast-index'} (${bin})`);

  progress(o.incremental ? 'Updating index…' : 'Rebuilding index…');
  await runStreaming(bin, [o.incremental ? 'update' : 'rebuild'], { cwd }, progress);
  progress('Building symbol graph…');
  await runStreaming(bin, ['graph', 'build'], { cwd }, progress);

  progress('Reading index…');
  const metaRows = await query(bin, cwd, 'SELECT key, value FROM metadata');
  const metadata = {};
  for (const r of metaRows) metadata[r.key] = r.value;
  const files = await query(bin, cwd, 'SELECT id, path, root_path FROM files');
  const symbols = await query(bin, cwd, 'SELECT id, file_id, name, qualified_name, kind, line, end_line, parent_id, signature FROM symbols');
  const edges = await query(bin, cwd, 'SELECT source_id, target_id, confidence, candidates, ref_count, line FROM symbol_edges');
  const inheritance = await query(bin, cwd, 'SELECT child_id, parent_name, kind FROM inheritance');
  const modules = await query(bin, cwd, 'SELECT id, name, path, kind FROM modules').catch(() => []);
  const moduleDeps = await query(bin, cwd, 'SELECT module_id, dep_module_id, dep_kind FROM module_deps').catch(() => []);

  // Paths are relative to the project root ast-index detected (may differ from `repo`).
  const root = metadata.project_root || (files[0] && files[0].root_path) || cwd;
  const rootByFile = new Map(files.map((f) => [f.path, f.root_path || root]));

  progress(`Extracting docstrings from ${files.length} files…`);
  const readSource = (rel) => {
    const abs = path.join(rootByFile.get(rel) || root, rel);
    try {
      const st = fs.statSync(abs);
      if (st.size > 4 * 1024 * 1024) return null;
      return fs.readFileSync(abs, 'utf8');
    } catch (_) { return null; }
  };

  const [rev, status, branch] = await Promise.all([
    git(root, ['rev-parse', '--short', 'HEAD']),
    git(root, ['status', '--porcelain']),
    git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
  ]);
  let summary = null;
  try { summary = metadata.symbol_graph_summary ? JSON.parse(metadata.symbol_graph_summary) : null; } catch (_) { summary = null; }

  // Directories holding a package manifest become "package" nodes.
  const manifests = {};
  const dirs = new Set();
  for (const f of files) { let d = path.posix.dirname(f.path); while (d && d !== '.' && !dirs.has(d)) { dirs.add(d); d = path.posix.dirname(d); } }
  for (const d of dirs) {
    for (const m of MANIFESTS) {
      if (fs.existsSync(path.join(root, d, m))) { manifests[d] = m; break; }
    }
  }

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
  progress(`Indexed ${index.meta.counts.files} files, ${index.meta.counts.symbols} symbols, ${index.meta.counts.edges} links`);
  return index;
}

/** `ast-index graph impact` for one symbol (JSON). Returns [] on failure. */
async function graphImpact(bin, cwd, name, opts) {
  const o = opts || {};
  const args = ['--format', 'json', 'graph', 'impact', name, '--depth', String(o.depth || 3), '--limit', String(o.limit || 200)];
  if (o.inFile) args.push('--in-file', o.inFile);
  if (o.includeAmbiguous) args.push('--include-ambiguous');
  if (o.members) args.push('--members');
  try {
    const out = await run(bin, args, { cwd, timeout: 60000 });
    const data = JSON.parse(out);
    return data.items || [];
  } catch (_) {
    return [];
  }
}

module.exports = { locateBinary, indexRepository, graphImpact, run, query };
