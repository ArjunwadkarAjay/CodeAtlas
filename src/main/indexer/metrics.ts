/*
 * Code metrics per function, from the syntax tree of a file (one search per file, kinds across grammars):
 *
 *   cyclomatic complexity  McCabe (1976): 1 + decisions (if / else-if, loops, non-default cases, catches,
 *                          ternaries, && / || / and / or)
 *   cognitive complexity   SonarSource (G. A. Campbell): +1 per break in linear flow (if, else-if, else, loops,
 *                          switch, catch, ternary, each run of like logical operators, recursion), plus the
 *                          nesting level for the nesting structures
 *   nesting, loop depth    the deepest nesting of control structures / of loops
 *   estimated Big-O        from loop nesting, sorting inside loops and recursion — a heuristic, not a proof
 *                          (bound analyses such as SPEED, Gulwani et al. POPL 2009, compute real bounds)
 *   Halstead (1977)        distinct / total operators and operands → volume, difficulty, effort, bugs (V/3000)
 *   Maintainability Index  Visual Studio's 0–100 form of Oman & Hagemeister / Coleman et al.:
 *                          max(0, (171 − 5.2 ln V − 0.23 CC − 16.2 ln LOC) · 100 / 171)
 *
 * Coverage and CRAP are added later from a coverage report (coverage.ts).
 */
import type { SgNode } from '@ast-grep/napi';
import type { CodeMetrics, FileMetrics } from '../../shared/types.js';

/** Function-like nodes (their bodies own the structures inside them). */
const FUNCTION = ['function_declaration', 'function_definition', 'method_definition', 'method_declaration', 'function_expression',
  'arrow_function', 'generator_function_declaration', 'generator_function', 'function_item', 'func_literal', 'method', 'singleton_method',
  'lambda', 'lambda_expression', 'closure_expression', 'constructor_declaration', 'local_function_statement', 'anonymous_function',
  'anonymous_function_creation_expression', 'lambda_literal', 'secondary_constructor', 'init_declaration', 'function_literal', 'do_block'];
/** if / when-like decisions that nest. */
const IF = ['if_statement', 'if_expression', 'if_let_expression', 'if', 'unless', 'if_modifier', 'unless_modifier'];
/** else-if branches (flat increment). */
const ELSE_IF = ['elif_clause', 'else_if_clause', 'elsif'];
/** else branches (flat increment in cognitive complexity, no decision). */
const ELSE = ['else_clause', 'else'];
const TERNARY = ['ternary_expression', 'conditional_expression'];
/** switch-like structures (one cognitive increment for the whole structure). */
const SWITCH = ['switch_statement', 'switch_expression', 'match_expression', 'match_statement', 'when_expression', 'case', 'select_statement',
  'expression_switch_statement', 'type_switch_statement'];
/** case branches (one cyclomatic decision each, except default). */
const CASE = ['switch_case', 'case_clause', 'match_arm', 'when_entry', 'switch_section', 'case_statement', 'switch_block_statement_group',
  'expression_case', 'type_case', 'communication_case', 'when', 'switch_label'];
const LOOP = ['for_statement', 'for_in_statement', 'while_statement', 'do_statement', 'for_expression', 'while_expression', 'loop_expression',
  'enhanced_for_statement', 'for_range_loop', 'foreach_statement', 'do_while_statement', 'while', 'until', 'for', 'repeat_while_statement',
  'while_modifier', 'until_modifier', 'for_each_statement'];
const CATCH = ['catch_clause', 'except_clause', 'rescue', 'catch_block'];

/** Role of a node kind. */
type Role = 'fn' | 'if' | 'elseif' | 'else' | 'ternary' | 'switch' | 'case' | 'loop' | 'catch';
const ROLE = new Map<string, Role>();
for (const [list, role] of [[FUNCTION, 'fn'], [IF, 'if'], [ELSE_IF, 'elseif'], [ELSE, 'else'], [TERNARY, 'ternary'], [SWITCH, 'switch'], [CASE, 'case'], [LOOP, 'loop'], [CATCH, 'catch']] as [string[], Role][]) for (const k of list) ROLE.set(k, role);

/** Structures that raise the nesting level of what they contain. */
const NESTS = new Set<Role>(['if', 'ternary', 'switch', 'loop', 'catch']);

/** A matched node, flattened. */
interface Item { role: Role; start: number; end: number; line: number; endLine: number; text: string; elseIf?: boolean }

const rules = new Map<string, unknown>();
/** The search rule for a language: every kind above the grammar has (`valid` checks a kind). */
function ruleFor(lang: string, valid: (k: string) => boolean): unknown {
  let r = rules.get(lang);
  if (r === undefined) {
    const kinds = [...ROLE.keys()].filter(valid);
    r = kinds.length ? { rule: { any: kinds.map((kind) => ({ kind })) } } : null;
    rules.set(lang, r);
  }
  return r;
}

/** Strip comments (C-like, and # for the hash-comment languages) so tokens and lines count code only. */
export function stripComments(text: string, hash: boolean): string {
  // Keep strings intact so comment markers inside them survive.
  const re = hash
    ? /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|#[^\n]*/g
    : /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  return text.replace(re, (m, str) => (str ? m : m.replace(/[^\n]/g, ' ')));
}

const KEYWORDS = new Set(('if else elif for while do return function func fn def class struct interface enum trait impl const let var val new delete switch case default break continue ' +
  'try catch except finally throw throws raise import from export package use mod async await yield in of is not and or lambda public private protected ' +
  'static final void this self super null nil None true false True False undefined typeof instanceof match when loop pass with as go defer select chan ' +
  'unless until begin end rescue ensure then module extends implements override abstract virtual sealed readonly mut ref out where type using namespace').split(' '));
const TOKEN = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\d[\w.]*|[A-Za-z_$][\w$]*|===|!==|\*\*=|>>>|<<=|>>=|==|!=|<=|>=|&&|\|\||\?\?|\?\.|=>|->|::|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|\*\*|[^\s\w]/g;

/** Tokens of code as Halstead operators (keywords, punctuation) and operands (names, literals). */
export function halstead(code: string): { n1: number; n2: number; N1: number; N2: number; tokens: string[] } {
  const ops = new Map<string, number>(), opnds = new Map<string, number>();
  const tokens = code.match(TOKEN) || [];
  for (const t of tokens) {
    const operand = /^["'`\d]/.test(t) || (/^[A-Za-z_$]/.test(t) && !KEYWORDS.has(t));
    const m = operand ? opnds : ops;
    m.set(t, (m.get(t) || 0) + 1);
  }
  let N1 = 0, N2 = 0;
  for (const v of ops.values()) N1 += v;
  for (const v of opnds.values()) N2 += v;
  return { n1: ops.size, n2: opnds.size, N1, N2, tokens };
}

/** Logical operator increments: cyclomatic counts each, cognitive counts each run of like operators. */
function logical(code: string, words: boolean): { each: number; runs: number } {
  const re = words ? /&&|\|\||\band\b|\bor\b|[;{}\n]/g : /&&|\|\||[;{}\n]/g;
  let each = 0, runs = 0, last = '';
  for (const m of code.matchAll(re)) {
    const t = m[0] === 'and' ? '&&' : m[0] === 'or' ? '||' : m[0];
    if (t === '&&' || t === '||') { each++; if (t !== last) runs++; last = t; } else last = '';
  }
  return { each, runs };
}

const SORT = /\.sort(?:By|ed)?\s*\(|\bsorted\s*\(|\bsort\.(?:Slice|Sort|Strings|Ints)\s*\(|\b(?:Arrays|Collections)\.sort\s*\(|\.sort_by\b|\bqsort\s*\(|\bstd::sort\s*\(/;

/** Superscript exponent for O(n^k). */
const pow = (k: number) => (k <= 1 ? '' : k === 2 ? '²' : k === 3 ? '³' : `^${k}`);

/** One function's metrics from its items, text and recursion. */
function measure(fn: Item, inner: Item[], source: string, lineStarts: number[], hash: boolean, words: boolean, selfCalls: number): CodeMetrics {
  const code = stripComments(source.slice(fn.start, fn.end), hash);
  // Structures nest by containment; compute each item's nesting among nesting structures of this function.
  let cc = 1, cog = 0, nest = 0, loops = 0;
  const open: Item[] = [];
  const loopLines: [number, number][] = [];
  for (const it of inner) {
    while (open.length && open[open.length - 1].end <= it.start) open.pop();
    const level = open.filter((o) => NESTS.has(o.role) && !o.elseIf).length;
    switch (it.role) {
      case 'if': cc++; cog += it.elseIf ? 1 : 1 + level; break;
      case 'elseif': cc++; cog += 1; break;
      case 'else': if (!/^else\s+if\b/.test(it.text)) cog += 1; break;
      case 'ternary': cc++; cog += 1 + level; break;
      case 'switch': cog += 1 + level; break;
      case 'case': if (!/^\s*(default|else|_\s*=>)/.test(it.text)) cc++; break;
      case 'loop': cc++; cog += 1 + level; break;
      case 'catch': cc++; cog += 1 + level; break;
      default: break;
    }
    if (NESTS.has(it.role) && !it.elseIf) nest = Math.max(nest, level + 1);
    if (it.role === 'loop') {
      const depth = open.filter((o) => o.role === 'loop').length + 1;
      loops = Math.max(loops, depth);
      loopLines.push([it.line, it.endLine]);
    }
    open.push(it);
  }
  const lg = logical(code, words);
  cc += lg.each;
  cog += lg.runs + (selfCalls ? 1 : 0);
  // Estimated growth: the deepest loop nesting, one more level where something is sorted inside it, recursion.
  let k = loops, log = false, why = loops ? `${loops} nested loop${loops > 1 ? 's' : ''}` : 'no loops';
  const lines = code.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!SORT.test(lines[i])) continue;
    const ln = fn.line + i;
    const depth = loopLines.filter(([a, b]) => a <= ln && ln <= b).length;
    if (depth + 1 > k || (depth + 1 === k && !log)) { k = depth + 1; log = true; why = depth ? `sorting inside ${depth} loop${depth > 1 ? 's' : ''}` : 'sorting'; }
  }
  let bigO: string;
  if (selfCalls >= 2) { bigO = 'O(2ⁿ)'; why = `branching recursion (${selfCalls} self-calls)`; }
  else {
    if (selfCalls === 1) { k += 1; why = `${why} + recursion`; }
    bigO = k === 0 ? 'O(1)' : `O(${log ? (k === 1 ? 'n log n' : `n${pow(k)} log n`) : `n${pow(k)}`})`;
    if (log && k > 1) bigO = `O(n${pow(k - 1)}·n log n)`.replace('O(n·n log n)', 'O(n² log n)');
  }
  // Halstead and the Maintainability Index.
  const hs = halstead(code);
  const n = hs.n1 + hs.n2, N = hs.N1 + hs.N2;
  const hv = n > 1 ? N * Math.log2(n) : 0;
  const hd = hs.n2 ? (hs.n1 / 2) * (hs.N2 / hs.n2) : 0;
  const loc = code.split('\n').filter((l) => l.trim()).length;
  const mi = Math.max(0, Math.min(100, ((171 - 5.2 * Math.log(Math.max(1, hv)) - 0.23 * cc - 16.2 * Math.log(Math.max(1, loc))) * 100) / 171));
  void lineStarts;
  return {
    cc, cog, nest, loops, bigO, bigOWhy: why, recursive: selfCalls > 0 || undefined, loc,
    hv: Math.round(hv), hd: Math.round(hd * 10) / 10, he: Math.round(hd * hv), hb: Math.round((hv / 3000) * 100) / 100, mi: Math.round(mi),
  };
}

/**
 * Metrics of every function in a file, keyed by the function's first line (1-based), plus file totals.
 * `valid(kind)` says whether the grammar has a kind; `calls` are the file's call references (for recursion).
 */
export function fileMetrics(root: SgNode, lang: string, source: string, valid: (k: string) => boolean,
  names: { line: number; endLine: number; name: string }[], calls: { name: string; line: number }[]): { byLine: Map<number, CodeMetrics>; file: FileMetrics } {
  const hash = /^(Python|Ruby|Bash|Elixir|Nim|R|Perl|Yaml)$/i.test(lang);
  const words = /^(Python|Ruby|Lua|Elixir|Nim)$/i.test(lang);
  const items: Item[] = [];
  const rule = ruleFor(lang, valid);
  if (rule) {
    let found: SgNode[] = [];
    try { found = root.findAll(rule as never); } catch { found = []; }
    for (const n of found) {
      if (!n.isNamed()) continue;
      const role = ROLE.get(String(n.kind()));
      if (!role) continue;
      const r = n.range();
      const text = role === 'case' || role === 'else' ? n.text().slice(0, 40) : '';
      items.push({ role, start: r.start.index, end: r.end.index, line: r.start.line + 1, endLine: r.end.line + 1, text });
    }
  }
  items.sort((a, b) => a.start - b.start || b.end - a.end);
  // `else if`: the if directly inside an else branch continues the chain (no nesting, no extra cognitive increment).
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.role !== 'else') continue;
    const head = source.slice(it.start, Math.min(it.end, it.start + 40));
    if (!/^else\s+if\b/.test(head)) continue;
    const next = items.slice(i + 1).find((x) => x.role === 'if' && x.start > it.start && x.end <= it.end);
    if (next) next.elseIf = true;
  }
  const lineStarts: number[] = [];
  const byLine = new Map<number, CodeMetrics>();
  const fns = items.filter((i) => i.role === 'fn');
  for (const fn of fns) {
    // This function's own structures: inside it, not inside a nested function.
    const nested = fns.filter((g) => g !== fn && g.start >= fn.start && g.end <= fn.end);
    const inner = items.filter((x) => x.role !== 'fn' && x.start >= fn.start && x.end <= fn.end && !nested.some((g) => x.start >= g.start && x.end <= g.end));
    const own = names.find((s) => s.line === fn.line) || names.find((s) => s.line <= fn.line && fn.endLine <= s.endLine);
    const selfCalls = own ? calls.filter((c) => c.name === own.name && c.line >= fn.line && c.line <= fn.endLine).length : 0;
    const m = measure(fn, inner, source, lineStarts, hash, words, selfCalls);
    const prev = byLine.get(fn.line);
    if (!prev || m.loc > prev.loc) byLine.set(fn.line, m); // the outermost function starting on a line
  }
  const code = stripComments(source, hash);
  const codeLines = code.split('\n').filter((l) => l.trim()).length;
  const allLines = source.split('\n').filter((l) => l.trim()).length;
  let cc = 0, maxCc = 0;
  for (const m of byLine.values()) { cc += m.cc; maxCc = Math.max(maxCc, m.cc); }
  return { byLine, file: { loc: codeLines, comments: Math.max(0, allLines - codeLines), functions: byLine.size, cc, maxCc } };
}

/** Tokens per k-gram and k-grams per winnowing window: any copy of K + W − 1 tokens or more is found (jscpd's default minimum is 50 tokens). */
export const CLONE_K = 40, CLONE_W = 10;
const IMPORT_LINE = /^\s*(import|from|#include|using|package|require|use)\b/;

/**
 * Duplication fingerprints of a file (winnowing, Schleimer, Wilkerson & Aiken, SIGMOD 2003): code tokens with
 * names and literals normalized (so renamed copies — Type-2 clones — match), hashed per K-token window, and the
 * minimum hash of every W windows kept. Returned flat: [hash, line, hash, line, …]; import lines are skipped.
 */
export function fingerprints(source: string, hash: boolean): number[] {
  const code = stripComments(source, hash);
  const toks: number[] = [], lines: number[] = [];
  const all = code.split('\n');
  for (let i = 0; i < all.length; i++) {
    if (IMPORT_LINE.test(all[i])) continue;
    for (const t of all[i].match(TOKEN) || []) {
      const norm = /^["'`\d]/.test(t) ? '#' : /^[A-Za-z_$]/.test(t) && !KEYWORDS.has(t) ? '$' : t;
      let h = 2166136261;
      for (let j = 0; j < norm.length; j++) h = Math.imul(h ^ norm.charCodeAt(j), 16777619);
      toks.push(h >>> 0); lines.push(i + 1);
    }
  }
  if (toks.length < CLONE_K) return [];
  // Rolling hash of every K-token window.
  const B = 31;
  let top = 1;
  for (let i = 1; i < CLONE_K; i++) top = Math.imul(top, B);
  const grams: number[] = [];
  let h = 0;
  for (let i = 0; i < toks.length; i++) {
    if (i >= CLONE_K) h = (h - Math.imul(toks[i - CLONE_K], top)) | 0;
    h = (Math.imul(h, B) + toks[i]) | 0;
    if (i >= CLONE_K - 1) grams.push(h >>> 0);
  }
  // Winnowing: the rightmost minimum of every W consecutive windows.
  const out: number[] = [];
  let last = -1;
  for (let i = 0; i + CLONE_W <= grams.length; i++) {
    let m = i;
    for (let j = i + 1; j < i + CLONE_W; j++) if (grams[j] <= grams[m]) m = j;
    if (m !== last) { out.push(grams[m], lines[m]); last = m; }
  }
  return out;
}
