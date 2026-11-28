/*
 * Rules a project's documentation states: README, CONTRIBUTING, AGENTS.md /
 * CLAUDE.md, docs/, ADRs, .github templates and the OpenWiki wiki pages.
 * Sentences with the normative words of RFC 2119 / BCP 14 ("must", "shall",
 * "should", "never", "always", "do not", "only … through") are statements;
 * EARS requirement rows ("The system shall …") and ADR "Decision" sections are
 * read as such. A statement that forbids one folder or file from depending on
 * another becomes a design.yml `forbid:` suggestion, checked against the code;
 * the others are listed as "stated but not enforced" (the assistant can turn
 * them into rules). Read-only.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { CodeAtlasIndex, IndexNode } from '../../shared/types.js';
import type { Candidate } from '../../shared/discover.js';
import { DEPENDENCY_RELATIONS, type DesignConfig } from '../../shared/design.js';
import { wikiPages } from '../openwiki.js';

/** One normative statement found in the docs. */
export interface Statement {
  file: string;
  line: number;
  /** the headings above it, outermost first */
  heading: string[];
  text: string;
  strength: 'must' | 'should';
  /** EARS row id (e.g. RUL-001) or "decision" for an ADR decision */
  id?: string;
  /** code the statement names: files and folders, and symbols */
  refs: { paths: string[]; symbols: string[] };
  /** from the docs wiki */
  wiki?: boolean;
}

/** Files that hold project rules and conventions. */
const DOC_NAME = /(^|\/)(README|CONTRIBUTING|AGENTS|CLAUDE|GEMINI|ARCHITECTURE|CONVENTIONS|STYLE(GUIDE)?|CODING[_-]?(STANDARDS|GUIDELINES)|DEVELOPMENT|HACKING|SECURITY)[^/]*\.md$/i;
const DOC_DIR = /(^|\/)(docs?|adr|decisions|\.github)\//i;
/** Not the project's own rules: examples, fixtures, vendored code, changelogs. */
const NOT_DOCS = /(^|\/)(node_modules|vendor|third_party|examples?|samples?|fixtures|tests?|dist|build)\/|(^|\/)CHANGELOG[^/]*\.md$/i;
const NORMATIVE = /\b(must(?:n't| not)?|shall(?: not)?|should(?:n't| not)?|never|always|do not|don't|required|forbidden|not allowed|only (?:through|via|in|from|on|with))\b/i;
const MUST = /\b(must|shall|never|always|do not|don't|required|forbidden|not allowed|only)\b/i;
/** "X must not import / depend on / use Y" (the negation, then a dependency verb). */
const FORBIDS = /\b(must not|mustn't|shall not|never|do not|don't|should not|shouldn't|cannot|can't|not allowed to|may not)\b[^.;]{0,60}?\b(import|depend|use|call|reach|access|require|reference|touch)/i;

/** The documentation files of a repository (from the index, so ignored files stay out). */
export function docFiles(index: CodeAtlasIndex): string[] {
  return index.nodes.filter((n) => n.kind === 'file' && n.path && /\.mdx?$/i.test(n.path) && (DOC_NAME.test(n.path) || DOC_DIR.test(n.path)) && !NOT_DOCS.test(n.path))
    .map((n) => n.path as string).sort().slice(0, 400);
}

/** Resolve a backticked or plain path / name to code in the index. */
function resolver(index: CodeAtlasIndex): (token: string) => { path?: string; symbol?: string } {
  const paths = new Set<string>(), names = new Map<string, string>();
  for (const n of index.nodes) {
    if ((n.kind === 'file' || n.kind === 'dir' || n.kind === 'package') && n.id) paths.add(n.id);
    else if (n.name && !n.test && n.kind !== 'variable' && n.kind !== 'field') { const short = n.name.replace(/^.*[.:]/, ''); if (!names.has(short)) names.set(short, n.id); }
  }
  const all = [...paths];
  return (raw: string) => {
    const t = raw.trim().replace(/^\.\//, '').replace(/\/+$/, '').replace(/[(),;:]+$/, '');
    if (!t || t.length > 200) return {};
    if (paths.has(t)) return { path: t };
    if (t.includes('/')) { const hit = all.filter((p) => p.endsWith('/' + t)); if (hit.length === 1) return { path: hit[0] }; }
    const sym = t.replace(/\(\)$/, '').replace(/^.*\./, '');
    if (/^[A-Za-z_$][\w$]*$/.test(sym) && sym.length > 2 && names.has(sym)) return { symbol: names.get(sym) };
    return {};
  };
}

/** Split a paragraph into sentences (keeping `code spans` whole). */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z`*"(])/).map((s) => s.trim()).filter(Boolean);
}

/** The normative statements of one Markdown text. */
export function extractStatements(file: string, text: string, resolve: (t: string) => { path?: string; symbol?: string }, wiki = false): Statement[] {
  const out: Statement[] = [];
  const heading: string[] = [];
  let fence = false, inDecision = false;
  const lines = text.replace(/^---[\s\S]*?\n---\n/, (m) => '\n'.repeat(m.split('\n').length - 1)).split('\n');
  /** Keep a sentence when it is normative, with the code it names. */
  const add = (line: number, raw: string, id?: string) => {
    const t = raw.replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim();
    if (t.length < 12 || t.length > 400 || !NORMATIVE.test(t)) return;
    const refs = { paths: [] as string[], symbols: [] as string[] };
    const tokens = [...t.matchAll(/`([^`]+)`/g)].map((m) => m[1]).concat([...t.matchAll(/(?:^|\s)((?:[\w.-]+\/)+[\w.-]+)/g)].map((m) => m[1]));
    for (const tok of tokens) { const r = resolve(tok); if (r.path && !refs.paths.includes(r.path)) refs.paths.push(r.path); if (r.symbol && !refs.symbols.includes(r.symbol)) refs.symbols.push(r.symbol); }
    out.push({ file, line, heading: heading.slice(), text: t, strength: MUST.test(t) ? 'must' : 'should', id: id || (inDecision ? 'decision' : undefined), refs, wiki: wiki || undefined });
  };
  // A paragraph or list item can wrap over several lines: join them before splitting sentences.
  let para: { line: number; text: string } | null = null;
  /** Split the buffered paragraph into sentences. */
  const flush = () => { if (para) for (const s of sentences(para.text)) add(para.line, s); para = null; };
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (/^\s*(```|~~~)/.test(line)) { flush(); fence = !fence; return; }
    if (fence) return;
    if (!line.trim()) { flush(); return; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flush(); heading.length = h[1].length - 1; heading[h[1].length - 1] = h[2].trim(); inDecision = /\bdecision\b/i.test(h[2]); return; }
    if (/^\*\*(Decision|Consequences):\*\*/.test(line)) { flush(); inDecision = true; }
    if (/^\s*\|/.test(line)) {
      flush();
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) return;
      const cells = line.split('|').map((c) => c.trim()).filter((c, k, a) => !(k === 0 && !c) && !(k === a.length - 1 && !c));
      const ears = cells.find((c) => /\b(shall|must)\b/i.test(c));
      if (ears) add(i + 1, ears, /^[A-Z][A-Z0-9]*-\d+$/.test(cells[0]) ? cells[0] : undefined);
      return;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
    const body = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^>\s*/, '').trim();
    if (item || !para) { flush(); para = { line: i + 1, text: body }; } else para.text += ' ' + body;
  });
  flush();
  return out;
}

/** Every normative statement of the repository's docs and wiki. */
export function collectStatements(root: string, index: CodeAtlasIndex): { statements: Statement[]; files: number; wikiPages: number } {
  const resolve = resolver(index);
  const statements: Statement[] = [];
  const files = docFiles(index);
  for (const f of files) {
    let text = '';
    try { const st = fs.statSync(path.join(root, f)); if (st.size > 512_000) continue; text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    statements.push(...extractStatements(f, text, resolve));
  }
  let pages: { page: string }[] = [];
  try { pages = wikiPages(root); } catch { pages = []; }
  for (const p of pages.slice(0, 400)) {
    if (files.includes(p.page)) continue;
    try { statements.push(...extractStatements(p.page, fs.readFileSync(path.join(root, p.page), 'utf8'), resolve, true)); } catch { /* unreadable */ }
  }
  return { statements, files: files.length, wikiPages: pages.length };
}

/** How much a file's statements are project rules (guardrail files over implementation notes). */
function ruleWeight(file: string): number {
  const base = file.split('/').pop() || file;
  if (/^(AGENTS|CLAUDE|GEMINI|CONTRIBUTING|SECURITY|CONVENTIONS|STYLE(GUIDE)?|CODING[_-]?(STANDARDS|GUIDELINES))/i.test(base)) return 3;
  if (/(^|\/)(adr|decisions)\//i.test(file) || /^README/i.test(base) || /^ARCHITECTURE/i.test(base)) return 2;
  if (/^(lld|hld|techstack|terms)\.md$/i.test(base) || /(^|\/)ears\//i.test(file)) return 0.5;
  return 1;
}

/** A glob for a path in the index: a folder's whole subtree, or the file itself. */
function globOf(index: CodeAtlasIndex, p: string): string {
  const n = index.nodes.find((x) => x.id === p);
  return n && n.kind !== 'file' ? `${p}/**` : p;
}

/** File dependencies resolved through imports or types (as the design analysis counts them). */
function fileDeps(index: CodeAtlasIndex): { from: string; to: string; line?: number }[] {
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  /** The file a node is in. */
  const fileOf = (id: string): IndexNode | undefined => { let n = byId.get(id); while (n && n.kind !== 'file') n = n.parent ? byId.get(n.parent) : undefined; return n; };
  const out = new Map<string, { from: string; to: string; line?: number }>();
  for (const e of index.edges) {
    if (!DEPENDENCY_RELATIONS.has(e.relation) || (e.relation !== 'imports' && e.confidence !== 'typed')) continue;
    const a = fileOf(e.from), b = fileOf(e.to);
    if (!a || !b || a.id === b.id || a.test || b.test) continue;
    const k = `${a.id}\u0000${b.id}`;
    if (!out.has(k)) out.set(k, { from: a.id, to: b.id, line: e.line });
  }
  return [...out.values()];
}

/** Does a path fall under a folder or equal a file? */
const under = (p: string, base: string) => p === base || p.startsWith(base + '/');

/**
 * Candidates from the statements: `forbid:` suggestions for "X must not depend on Y" (checked against the code,
 * flagged when design.yml allows it), and the other "must" statements that name code as "stated but not enforced".
 */
export function statementCandidates(index: CodeAtlasIndex, found: Statement[], cfg: DesignConfig): Candidate[] {
  const out: Candidate[] = [];
  const deps = fileDeps(index);
  const forbidden = new Set((cfg.forbid || []).map((f) => `${f.from.join(',')}>${f.to.join(',')}`));
  /** The design.yml layer a path is in. */
  const layerOf = (p: string) => (cfg.layers || []).find((l) => l.paths.some((g) => g.replace(/\/\*\*$/, '') === p || p.startsWith(g.replace(/\/?\*\*$/, '') + '/')));
  const used = new Set<Statement>();
  for (const s of found) {
    if (s.refs.paths.length < 2) continue;
    const m = FORBIDS.exec(s.text);
    if (!m) continue;
    // the path named before the negation depends on the one named after the verb
    const at = (p: string) => { const short = p.split('/').slice(-2).join('/'); const i = s.text.indexOf(short); return i < 0 ? s.text.indexOf(p.split('/').pop() || p) : i; };
    const neg = m.index;
    const before = s.refs.paths.filter((p) => at(p) >= 0 && at(p) < neg);
    // the forbidden targets are in the same clause ("…; go through X" names the allowed way, not a target)
    const rest = s.text.slice(neg + m[0].length);
    const stop = rest.search(/[;—]|\s(but|instead|use|go through|via|through)\s/i);
    const clauseEnd = stop < 0 ? s.text.length : neg + m[0].length + stop;
    const after = s.refs.paths.filter((p) => at(p) > neg + m[1].length && at(p) < clauseEnd);
    if (!before.length || !after.length) continue;
    const from = [globOf(index, before[0])], to = after.map((p) => globOf(index, p));
    const key = `${from.join(',')}>${to.join(',')}`;
    if (forbidden.has(key)) continue;
    const bad = deps.filter((d) => under(d.from, before[0]) && after.some((p) => under(d.to, p)));
    const la = layerOf(before[0]), lbs = after.map(layerOf).filter(Boolean);
    const conflict = la && lbs.some((lb) => lb && (cfg.allow || []).some((a) => a.from === la.name && a.to.includes(lb.name)));
    used.add(s);
    out.push({
      id: `forbid:${key}`, source: 'docs', kind: 'forbid',
      title: `${before[0]} must not depend on ${after.join(', ')}`,
      why: `Your docs say so${s.wiki ? ' (docs wiki)' : ''}. ${bad.length ? `${bad.length} file dependenc${bad.length === 1 ? 'y breaks' : 'ies break'} it today.` : 'The code follows it today; a design.yml entry keeps it that way.'}${conflict ? ' Note: design.yml `allow` permits this dependency — it conflicts with your docs.' : ''}`,
      cites: [{ file: s.file, line: s.line, text: s.text }],
      standards: { iso25010: ['modularity'], iso5055: ['layer-skipping and layer-violating calls'] },
      evidence: { support: deps.filter((d) => under(d.from, before[0])).length, confidence: 1 },
      preview: { matches: bad.length, files: new Set(bad.map((d) => d.from)).size, sample: bad.slice(0, 5).map((d) => ({ file: d.from, line: d.line, text: `→ ${d.to}` })) },
      proposal: { design: `forbid:\n  - from: [${from.map((x) => JSON.stringify(x)).join(', ')}]\n    to: [${to.map((x) => JSON.stringify(x)).join(', ')}]\n    reason: ${JSON.stringify(`${s.text.slice(0, 200)} (${s.file}:${s.line})`)}` },
      severity: 'error', newCodeOnly: bad.length > 0, confidence: conflict ? 'medium' : 'high',
    });
  }
  // "must" statements not covered above, ranked: guardrail files and decisions first, then strong wording and named code
  const stated = found.filter((s) => !used.has(s) && s.strength === 'must' && !s.id?.match(/^[A-Z]/) && (ruleWeight(s.file) >= 2 || s.refs.paths.length || s.refs.symbols.length))
    .map((s) => ({ s, score: ruleWeight(s.file) + (s.id === 'decision' ? 1 : 0) + (/\b(never|must not|do not|don't|only)\b/i.test(s.text) ? 1 : 0) + Math.min(1, s.refs.paths.length + s.refs.symbols.length) * 0.5 }))
    .sort((a, b) => b.score - a.score || a.s.file.localeCompare(b.s.file) || a.s.line - b.s.line).map((x) => x.s);
  for (const s of stated.slice(0, 12)) {
    out.push({
      id: `statement:${s.file}:${s.line}`, source: 'docs', kind: 'statement',
      title: s.text.length > 110 ? s.text.slice(0, 107) + '…' : s.text,
      why: `Stated in ${s.file}${s.heading.length ? ` (${s.heading[s.heading.length - 1]})` : ''} but no rule checks it. The assistant can turn it into a rule.`,
      cites: [{ file: s.file, line: s.line, text: s.text }],
      evidence: { examples: [...s.refs.paths, ...s.refs.symbols].slice(0, 5).map((r) => ({ file: r.split('::')[0], text: r })) },
      proposal: {}, severity: 'warning', newCodeOnly: false, confidence: 'medium',
    });
  }
  return out;
}
