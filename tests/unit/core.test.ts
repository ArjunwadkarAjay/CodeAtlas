/*
 * The core service without Electron: every channel of the IPC contract has a
 * handler, a host gets the events, and the main flows (state, index, parts,
 * source, rules, structural search, settings) work through invoke() alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { createCore, type HostEnv } from '../../src/core/service.js';
import { Settings } from '../../src/main/settings.js';
import { SAMPLE_REPO } from '../../src/main/paths.js';
import { CHANNELS, EVENTS } from '../../src/shared/ipc.js';

/** A temp copy of the sample project (the original stays untouched). */
function sampleCopy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-core-'));
  fs.cpSync(SAMPLE_REPO, dir, { recursive: true });
  return dir;
}

/** A host with in-memory secrets, no dialogs, and an event log. */
function host(): HostEnv & { events: { channel: string; payload: unknown }[] } {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-core-data-'));
  const secrets = new Map<string, string>();
  const events: { channel: string; payload: unknown }[] = [];
  return {
    events,
    settings: new Settings(data),
    secrets: { available: () => true, has: (n) => secrets.has(n), get: (n) => secrets.get(n) ?? null, set: (n, v) => { if (v) secrets.set(n, v); else secrets.delete(n); } },
    userDataDir: data,
    version: '0.0.0-test',
    packaged: true,
    startRepo: null,
    emit: (channel, payload) => { events.push({ channel, payload }); },
  };
}

test('every channel of the IPC contract has a handler in the core service', () => {
  const core = createCore(host());
  const have = new Set(core.channels());
  const missing = Object.values(CHANNELS).filter((c) => !have.has(c));
  assert.deepEqual(missing, []);
  core.dispose();
});

test('an unknown channel is refused', async () => {
  const core = createCore(host());
  await assert.rejects(core.invoke('nope:x'), /Unknown channel/);
  core.dispose();
});

test('index, parts, source, rules and search work through invoke() alone', { timeout: 180000 }, async () => {
  process.env.CODEATLAS_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-core-cache-'));
  const h = host();
  const core = createCore(h);
  const repo = sampleCopy();
  const state = await core.invoke(CHANNELS.getState) as { version: string; sampleRepo: string | null; aiTokenSet: boolean };
  assert.equal(state.version, '0.0.0-test');
  assert.equal(state.sampleRepo, null, 'a packaged host hides the sample repository');
  assert.equal(state.aiTokenSet, false);

  const res = await core.invoke(CHANNELS.indexRepo, repo) as { meta: { root: string; openedAs?: string } };
  assert.equal(res.meta.openedAs, path.resolve(repo));
  assert.ok(h.events.some((e) => e.channel === EVENTS.progress), 'progress reaches the host');

  const outline = await core.invoke(CHANNELS.indexPart, repo, 'outline') as Uint8Array;
  const index = JSON.parse(zlib.gunzipSync(Buffer.from(outline)).toString('utf8')) as { nodes: { kind: string }[] };
  assert.ok(index.nodes.some((n) => n.kind === 'file'), 'the stored outline lists files');

  const src = await core.invoke(CHANNELS.readSource, repo, 'README.md') as { text: string | null };
  assert.ok(src.text && src.text.length > 0);
  await assert.rejects(core.invoke(CHANNELS.readSource, repo, '../outside.txt'), /outside/);

  const rules = await core.invoke(CHANNELS.rulesList, repo) as { rules: unknown[] };
  assert.ok(rules.rules.length > 0, 'the rule set is listed');

  const found = await core.invoke(CHANNELS.patternSearch, repo, { pattern: 'function $NAME($$$) { $$$ }', language: 'typescript' }) as { matches?: unknown[]; results?: unknown[] };
  assert.ok(found && typeof found === 'object');

  const s = await core.invoke(CHANNELS.setSettings, { hideDotfiles: false }) as { hideDotfiles: boolean };
  assert.equal(s.hideDotfiles, false);
  core.dispose();
});

test('syncOptions turns settings into the same index options for every host', async () => {
  const { syncOptions } = await import('../../src/core/options.js');
  const o = syncOptions({ hideDotfiles: true, hideGitIgnored: true, otherIgnoreFiles: '.dockerignore, .npmignore', indexIgnore: 'vendor/**, dist/**', docsRules: 'public', rulesDir: '/r' });
  assert.equal(o.showHidden, false);
  assert.equal(o.hideGitIgnored, true);
  assert.deepEqual(o.ignoreFiles, ['.dockerignore', '.npmignore']);
  assert.deepEqual(o.indexIgnore, ['vendor/**', 'dist/**']);
  assert.equal(o.docs, 'public');
  assert.deepEqual(o.rulesDirs, ['/r']);
  assert.equal(syncOptions({}).docs, 'on', 'the default docs mode matches the CLI');
});
