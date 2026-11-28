/*
 * ast-grep extraction: run a language pack's rules over one file and return
 * its facts (symbols, references, imports, base types, local type hints).
 *
 * A language pack (rules/lang/<pack>.yml, overridable per project in
 * codeatlas/rules/lang/) is a list of ordinary ast-grep rules, each tagged
 * with what it emits:
 *
 *   - id: ts-class
 *     emit: symbol          # symbol | reference | import | base | typehint
 *     kind: class           # symbol kind      (emit: symbol)
 *     relation: calls       # relation         (emit: reference | base)
 *     rule: { kind: class_declaration, has: { field: name, pattern: $NAME } }
 *
 * Metavariables carry the data: $NAME (symbol / referenced / imported name),
 * $RECV (receiver of a member reference, or a Go/Rust receiver type for
 * symbols), $SRC (import source), $ALIAS (local import name), $VAR/$TYPE
 * (type hints). `emit`, `kind`, `relation` may also live under
 * `metadata.codeatlas` so packs stay valid sgconfig rule files.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parse, kind as kindId, type NapiConfig, type SgNode } from '@ast-grep/napi';
import YAML from 'yaml';
import { ensureLanguages, LANGUAGES } from './langs.js';
import { fileMetrics, fingerprints } from './metrics.js';
import type { CodeMetrics, FileMetrics } from '../../shared/types.js';

/** What a language-pack rule emits: a symbol, reference, import, base type or type hint. */
export type Emit = 'symbol' | 'reference' | 'import' | 'base' | 'typehint';

/** A rule of a language pack. */
export interface PackRule {
  id: string;
  emit: Emit;
  kind?: string;
  relation?: string;
  /** restrict to some of the pack's languages */
  languages?: string[];
  rule: NapiConfig['rule'];
  constraints?: NapiConfig['constraints'];
  utils?: NapiConfig['utils'];
}

/** A language pack: its languages and extraction rules. */
export interface Pack { name: string; languages: string[]; rules: PackRule[]; source: string }

/** A symbol found in a file. `metrics` holds the function's complexity, Halstead and growth measures. */
export interface SymbolFact { name: string; kind: string; line: number; endLine: number; col: number; signature: string; receiver?: string; rule: string; /** function metrics */ metrics?: CodeMetrics }
/** A reference (call, use) found in a file. */
export interface RefFact { name: string; relation: string; line: number; col: number; receiver?: string; rule: string }
/** An import found in a file. */
export interface ImportFact { source: string; name: string; alias?: string; line: number; text: string }
/** A base type (extends, implements) found in a file. */
export interface BaseFact { name: string; relation: string; line: number; col: number }
/** A variable's declared type. */
export interface TypeHintFact { variable: string; type: string; line: number }

/** Everything extracted from one file. `file` holds file metrics and `fp` the clone fingerprints. */
export interface FileFacts {
  lang: string;
  symbols: SymbolFact[];
  refs: RefFact[];
  imports: ImportFact[];
  bases: BaseFact[];
  typeHints: TypeHintFact[];
  errors?: string[];
  /** file totals (metrics.ts) */
  file?: FileMetrics;
  /** duplication fingerprints, flat [hash, line, …] */
  fp?: number[];
}

/** A rule as written in a pack's YAML. */
interface RawRule extends Partial<PackRule> { metadata?: { codeatlas?: { emit?: Emit; kind?: string; relation?: string } } }

/** Load packs from directories (later directories override rule ids of earlier ones). */
export function loadPacks(dirs: string[]): Map<string, Pack> {
  const packs = new Map<string, Pack>();
  for (const dir of dirs) {
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)); } catch { continue; }
    for (const f of files.sort()) {
      const name = f.replace(/\.ya?ml$/, '');
      const doc = YAML.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { languages?: string[]; rules?: RawRule[] } | null;
      if (!doc || !Array.isArray(doc.rules)) continue;
      const pack = packs.get(name) || { name, languages: doc.languages || [], rules: [], source: path.join(dir, f) };
      if (doc.languages) pack.languages = doc.languages;
      for (const r of doc.rules) {
        const meta = (r.metadata && r.metadata.codeatlas) || {};
        const emit = (r.emit || meta.emit) as Emit | undefined;
        if (!r.id || !r.rule || !emit) continue;
        const rule: PackRule = {
          id: r.id, emit, kind: r.kind || meta.kind, relation: r.relation || meta.relation,
          languages: r.languages, rule: r.rule, constraints: r.constraints, utils: r.utils,
        };
        const i = pack.rules.findIndex((x) => x.id === rule.id);
        if (i >= 0) pack.rules[i] = rule; else pack.rules.push(rule);
      }
      packs.set(name, pack);
    }
  }
  return packs;
}

/** First line of a string. */
const firstLine = (s: string) => {
  const l = s.split('\n')[0].trim();
  return l.length > 200 ? l.slice(0, 199) + '…' : l;
};
/** Strip quotes and string prefixes from a captured literal. */
const unquote = (s: string) => s.replace(/^[rRbBuUfF]*(['"`])([\s\S]*)\1$/, '$2').replace(/^<(.*)>$/, '$1');

// ------------------------------------------------------------ portability

const kindCache = new Map<string, boolean>();
/** Is a node kind valid for a language's grammar? */
function validKind(lang: string, k: string): boolean {
  const key = lang + '\u0000' + k;
  let ok = kindCache.get(key);
  if (ok === undefined) {
    // napi returns 0 for kinds the grammar does not have (0 is the hidden 'end' symbol)
    try { ok = kindId(lang, k) > 0; } catch { ok = false; }
    kindCache.set(key, ok);
  }
  return ok;
}

/** A rule object as parsed from YAML. */
type RuleObj = Record<string, unknown>;

/**
 * Make a rule portable across grammars of one pack: `any` branches using a
 * node kind the grammar lacks are dropped, `not` clauses with unknown kinds
 * are dropped, and anything else with an unknown kind makes the rule
 * inapplicable (null).
 */
export function sanitizeRule(lang: string, rule: unknown): unknown {
  if (Array.isArray(rule)) {
    const out = [];
    for (const r of rule) { const s = sanitizeRule(lang, r); if (s === null) return null; out.push(s); }
    return out;
  }
  if (!rule || typeof rule !== 'object') return rule;
  const o = rule as RuleObj;
  const res: RuleObj = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === 'kind' && typeof v === 'string') {
      if (!validKind(lang, v)) return null;
      res[k] = v;
    } else if (k === 'any' && Array.isArray(v)) {
      const kept = v.map((b) => sanitizeRule(lang, b)).filter((b) => b !== null);
      if (!kept.length) return null;
      res[k] = kept;
    } else if (k === 'not') {
      const s = sanitizeRule(lang, v);
      if (s !== null) res[k] = s;
    } else if (k === 'constraints' || k === 'utils') {
      const m: RuleObj = {};
      for (const [ck, cv] of Object.entries((v || {}) as RuleObj)) { const s = sanitizeRule(lang, cv); if (s === null) return null; m[ck] = s; }
      res[k] = m;
    } else if (v && typeof v === 'object') {
      const s = sanitizeRule(lang, v);
      if (s === null) return null;
      res[k] = s;
    } else res[k] = v;
  }
  return res;
}

const compiled = new Map<string, NapiConfig | null>();
/** Build the matcher config of a pack rule for one language, or null when invalid. */
function configFor(lang: string, r: PackRule): NapiConfig | null {
  const key = `${lang}:${r.id}`;
  if (compiled.has(key)) return compiled.get(key)!;
  const rule = sanitizeRule(lang, r.rule);
  const constraints = r.constraints ? sanitizeRule(lang, r.constraints) : undefined;
  const cfg = rule === null || constraints === null ? null : ({ rule, constraints, utils: r.utils } as NapiConfig);
  compiled.set(key, cfg);
  return cfg;
}

/** Rules that fail to compile for a grammar (unknown kind etc.) are remembered and skipped. */
const badRules = new Map<string, string>();
/** Rules that failed to load, with the reason. */
export function ruleErrors(): Record<string, string> { return Object.fromEntries(badRules); }

/** Run a pack over source text. Also measures each function and fingerprints the file for clone detection. */
export function extract(lang: string, source: string, pack: Pack): FileFacts {
  ensureLanguages();
  const facts: FileFacts = { lang, symbols: [], refs: [], imports: [], bases: [], typeHints: [] };
  let root: SgNode;
  try {
    root = parse(lang, source).root();
  } catch (e) {
    facts.errors = [(e as Error).message];
    return facts;
  }
  const seen = new Set<string>();
  for (const r of pack.rules) {
    if (r.languages && !r.languages.includes(lang)) continue;
    const key = `${lang}:${r.id}`;
    if (badRules.has(key)) continue;
    const cfg = configFor(lang, r);
    if (!cfg) continue; // not applicable to this grammar
    let matches: SgNode[];
    try {
      matches = root.findAll(cfg);
    } catch (e) {
      badRules.set(key, (e as Error).message);
      continue;
    }
    for (const m of matches) {
      const get = (v: string) => { const n = m.getMatch(v); return n ? n.text() : undefined; };
      const start = m.range().start, end = m.range().end;
      const nameNode = m.getMatch('NAME');
      const at = nameNode ? nameNode.range().start : start;
      const name = get('NAME');
      switch (r.emit) {
        case 'symbol': {
          if (!name) break;
          const k = `s:${name}:${start.line}:${start.column}`;
          if (seen.has(k)) break;
          seen.add(k);
          facts.symbols.push({ name, kind: r.kind || 'symbol', line: start.line + 1, endLine: end.line + 1, col: start.column, signature: firstLine(m.text()), receiver: get('RECV'), rule: r.id });
          break;
        }
        case 'reference': {
          if (!name) break;
          const k = `r:${name}:${at.line}:${at.column}`;
          if (seen.has(k)) break; // first rule wins (packs list specific rules first)
          seen.add(k);
          facts.refs.push({ name, relation: r.relation || 'uses', line: at.line + 1, col: at.column, receiver: get('RECV'), rule: r.id });
          break;
        }
        case 'import': {
          const src = get('SRC');
          if (!src) break;
          const lineText = source.split('\n')[start.line] || '';
          facts.imports.push({ source: unquote(src), name: name || '*', alias: get('ALIAS'), line: start.line + 1, text: lineText.trim() });
          break;
        }
        case 'base': {
          if (!name) break;
          facts.bases.push({ name, relation: r.relation || 'extends', line: at.line + 1, col: at.column });
          break;
        }
        case 'typehint': {
          const v = get('VAR'), t = get('TYPE');
          if (v && t) facts.typeHints.push({ variable: v, type: t.replace(/^[*&]+/, '').replace(/<.*$/, '').replace(/\[\]$/, ''), line: start.line + 1 });
          break;
        }
      }
    }
  }
  facts.symbols.sort((a, b) => a.line - b.line || b.endLine - a.endLine);
  // Metrics per function and the file's duplication fingerprints (never fail the extraction).
  try {
    const calls = facts.refs.filter((r) => r.relation === 'calls').map((r) => ({ name: r.name, line: r.line }));
    const fm = fileMetrics(root, lang, source, (k) => validKind(lang, k), facts.symbols, calls);
    for (const s of facts.symbols) { const m = fm.byLine.get(s.line); if (m) s.metrics = m; }
    facts.file = fm.file;
    facts.fp = fingerprints(source, /^(Python|Ruby|Bash|Elixir|Nim|R|Perl|Yaml)$/i.test(lang));
  } catch { /* metrics are optional */ }
  return facts;
}

/** The pack that handles a language, or null. */
export function packForLang(packs: Map<string, Pack>, lang: string): Pack | null {
  const name = LANGUAGES[lang] ? LANGUAGES[lang].pack : null;
  return name ? packs.get(name) || null : null;
}
