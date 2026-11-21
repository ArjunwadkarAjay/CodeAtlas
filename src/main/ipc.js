'use strict';
/*
 * IPC handlers. Each channel validates its input; file access is limited to
 * repositories the user opened, and test commands are planned here (from
 * test file paths) rather than accepted from the renderer.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { ipcMain, dialog, app, shell } = require('electron');
const { graphImpact, locateBinary } = require('./indexer/astindex.js');
const { indexFolder } = require('./indexer/workspace.js');
const { planTests, runJobs } = require('./tests/runner.js');

function cacheFile(root) {
  const h = crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16);
  return path.join(app.getPath('userData'), 'indexes', h + '.json');
}

function within(root, rel) {
  const abs = path.resolve(root, rel);
  const r = path.resolve(root);
  return abs === r || abs.startsWith(r + path.sep) ? abs : null;
}

function registerIpc({ settings, getWin, startRepo, refreshMenu }) {
  const knownRoots = new Set();
  const runs = new Map();
  let runSeq = 0;

  const send = (ch, payload) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload); };
  const rememberRoot = (index) => { if (index && index.meta && index.meta.root && path.isAbsolute(index.meta.root)) knownRoots.add(path.resolve(index.meta.root)); };
  const requireRoot = (root) => {
    const r = root && path.resolve(root);
    if (!r || !knownRoots.has(r)) throw new Error('Unknown repository root — open or index the repository first.');
    return r;
  };

  ipcMain.handle('app:getState', () => {
    const sample = path.join(__dirname, '..', '..', 'examples', 'sample-project');
    return {
      version: app.getVersion(),
      platform: process.platform,
      settings: settings.get(),
      startRepo,
      sampleRepo: !app.isPackaged && fs.existsSync(sample) ? sample : null,
      astIndexBinary: locateBinary(settings.get().astIndexPath),
    };
  });

  ipcMain.handle('settings:set', (_e, patch) => {
    const s = settings.set(patch || {});
    refreshMenu();
    return s;
  });

  ipcMain.handle('repo:choose', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Open repository', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });

  ipcMain.handle('repo:index', async (_e, repo, opts) => {
    if (typeof repo !== 'string' || !fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) throw new Error(`Not a folder: ${repo}`);
    const o = opts || {};
    const index = await indexFolder(repo, {
      incremental: !!o.incremental,
      workspaceMode: settings.get().workspaceMode || 'auto',
      binary: settings.get().astIndexPath || undefined,
      onProgress: (msg) => send('index:progress', { repo, message: msg }),
    });
    index.meta.openedAs = path.resolve(repo);
    rememberRoot(index);
    knownRoots.add(path.resolve(repo));
    settings.addRecent(path.resolve(repo));
    refreshMenu();
    try {
      const f = cacheFile(repo);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(index));
    } catch (_) { /* cache is best effort */ }
    return index;
  });

  ipcMain.handle('repo:cached', (_e, repo) => {
    try {
      const index = JSON.parse(fs.readFileSync(cacheFile(repo), 'utf8'));
      rememberRoot(index);
      knownRoots.add(path.resolve(repo));
      return index;
    } catch (_) { return null; }
  });

  ipcMain.handle('index:open', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Load index', properties: ['openFile'], filters: [{ name: 'Code Atlas index', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Relative roots (portable indexes) are resolved against the index file.
    if (index.meta && index.meta.root && !path.isAbsolute(index.meta.root)) index.meta.root = path.resolve(path.dirname(file), index.meta.root);
    if (index.meta && index.meta.root && fs.existsSync(index.meta.root)) rememberRoot(index);
    return { path: file, index };
  });

  ipcMain.handle('proposal:open', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Load proposal', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Proposal', extensions: ['json'] }] });
    if (r.canceled) return [];
    return r.filePaths.map((p) => {
      try { return { path: p, data: JSON.parse(fs.readFileSync(p, 'utf8')) }; } catch (err) { return { path: p, error: err.message }; }
    });
  });

  ipcMain.handle('file:saveJSON', async (_e, defaultName, data) => {
    const r = await dialog.showSaveDialog(getWin(), { title: 'Save JSON', defaultPath: defaultName || 'export.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2));
    return r.filePath;
  });

  ipcMain.handle('source:read', (_e, root, rel, range) => {
    const r = requireRoot(root);
    const abs = within(r, String(rel || ''));
    if (!abs) throw new Error('Path outside repository');
    const st = fs.statSync(abs);
    if (st.size > 4 * 1024 * 1024) return { text: null, tooLarge: true };
    const text = fs.readFileSync(abs, 'utf8');
    if (!range) return { text };
    const lines = text.split(/\r?\n/);
    const a = Math.max(1, range.from | 0), b = Math.min(lines.length, range.to | 0 || lines.length);
    return { text: lines.slice(a - 1, b).join('\n'), from: a, to: b, total: lines.length };
  });

  ipcMain.handle('impact:astIndex', async (_e, root, name, opts) => {
    const r = requireRoot(root);
    return graphImpact(locateBinary(settings.get().astIndexPath), r, String(name), opts || {});
  });

  ipcMain.handle('tests:plan', (_e, root, testFiles) => {
    const r = requireRoot(root);
    const files = (testFiles || []).filter((t) => t && typeof t.path === 'string' && within(r, t.path));
    return planTests(r, files, settings.get()).map((j) => ({ cwd: path.relative(r, j.cwd) || '.', framework: j.framework, display: j.display, files: j.files, error: j.error }));
  });

  ipcMain.handle('tests:run', (_e, root, testFiles) => {
    const r = requireRoot(root);
    const files = (testFiles || []).filter((t) => t && typeof t.path === 'string' && within(r, t.path));
    const jobs = planTests(r, files, settings.get());
    const runId = ++runSeq;
    const ctl = runJobs(jobs, {
      onStart: (i, j) => send('tests:event', { runId, type: 'start', job: i, display: j.display, cwd: path.relative(r, j.cwd) || '.' }),
      onOutput: (i, stream, chunk) => send('tests:event', { runId, type: 'output', job: i, stream, chunk }),
      onJobDone: (i, res) => send('tests:event', { runId, type: 'jobDone', job: i, exitCode: res.exitCode, durationMs: res.durationMs }),
    });
    runs.set(runId, ctl);
    ctl.done.then((results) => {
      runs.delete(runId);
      send('tests:event', { runId, type: 'done', results });
    });
    return { runId, jobs: jobs.map((j) => ({ display: j.display, framework: j.framework, files: j.files, cwd: path.relative(r, j.cwd) || '.' })) };
  });

  ipcMain.handle('tests:cancel', (_e, runId) => {
    const ctl = runs.get(runId);
    if (ctl) ctl.cancel();
    return !!ctl;
  });

  ipcMain.handle('editor:open', async (_e, root, rel, line) => {
    const r = requireRoot(root);
    const abs = within(r, String(rel || ''));
    if (!abs) throw new Error('Path outside repository');
    const editor = (settings.get().editorCommand || '').trim();
    if (editor) {
      const ok = await new Promise((resolve) => {
        execFile(editor, ['-g', `${abs}:${line || 1}`], { windowsHide: true }, (err) => resolve(!err));
      });
      if (ok) return 'editor';
    }
    const err = await shell.openPath(abs);
    if (err) throw new Error(err);
    return 'system';
  });
}

module.exports = { registerIpc };
