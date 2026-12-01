/*
 * Discover tests: test cases and scenarios a repository is missing, each with its evidence, for the developer to pick.
 *
 *   requirements   EARS rows ("The system shall …") nothing verifies yet (empty or "—" Verified-by cell)
 *   docs           behaviour the inline docs promise (@throws, @example) on code no test touches
 *   complexity     the most complex functions of untested files: their paths
 *   history        untested files that fixes touch most: regression tests
 *   entry          HTTP routes and message handlers in untested files
 *   ai             scenarios the assistant suggests (atlas_submit_tests), checked against the index
 *
 * Read only. Skips are remembered with the Discover skips (ids start with "test:").
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import type { CodeAtlasIndex, IndexNode } from '../../shared/types.js';
import type { TestCandidateIpc, TestDiscoveryIpc, TestReportIpc } from '../../shared/ipc.js';
import { fileOfId } from '../../shared/model.js';
import { collectStatements } from './statements.js';
import { readCommits, summarizeCommits } from './commits.js';
import { skippedIds, skip } from './index.js';

/** A stable id from a source, a target and a text. */
const idOf = (source: string, target: string, text: string) => `test:${source}:${target}:${crypto.createHash('sha1').update(text).digest('hex').slice(0, 8)}`;
/** The callable kinds a test can call. */
const CALLABLE = new Set(['function', 'method', 'constructor', 'component']);

/** Is the line of an EARS row unverified (its last cell empty or a dash)? */
function unverified(line: string): boolean {
  const cells = line.split('|').map((c) => c.trim()).filter((c, i, a) => !(i === 0 && c === '') && !(i === a.length - 1 && c === ''));
  if (cells.length < 4) return false;
  return /^(—|-|–|)$/.test(cells[cells.length - 1]);
}

/** The test candidates of a repository (without the assistant's), most important first. */
export function testCandidates(root: string, index: CodeAtlasIndex, report: TestReportIpc, o: { noHistory?: boolean } = {}): TestCandidateIpc[] {
  const out: TestCandidateIpc[] = [];
  const nodes = new Map(index.nodes.map((n) => [n.id, n]));
  /** Does a test reach the file (or does coverage run it)? */
  const isTested = (file: string) => !!report.testedBy[file] || ((nodes.get(file)?.fileMetrics?.cov || 0) > 0);
  const sources = new Set(index.nodes.filter((n) => n.kind === 'file' && !n.test && n.fileMetrics && n.fileMetrics.functions > 0).map((n) => n.path || n.id));
  /** A source file with functions that no test reaches. */
  const untested = (file: string) => sources.has(file) && !isTested(file);

  // requirements nothing verifies
  try {
    const { statements } = collectStatements(root, index);
    const lines = new Map<string, string[]>();
    for (const s of statements) {
      if (!s.id || !/^[A-Z][A-Z0-9]*-[\w-]+$/.test(s.id)) continue;
      let l = lines.get(s.file);
      if (!l) { try { l = fs.readFileSync(path.join(root, s.file), 'utf8').split('\n'); } catch { l = []; } lines.set(s.file, l); }
      if (!unverified(l[s.line - 1] || '')) continue;
      const target = s.refs.paths.find((p) => sources.has(p)) || s.refs.paths[0] || s.file;
      out.push({ id: idOf('requirements', s.id, s.text), source: 'requirements', title: `${s.id}: ${s.text.replace(/\s+/g, ' ').slice(0, 160)}`,
        target: { file: target, symbol: s.refs.symbols[0] }, why: `A requirement with nothing in its "Verified by" column (${s.file}:${s.line}).`, cites: [{ file: s.file, line: s.line, text: s.text.slice(0, 200) }], priority: 'high' });
      if (out.filter((c) => c.source === 'requirements').length >= 25) break;
    }
  } catch { /* no docs */ }

  // documented behaviour on untested code
  for (const n of index.nodes) {
    if (!CALLABLE.has(n.kind) || n.test || !n.doc) continue;
    const file = fileOfId(n.id);
    if (!untested(file)) continue;
    for (const t of n.doc.throws || []) {
      const what = [t.name, t.description].filter(Boolean).join(' ').trim();
      out.push({ id: idOf('docs', n.id, 'throws ' + what), source: 'docs', title: `${n.name} throws ${what || 'as documented'}`, scenario: { when: `${n.name} gets the input its docs say is invalid`, then: `it throws ${what || 'the documented error'}` },
        target: { file, symbol: n.id }, why: 'The docstring documents this error; no test checks it.', priority: 'high' });
    }
    for (const t of (n.doc.tags || []).filter((x) => /^example/i.test(x.tag || x.name))) {
      out.push({ id: idOf('docs', n.id, 'example ' + t.description), source: 'docs', title: `${n.name}: the documented example gives the documented result`, scenario: { when: (t.description || '').replace(/\s+/g, ' ').slice(0, 140) },
        target: { file, symbol: n.id }, why: 'The docstring has an example; turn it into a test so it stays true.', priority: 'medium' });
    }
  }

  // complex functions in untested files
  const complex = index.nodes.filter((n) => CALLABLE.has(n.kind) && !n.test && n.metrics && n.metrics.cc >= 10 && untested(fileOfId(n.id)))
    .sort((a, b) => b.metrics!.cc - a.metrics!.cc).slice(0, 15);
  for (const n of complex) {
    const doc = n.doc ? (n.doc.summary || n.doc.text || '').replace(/\s+/g, ' ').slice(0, 140) : '';
    out.push({ id: idOf('complexity', n.id, String(n.metrics!.cc)), source: 'complexity', title: `Cover the ${n.metrics!.cc} paths of ${n.name}`, scenario: doc ? { then: doc } : undefined,
      target: { file: fileOfId(n.id), symbol: n.id }, why: `Cyclomatic complexity ${n.metrics!.cc} and no test reaches its file: each path is a case that can break unnoticed.`, priority: n.metrics!.cc >= 20 ? 'high' : 'medium' });
  }

  // untested files that fixes touch most
  if (!o.noHistory) {
    try {
      const h = summarizeCommits(readCommits(root));
      for (const f of h.fixFiles.filter((x) => untested(x.file) && x.fixes >= 2).slice(0, 10)) {
        out.push({ id: idOf('history', f.file, String(f.fixes)), source: 'history', title: `Regression tests for ${f.file}`, target: { file: f.file },
          why: `Fixed in ${f.fixes} commits in the last year and no test covers it: the bugs fixed there can come back.`, priority: f.fixes >= 4 ? 'high' : 'medium' });
      }
    } catch { /* no git */ }
  }

  // entry points: routes and message handlers in untested files
  for (const n of index.nodes) {
    if (n.test || !n.routes || !n.routes.length) continue;
    const file = fileOfId(n.id);
    if (!untested(file)) continue;
    for (const r of n.routes.slice(0, 3)) {
      out.push({ id: idOf('entry', n.id, `${r.method} ${r.path}`), source: 'entry', title: `${r.method || 'ANY'} ${r.path} — ${n.name}`, scenario: { when: `a request ${r.method || ''} ${r.path} arrives`.replace(/\s+/g, ' '), then: 'it answers as the handler promises (status, body), and rejects bad input' },
        target: { file, symbol: n.id }, why: 'An entry point of the service that no test calls.', priority: 'medium' });
    }
  }
  const consumers = new Set(index.edges.filter((e) => e.relation === 'messages').map((e) => e.to));
  for (const id of consumers) {
    const n = nodes.get(id) as IndexNode | undefined;
    if (!n || n.test || !untested(fileOfId(id))) continue;
    out.push({ id: idOf('entry', id, 'message'), source: 'entry', title: `${n.name} handles its message`, scenario: { when: 'the message it consumes arrives', then: 'it updates state or replies as documented' },
      target: { file: fileOfId(id), symbol: id }, why: 'A message handler no test exercises.', priority: 'medium' });
  }
  const rank = { high: 0, medium: 1, low: 2 };
  const seen = new Set<string>();
  return out.filter((c) => !seen.has(c.id) && seen.add(c.id)).sort((a, b) => rank[a.priority] - rank[b.priority]);
}

const fromAi = new Map<string, TestCandidateIpc[]>();
/** Keep the assistant's scenarios for a repository (they are listed with the others until the app restarts). */
export function setAiTestCandidates(root: string, cands: TestCandidateIpc[]): void {
  const key = path.resolve(root);
  const have = (fromAi.get(key) || []).filter((c) => !cands.some((x) => x.id === c.id));
  fromAi.set(key, [...have, ...cands]);
}

/** Discover tests: the candidates and the assistant's scenarios, minus the skipped ones. */
export function discoverTests(root: string, index: CodeAtlasIndex, report: TestReportIpc, stateDir: string, o: { noHistory?: boolean } = {}): TestDiscoveryIpc {
  const skipped = skippedIds(stateDir, root);
  const all = [...testCandidates(root, index, report, o), ...(fromAi.get(path.resolve(root)) || [])];
  return { candidates: all.filter((c) => !skipped.has(c.id)), skipped: all.filter((c) => skipped.has(c.id)).length };
}

/** Skip test candidates (or bring every skipped test candidate back with `reset`; rule skips are kept). */
export function skipTests(stateDir: string, root: string, ids: string[], reset = false): number {
  if (!reset) return skip(stateDir, root, ids.filter((i) => i.startsWith('test:')));
  const keep = [...skippedIds(stateDir, root)].filter((i) => !i.startsWith('test:'));
  return skip(stateDir, root, keep, true);
}

/** One scenario as the assistant submits it. */
export interface SubmittedScenario { title: string; target: string; symbol?: string; given?: string; when?: string; then?: string; why?: string; source?: string; cites?: { file: string; line?: number; text: string }[]; priority?: string }

/** Check a submitted scenario: a behaviour (title and when / then, or a long enough title) on a target the index knows. */
export function checkScenario(index: CodeAtlasIndex, s: SubmittedScenario): { ok: true; candidate: TestCandidateIpc } | { ok: false; error: string } {
  const title = String(s.title || '').trim();
  if (title.length < 8) return { ok: false, error: 'Give it a title that names the behaviour (e.g. "free shipping applies above $50 after discounts").' };
  const t = String(s.target || '').replace(/^\.\//, '');
  const known = index.nodes.find((n) => n.id === t || n.path === t);
  if (!known) return { ok: false, error: `"${t}" is not in the index: give a repo-relative file path or a node id from atlas_search.` };
  const file = fileOfId(known.id), symbol = s.symbol && index.nodes.some((n) => n.id === s.symbol) ? s.symbol : known.kind !== 'file' ? known.id : undefined;
  const pr = s.priority === 'high' || s.priority === 'low' ? s.priority : 'medium';
  return { ok: true, candidate: { id: idOf('ai', file + (symbol || ''), title), source: 'ai', title: title.slice(0, 200), scenario: s.given || s.when || s.then ? { given: s.given, when: s.when, then: s.then } : undefined,
    target: { file, symbol }, why: String(s.why || 'Suggested by the assistant.').slice(0, 400), cites: Array.isArray(s.cites) ? s.cites.slice(0, 3) : undefined, priority: pr } };
}

/** Where accepted scenarios are kept for the app to read. */
export const TESTS_OUT = 'tests.json';
/** Append accepted scenarios to the session's tests.json. */
export function saveScenarios(outDir: string, cands: TestCandidateIpc[]): void {
  const f = path.join(outDir, TESTS_OUT);
  let all: TestCandidateIpc[] = [];
  try { all = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { all = []; }
  for (const c of cands) { all = all.filter((x) => x.id !== c.id); all.push(c); }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(all, null, 2));
}
/** The scenarios an assistant session accepted. */
export function readScenarios(outDir: string): TestCandidateIpc[] {
  try { return JSON.parse(fs.readFileSync(path.join(outDir, TESTS_OUT), 'utf8')); } catch { return []; }
}
