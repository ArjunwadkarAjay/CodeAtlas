/*
 * The test suite of a repository, read from its index and its test files: every test case with what it checks
 * (its doc comment or docstring, else its name), how many assertions it makes, which code it tests, and how the
 * tests are spread over the layers (design.yml) and modules (top folders) — with coverage where a report exists.
 *
 * Test cases come from the test files' text: test( / it( / describe( in JS and TS, def test_ in Python, func Test in
 * Go, @Test methods in Java / Kotlin / C#, it / describe in Ruby. Nothing is written; this only reads.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { CodeAtlasIndex, IndexNode } from '../shared/types.js';
import { fileOfId } from '../shared/model.js';

import type { TestCaseIpc as TestCase, TestFileIpc as TestFile, TestGroupIpc as TestGroup, TestReportIpc as TestReport } from '../shared/ipc.js';
export type { TestCase, TestFile, TestGroup, TestReport };

/** Assertion calls in most test frameworks. */
const ASSERT = /\b(assert\w*|expect|raises\(|should\b|t\.(?:Error|Errorf|Fatal|Fatalf|Fail)\b|require\.\w+|assertThat|XCTAssert\w*|Assert\.\w+|verify\()/g;
/** Files whose language is not code (never source files for coverage). */
const NOT_CODE = new Set(['md', 'markdown', 'json', 'yml', 'yaml', 'text', 'gitignore', 'toml', 'xml', 'html', 'css', 'svg', 'lock']);

/** The comment right above a line (JSDoc, // lines, # lines), joined into one sentence, or undefined. */
function commentAbove(lines: string[], i: number): string | undefined {
  const out: string[] = [];
  let j = i - 1;
  while (j >= 0 && /^\s*(@\w+|\[\w+)/.test(lines[j])) j--; // annotations (@Test, [Fact]) sit between the comment and the method
  if (j >= 0 && /\*\/\s*$/.test(lines[j])) {
    for (; j >= 0; j--) { out.unshift(lines[j]); if (/\/\*/.test(lines[j])) break; }
    const text = out.join(' ').replace(/\/\*\*?|\*\//g, '').replace(/^\s*\*\s?/gm, '').replace(/\s*\*\s+/g, ' ').replace(/@\w+.*$/, '');
    return text.replace(/\s+/g, ' ').trim() || undefined;
  }
  for (; j >= 0 && /^\s*(\/\/|#)(?!!)/.test(lines[j]); j--) out.unshift(lines[j].replace(/^\s*(\/\/+|#+)\s?/, ''));
  const t = out.join(' ').replace(/\s+/g, ' ').trim();
  return t || undefined;
}

/** A Python docstring right after a def (one or more lines), or undefined. */
function docstringAfter(lines: string[], i: number): string | undefined {
  const first = (lines[i + 1] || '').trim();
  const m = /^[rubf]*("""|''')(.*)$/i.exec(first);
  if (!m) return undefined;
  const q = m[1];
  if (m[2].includes(q)) return m[2].slice(0, m[2].indexOf(q)).trim() || undefined;
  const out = [m[2]];
  for (let j = i + 2; j < lines.length && j < i + 20; j++) { const l = lines[j]; if (l.includes(q)) { out.push(l.slice(0, l.indexOf(q))); break; } out.push(l); }
  return out.join(' ').replace(/\s+/g, ' ').trim() || undefined;
}

/** The test cases of one test file's text, by language (from the file extension). */
export function parseTestCases(file: string, text: string): TestCase[] {
  const lines = text.split('\n');
  const ext = path.extname(file).toLowerCase();
  const found: { name: string; line: number; suite?: boolean; doc?: string }[] = [];
  lines.forEach((l, i) => {
    let m: RegExpExecArray | null;
    if (/\.(m|c)?[jt]sx?$/.test(ext)) {
      if ((m = /^\s*(describe|suite|context|it|test|specify)(?:\.(?:only|skip|todo|concurrent|each\([^)]*\)))?\s*\(\s*(['"`])((?:\\.|(?!\2).)*)\2/.exec(l))) {
        found.push({ name: m[3], line: i + 1, suite: /^(describe|suite|context)$/.test(m[1]), doc: commentAbove(lines, i) });
      }
    } else if (ext === '.py') {
      if ((m = /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/.exec(l))) found.push({ name: m[1], line: i + 1, doc: docstringAfter(lines, i) || commentAbove(lines, i) });
      else if ((m = /^\s*class\s+(Test\w*)\b/.exec(l))) found.push({ name: m[1], line: i + 1, suite: true, doc: docstringAfter(lines, i) || commentAbove(lines, i) });
    } else if (ext === '.go') {
      if ((m = /^func\s+(Test\w+|Benchmark\w+|Example\w*)\s*\(/.exec(l))) found.push({ name: m[1], line: i + 1, doc: commentAbove(lines, i) });
    } else if (/\.(java|kt|kts|cs|scala)$/.test(ext)) {
      const prev = lines.slice(Math.max(0, i - 3), i).join('\n');
      if (/@(Test|ParameterizedTest|RepeatedTest)\b|\[(Fact|Theory|Test|TestMethod)\]/.test(prev) && (m = /\b(?:fun|void|public|private|async|Task)\s+(?:\w+\s+)*?`?(\w[\w ]*?)`?\s*\(/.exec(l))) {
        found.push({ name: m[1], line: i + 1, doc: commentAbove(lines, i) });
      }
    } else if (ext === '.rb') {
      if ((m = /^\s*(describe|context|it|specify)\s+(['"])(.+?)\2/.exec(l))) found.push({ name: m[3], line: i + 1, suite: m[1] !== 'it' && m[1] !== 'specify', doc: commentAbove(lines, i) });
    } else if (ext === '.rs') {
      if (/#\[(tokio::)?test\]/.test(lines[i - 1] || '') && (m = /fn\s+(\w+)\s*\(/.exec(l))) found.push({ name: m[1], line: i + 1, doc: commentAbove(lines, i - 1) });
    }
  });
  // assertions between a case and the next one
  return found.map((c, k) => {
    const end = k + 1 < found.length ? found[k + 1].line - 1 : lines.length;
    const body = c.suite ? '' : lines.slice(c.line - 1, end).join('\n');
    return { ...c, assertions: c.suite ? 0 : (body.match(ASSERT) || []).length };
  });
}

/** The layer of a file from design.yml (the deepest folder or file the layer map names). */
function layerOf(map: Record<string, string>, file: string): string | null {
  for (let p = file; p; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') { if (map[p]) return map[p]; if (!p.includes('/')) break; }
  return null;
}

/** The module of a file: its top folder, one level deeper under src / lib / packages / apps / services. */
export function moduleOf(file: string): string {
  const parts = file.split('/');
  if (parts.length < 2) return '(root)';
  if (/^(src|lib|packages|apps|services|modules|internal|pkg|cmd|app)$/.test(parts[0]) && parts.length > 2) return parts.slice(0, 2).join('/');
  return parts[0];
}

/** Read the test suite of a repository from its index (and the test files' text under `root`). */
export function testReport(root: string, index: CodeAtlasIndex): TestReport {
  const nodes = new Map(index.nodes.map((n) => [n.id, n]));
  const files = index.nodes.filter((n) => n.kind === 'file');
  /** A code file with functions (not markdown, data or config). */
  const isCode = (n: IndexNode) => !!n.language && !NOT_CODE.has(n.language) && !!n.fileMetrics && n.fileMetrics.functions > 0;
  const testFiles = files.filter((n) => n.test && n.language && !NOT_CODE.has(n.language));
  const source = files.filter((n) => !n.test && isCode(n));
  // tested_by: code → test; both ends rolled up to their files
  const covers = new Map<string, Set<string>>(), testedBy = new Map<string, Set<string>>();
  for (const e of index.edges) {
    if (e.relation !== 'tested_by') continue;
    const src = fileOfId(e.from), tst = fileOfId(e.to);
    const sn = nodes.get(src);
    if (!sn || sn.test || src === tst) continue;
    (covers.get(tst) || covers.set(tst, new Set()).get(tst)!).add(src);
    (testedBy.get(src) || testedBy.set(src, new Set()).get(src)!).add(tst);
  }
  const out: TestFile[] = [];
  for (const t of testFiles) {
    let text = '';
    const abs = path.resolve(root, t.path || t.id);
    if (abs.startsWith(path.resolve(root) + path.sep)) { try { const st = fs.statSync(abs); if (st.size < 1_000_000) text = fs.readFileSync(abs, 'utf8'); } catch { /* not on disk (loaded index) */ } }
    let cases = text ? parseTestCases(t.path || t.id, text) : [];
    // a test case the indexer knows (Python test_…, kind test) but the text did not give
    if (!cases.length) cases = index.nodes.filter((n) => n.parent === t.id && n.kind === 'test').map((n) => ({ name: n.name, line: n.line || 1, doc: n.doc ? (n.doc.summary || n.doc.text) : undefined, assertions: 0 }));
    out.push({ file: t.path || t.id, language: t.language, loc: t.fileMetrics ? t.fileMetrics.loc : text.split('\n').length, cases, covers: [...(covers.get(t.id) || [])].sort() });
  }
  out.sort((a, b) => a.file.localeCompare(b.file));
  const real = out.flatMap((f) => f.cases.filter((c) => !c.suite));
  const withCov = source.filter((n) => n.fileMetrics && n.fileMetrics.cov != null);
  /** Line-weighted average coverage of files. */
  const avg = (list: IndexNode[]) => { const w = list.reduce((s, n) => s + (n.fileMetrics!.loc || 1), 0); return w ? Math.round(list.reduce((s, n) => s + n.fileMetrics!.cov! * (n.fileMetrics!.loc || 1), 0) / w) : null; };
  // cases per source file, through the files that test it
  const casesOf = new Map(out.map((f) => [f.file, f.cases.filter((c) => !c.suite).length]));
  /** Spread the source files over groups (layers or modules). */
  const group = (keyOf: (file: string) => string | null): TestGroup[] => {
    const g = new Map<string, IndexNode[]>();
    for (const n of source) { const k = keyOf(n.path || n.id); if (k) (g.get(k) || g.set(k, []).get(k)!).push(n); }
    return [...g.entries()].map(([name, list]) => {
      const tested = list.filter((n) => testedBy.has(n.id) || (n.fileMetrics && (n.fileMetrics.cov || 0) > 0));
      const tfiles = new Set(list.flatMap((n) => [...(testedBy.get(n.id) || [])]));
      const untested = list.filter((n) => !tested.includes(n)).sort((a, b) => (b.fileMetrics!.cc || 0) - (a.fileMetrics!.cc || 0)).slice(0, 8).map((n) => n.path || n.id);
      const cov = list.filter((n) => n.fileMetrics && n.fileMetrics.cov != null);
      return { name, sourceFiles: list.length, tested: tested.length, cases: [...tfiles].reduce((s, f) => s + (casesOf.get(nodes.get(f)?.path || f) || 0), 0), coverage: cov.length ? avg(cov) : null, untested };
    }).sort((a, b) => b.sourceFiles - a.sourceFiles);
  };
  const layerMap = (index.design && index.design.layerOf) || {};
  return {
    files: out,
    totals: {
      testFiles: out.length, cases: real.length, documented: real.filter((c) => c.doc).length, noAssert: real.filter((c) => c.assertions === 0).length,
      sourceFiles: source.length, testedFiles: source.filter((n) => testedBy.has(n.id) || (n.fileMetrics && (n.fileMetrics.cov || 0) > 0)).length,
      testLoc: out.reduce((s, f) => s + f.loc, 0), codeLoc: source.reduce((s, n) => s + (n.fileMetrics ? n.fileMetrics.loc : 0), 0),
      coverage: withCov.length ? avg(withCov) : null, coverageFiles: withCov.length,
    },
    layers: Object.keys(layerMap).length ? group((f) => layerOf(layerMap, f)) : [],
    modules: group(moduleOf),
    testedBy: Object.fromEntries([...testedBy].map(([k, v]) => [nodes.get(k)?.path || k, [...v].map((x) => nodes.get(x)?.path || x).sort()])),
  };
}

/** The test report as markdown for the assistant: totals, groups and test files with their cases — or, with a scope, the tests in or of that folder / file. */
export function testsMarkdown(r: TestReport, scope: string | null): string {
  const t = r.totals;
  const lines: string[] = [];
  /** Is a file inside the scope (or is there no scope)? */
  const inScope = (f: string) => !scope || f === scope || f.startsWith(scope.replace(/\/$/, '') + '/');
  lines.push(`# Tests${scope ? ` — ${scope}` : ''}`, '', `${t.cases} test cases in ${t.testFiles} files; ${t.testedFiles}/${t.sourceFiles} source files tested; ${t.documented}/${t.cases} described; ${t.noAssert} without assertions; coverage ${t.coverage == null ? 'unknown (no report)' : t.coverage + '%'}.`);
  if (!scope) {
    lines.push('', '## By module', ...r.modules.map((g) => `- ${g.name}: ${g.tested}/${g.sourceFiles} files tested, ${g.cases} cases${g.coverage != null ? `, ${g.coverage}% covered` : ''}${g.untested.length ? `; untested: ${g.untested.slice(0, 5).join(', ')}` : ''}`));
    if (r.layers.length) lines.push('', '## By layer', ...r.layers.map((g) => `- ${g.name}: ${g.tested}/${g.sourceFiles} files tested, ${g.cases} cases${g.untested.length ? `; untested: ${g.untested.slice(0, 5).join(', ')}` : ''}`));
  } else {
    const tested = Object.entries(r.testedBy).filter(([f]) => inScope(f));
    const sources = new Set(tested.map(([f]) => f));
    const untested = r.modules.flatMap((g) => g.untested).filter(inScope);
    lines.push('', '## Source files and their tests', ...tested.slice(0, 40).map(([f, ts]) => `- ${f} ← ${ts.join(', ')}`), ...(untested.length ? ['', '## Untested (most complex first)', ...untested.map((f) => `- ${f}`)] : []));
    if (!sources.size && !untested.length) lines.push('', 'No source files here have tests or are listed as untested.');
  }
  const files = r.files.filter((f) => f.cases.length && (!scope || inScope(f.file) || f.covers.some(inScope)));
  lines.push('', '## Test files', ...files.slice(0, 40).flatMap((f) => [`### ${f.file}${f.covers.length ? ` (tests ${f.covers.slice(0, 6).join(', ')})` : ''}`, ...f.cases.slice(0, 30).map((c) => `- ${c.suite ? '[suite] ' : ''}${c.name} (line ${c.line}${c.suite ? '' : `, ${c.assertions} assertions`})${c.doc ? ` — ${c.doc}` : ' — no description'}`)]));
  if (files.length > 40) lines.push(`… ${files.length - 40} more test files`);
  return lines.join('\n');
}
