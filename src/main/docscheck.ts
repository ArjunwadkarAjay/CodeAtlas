/*
 * Docs drift check: after code changes, did the documentation of every
 * changed symbol change too?
 *
 * For each file the "before" text (an AI-edit snapshot, or git HEAD) and the
 * "after" text (working tree) are parsed with the language packs. Symbols are
 * matched by name and, per symbol, compared on
 *
 *   signature   the declaration text, whitespace-normalised
 *   logic       a fingerprint of the code tokens with comments, whitespace,
 *               docstrings and *local* names removed (locals are renumbered),
 *               so formatting, comment edits and local renames do not count
 *   doc         the symbol's documentation text
 *
 * Verdicts:
 *   docs-required    new symbol without docs, or signature/logic changed while
 *                    the doc did not
 *   docs-updated     the doc changed together with the code
 *   no-logic-change  only formatting, comments or local renames changed
 *   removed          symbol deleted (informational)
 *
 * The fingerprint is a heuristic: reordering statements counts as a logic
 * change, which errs on the side of asking for a docs review.
 */
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { parse, type SgNode } from '@ast-grep/napi';
import { extract, loadPacks, packForLang, type Pack, type SymbolFact } from './indexer/astgrep.js';
import { ensureLanguages, langForPath } from './indexer/langs.js';
import { DOCUMENTABLE } from './indexer/attach.js';
import { APP_ROOT } from './paths.js';
import * as docstrings from '../shared/docstrings.js';

/** Result for one symbol: docs required, docs updated, no logical change or removed. */
export type Verdict = 'docs-required' | 'docs-updated' | 'no-logic-change' | 'removed';

/** One symbol's docs check result. */
export interface DocsCheckItem { file: string; symbol: string; kind: string; line: number; verdict: Verdict; reason: string }
/** All results of a docs check with counts per verdict and the base used. */
export interface DocsCheckResult { items: DocsCheckItem[]; files: number; counts: Record<Verdict, number>; base: string; skipped: string[] }

let packs: Map<string, Pack> | null = null;
/** Language packs for the docs check (loaded once). */
const getPacks = () => (packs ||= loadPacks([path.join(APP_ROOT, 'rules', 'lang')]));

/** Collapse whitespace and trim; empty for null. */
const norm = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();

/** Signature, logic fingerprint and doc of one symbol. */
interface Digest { key: string; name: string; kind: string; line: number; signature: string; logic: string; doc: string | null; raw: string }

/** Smallest-start node covering exactly the symbol's lines (outermost match). */
function findNode(root: SgNode, line: number, endLine: number): SgNode | null {
  const stack: SgNode[] = [root];
  while (stack.length) {
    const n = stack.pop()!;
    const r = n.range();
    if (r.start.line === line - 1 && r.end.line === endLine - 1 && n !== root) return n;
    if (r.start.line > line - 1 || r.end.line < endLine - 1) { if (n !== root) continue; }
    const kids = n.children();
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return null;
}

const IDENT_KINDS = new Set(['identifier', 'simple_identifier', 'variable_name', 'name', 'variable', 'local_variable', 'constant']);
const MEMBER_PREV = new Set(['.', '::', '->', '?.', '&.']);

/** Code tokens of a node: comments and docstrings dropped, whitespace gone. */
function tokens(node: SgNode, lang: string): { text: string; kind: string }[] {
  const out: { text: string; kind: string }[] = [];
  const walk = (n: SgNode, parentKind: string, index: number) => {
    const kind = String(n.kind());
    if (kind.includes('comment')) return;
    const kids = n.children();
    // Python docstring: first statement of a block that is a bare string
    if (lang === 'python' && kind === 'expression_statement' && parentKind === 'block' && index === 0 && kids.length === 1 && String(kids[0].kind()) === 'string') return;
    if (!kids.length) { const t = n.text(); if (t.trim()) out.push({ text: t, kind }); return; }
    kids.forEach((k, i) => walk(k, kind, i));
  };
  walk(node, '', -1);
  return out;
}

/** Fingerprint: tokens with local identifiers renumbered; callees, members, types and signature names kept. */
function fingerprint(node: SgNode, signature: string, lang: string): string {
  const toks = tokens(node, lang);
  const sig = new Set(signature.match(/[A-Za-z_$][\w$]*/g) || []);
  const local = new Map<string, number>();
  return toks.map((t, i) => {
    if (!IDENT_KINDS.has(t.kind)) return t.text;
    const prev = i > 0 ? toks[i - 1].text : '', next = i + 1 < toks.length ? toks[i + 1].text : '';
    if (MEMBER_PREV.has(prev) || next === '(' || sig.has(t.text)) return t.text;
    if (!local.has(t.text)) local.set(t.text, local.size);
    return `$${local.get(t.text)}`;
  }).join(' ');
}

/** Documentable symbols of a file with their signature, logic fingerprint and doc. */
export function digestSource(file: string, source: string): Digest[] | null {
  ensureLanguages();
  const lang = langForPath(file);
  if (!lang) return null;
  const pack = packForLang(getPacks(), lang);
  if (!pack) return null;
  const facts = extract(lang, source, pack);
  if (facts.errors && facts.errors.length) return null;
  let root: SgNode;
  try { root = parse(lang, source).root(); } catch { return null; }
  const lines = source.split(/\r?\n/);
  const dl = docstrings.langOf(file);
  const seen = new Map<string, number>();
  const out: Digest[] = [];
  for (const s of facts.symbols as SymbolFact[]) {
    if (!DOCUMENTABLE.has(s.kind)) continue;
    const base = `${s.receiver ? s.receiver + '.' : ''}${s.name}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const node = findNode(root, s.line, s.endLine || s.line);
    const signature = norm(s.signature);
    const doc = docstrings.extractForSymbol(lines, { line: s.line, endLine: s.endLine, kind: s.kind }, dl);
    out.push({
      key: n > 1 ? `${base}#${n}` : base, name: base, kind: s.kind, line: s.line, signature,
      logic: node ? fingerprint(node, signature, lang) : norm(lines.slice(s.line - 1, s.endLine).join('\n')),
      doc: doc ? norm(doc.text) : null,
      raw: norm(lines.slice(s.line - 1, s.endLine || s.line).join('\n')),
    });
  }
  return out;
}

/** Compare one file's before / after text (null = did not exist / deleted). */
export function compareSources(file: string, before: string | null, after: string | null): DocsCheckItem[] | null {
  const a = before == null ? [] : digestSource(file, before);
  const b = after == null ? [] : digestSource(file, after);
  if (a === null || b === null) return null; // no grammar or unparsable
  const prev = new Map(a.map((d) => [d.key, d]));
  const items: DocsCheckItem[] = [];
  const add = (d: Digest, verdict: Verdict, reason: string) => items.push({ file, symbol: d.name, kind: d.kind, line: d.line, verdict, reason });
  for (const d of b) {
    const o = prev.get(d.key);
    prev.delete(d.key);
    if (!o) {
      if (before == null) { if (!d.doc) add(d, 'docs-required', 'new symbol has no documentation'); else add(d, 'docs-updated', 'new symbol is documented'); continue; }
      if (!d.doc) add(d, 'docs-required', 'new symbol has no documentation'); else add(d, 'docs-updated', 'new symbol is documented');
      continue;
    }
    const sig = o.signature !== d.signature, logic = o.logic !== d.logic, doc = o.doc !== d.doc;
    if (!sig && !logic && !doc && o.raw === d.raw) continue; // untouched
    if (sig || logic) {
      const what = sig && logic ? 'signature and logic' : sig ? 'signature' : 'logic';
      if (doc) add(d, 'docs-updated', `${what} changed and the documentation was updated`);
      else if (!d.doc) add(d, 'docs-required', `${what} changed and the symbol has no documentation`);
      else add(d, 'docs-required', `${what} changed but the documentation was not updated`);
    } else if (doc) add(d, 'docs-updated', 'documentation changed');
    else add(d, 'no-logic-change', 'no logical change (formatting, comments or local renames only), so no docs change is needed');
  }
  for (const d of prev.values()) add(d, 'removed', 'symbol was removed');
  return items;
}

// ------------------------------------------------------------ change sources

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? null : String(out))));
}

/** What to compare against: a git revision or the AI-edit snapshots of a session. */
export type Base = { git: string } | { snapshots: string };

/** Pair every changed file with its text at the base (null when it did not exist); also used by the standards check. Paths are compared as real paths, so a symlinked or short repository path still finds them. */
export async function pairs(root: string, base: Base, only?: string[]): Promise<{ file: string; before: string | null }[]> {
  if ('snapshots' in base) {
    const dir = path.join(base.snapshots, 'snapshots');
    if (!fs.existsSync(dir)) return [];
    const out: { file: string; before: string | null }[] = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      try { const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { file: string; existed: boolean; content: string | null }; out.push({ file: s.file, before: s.existed ? s.content : null }); } catch { /* skip */ }
    }
    return out;
  }
  const rev = base.git;
  const changed = ((await git(root, ['diff', '--name-only', rev, '--'])) || '').split('\n').filter(Boolean);
  const fresh = ((await git(root, ['ls-files', '--others', '--exclude-standard', '--full-name'])) || '').split('\n').filter(Boolean);
  // git reports the real path of the top (macOS /private/var, Windows long names): compare real paths on both sides
  const realOf = (p: string) => { try { return fs.realpathSync.native(p); } catch { return p; } };
  const top = realOf(((await git(root, ['rev-parse', '--show-toplevel'])) || root).trim());
  const base0 = realOf(root);
  /** A path git reported (relative to the top) as a path relative to the opened folder. */
  const rel = (p: string) => path.relative(base0, path.join(top, p)).split(path.sep).join('/');
  const files = [...new Set([...changed, ...fresh])].map(rel).filter((p) => !p.startsWith('..') && (!only || only.includes(p)));
  const out: { file: string; before: string | null }[] = [];
  for (const f of files) {
    const isNew = fresh.map(rel).includes(f);
    out.push({ file: f, before: isNew ? null : await git(root, ['show', `${rev}:${path.relative(top, path.join(base0, f)).split(path.sep).join('/')}`]) });
  }
  return out;
}

/** Check every changed file against its base (git revision or AI-edit snapshots). */
export async function checkChanges(root: string, base: Base = { git: 'HEAD' }, only?: string[]): Promise<DocsCheckResult> {
  const items: DocsCheckItem[] = [];
  const skipped: string[] = [];
  const list = await pairs(root, base, only);
  for (const { file, before } of list) {
    const abs = path.join(root, file);
    const after = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (before === after) continue;
    const r = compareSources(file, before, after);
    if (r === null) { skipped.push(file); continue; }
    items.push(...r);
  }
  const counts: Record<Verdict, number> = { 'docs-required': 0, 'docs-updated': 0, 'no-logic-change': 0, removed: 0 };
  for (const i of items) counts[i.verdict]++;
  return { items, files: list.length, counts, base: 'git' in base ? base.git : 'AI edits', skipped };
}

/** Readable summary for the CLI, MCP and the agent tool. */
export function formatDocsCheck(r: DocsCheckResult): string {
  const L: string[] = [];
  const group = (v: Verdict, title: string) => {
    const xs = r.items.filter((i) => i.verdict === v);
    if (!xs.length) return;
    L.push(`${title} (${xs.length})`);
    for (const i of xs) L.push(`  ${i.file}:${i.line}  ${i.kind} ${i.symbol} — ${i.reason}`);
    L.push('');
  };
  group('docs-required', 'DOCS REQUIRED — update or add the documentation');
  group('docs-updated', 'Docs updated with the code');
  group('no-logic-change', 'No docs change needed — no logical change (small refactor)');
  group('removed', 'Removed symbols');
  L.push(`${r.files} changed file(s) checked against ${r.base}${r.skipped.length ? `; skipped (no grammar): ${r.skipped.join(', ')}` : ''}.`);
  if (!r.counts['docs-required']) L.push('Nothing needs documentation changes.');
  return L.join('\n') + '\n';
}
