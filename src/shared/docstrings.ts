/*
 * Code Atlas — generic docstring / doc-comment extractor.
 *
 * The indexer records symbols with line ranges but not their documentation,
 * so Code Atlas reads the source itself. The rules are deliberately generic
 * so they work for every supported language:
 *
 *   1. a comment block directly above the symbol (decorators / annotations
 *      between the comment and the symbol are skipped);
 *   2. a docstring at the start of the body (Python, and similar);
 *   3. language-specific doc blocks that sit above (Elixir @doc, Perl POD,
 *      Ruby =begin/=end, Lua --[[ ]]).
 *
 * Shared by the Electron main process, the CLI and the renderer.
 */
import type { DocInfo, DocTag } from './types.js';

/** A language id used to pick comment conventions. */
export type Lang = string;

/** A comment / docstring found in the source: first line index, cleaned lines, style. */
interface Found { start: number; lines: string[]; style: string; where?: string }

/** File extension → language family used to pick comment syntaxes. */
const EXT_LANG: Record<string, string> = {
  js: 'c', jsx: 'c', mjs: 'c', cjs: 'c', ts: 'c', tsx: 'c', mts: 'c', cts: 'c',
  vue: 'c', svelte: 'c', java: 'c', kt: 'c', kts: 'c', scala: 'c', groovy: 'c', gradle: 'c',
  swift: 'c', m: 'c', mm: 'c', h: 'c', hpp: 'c', c: 'c', cc: 'c', cpp: 'c', cxx: 'c',
  cs: 'c', go: 'c', rs: 'c', dart: 'c', php: 'c', proto: 'c', gd: 'hash', bsl: 'c', os: 'c',
  py: 'python', pyi: 'python',
  rb: 'ruby', rake: 'ruby',
  pl: 'perl', pm: 'perl', t: 'perl',
  sh: 'hash', bash: 'hash', zsh: 'hash', r: 'r', R: 'r',
  ex: 'elixir', exs: 'elixir',
  lua: 'lua', sql: 'sql',
  lisp: 'lisp', lsp: 'lisp', cl: 'lisp', el: 'lisp', clj: 'lisp',
  matlab: 'matlab', hs: 'haskell', ml: 'ocaml', xsd: 'xml', wsdl: 'xml', xml: 'xml',
};

/** Line-comment prefixes per family (longest first). */
const LINE_PREFIXES: Record<string, string[]> = {
  c: ['///', '//!', '//'],
  python: ['#'],
  ruby: ['#'],
  perl: ['#'],
  hash: ['##', '#'],
  r: ["#'", '#'],
  elixir: ['#'],
  lua: ['---', '--'],
  sql: ['--'],
  lisp: [';;;', ';;', ';'],
  matlab: ['%%', '%'],
  haskell: ['-- |', '--'],
  ocaml: [],
  xml: [],
  unknown: ['///', '//', '#', '--', ';'],
};

/** Block comments: [open, close]. */
const BLOCKS: Record<string, [string, string][]> = {
  c: [['/**', '*/'], ['/*!', '*/'], ['/*', '*/']],
  lua: [['--[[', ']]']],
  haskell: [['{-|', '-}'], ['{-', '-}']],
  ocaml: [['(**', '*)'], ['(*', '*)']],
  sql: [['/*', '*/']],
  xml: [['<!--', '-->']],
  matlab: [['%{', '%}']],
  unknown: [['/*', '*/']],
};

/** The docstring language of a file path. */
export function langOf(path: string): Lang {
  const m = /\.([A-Za-z0-9]+)$/.exec(path || '');
  if (!m) return 'unknown';
  return EXT_LANG[m[1]] || EXT_LANG[m[1].toLowerCase()] || 'unknown';
}

/** Number of leading whitespace characters. */
const indentOf = (s: string): number => s.length - s.replace(/^\s+/, '').length;
/** Is a line blank? */
const isBlank = (s: string) => /^\s*$/.test(s);

/** Decorators / annotations / attributes that may sit between doc and symbol. */
function isDecorator(line: string, lang: Lang): boolean {
  const t = line.trim();
  if (lang === 'elixir') return /^@(spec|impl|callback|deprecated|since)\b/.test(t);
  if (/^@[A-Za-z_][\w.]*(\(.*)?\)?\s*$/.test(t)) return true;          // @Foo, @foo.bar(...)
  if (/^@[A-Za-z_][\w.]*\(/.test(t)) return true;                       // @Foo(  (multi-line args start)
  if (/^#!?\[[^\]]*\]?\s*$/.test(t) && lang === 'c') return true;      // Rust #[derive(...)]
  if (/^\[[A-Z][\w.]*(\(.*\))?\]\s*$/.test(t)) return true;             // C# [Attr]
  if (/^export\s*$/.test(t)) return false;
  return false;
}

/** Strip a known comment prefix from one line. */
function stripLinePrefix(line: string, prefixes: string[]): string | null {
  const t = line.replace(/^\s+/, '');
  for (const p of prefixes) {
    if (t.startsWith(p)) {
      // `#!` shebang and `#include` style preprocessor lines are not docs.
      if (p === '#' && /^#(!|include|define|if|endif|pragma|import)\b/.test(t)) return null;
      return t.slice(p.length).replace(/^ /, '');
    }
  }
  return null;
}

/** Remove the common indentation of lines. */
function dedent(lines: string[]): string[] {
  let min = Infinity;
  for (const l of lines) {
    if (isBlank(l)) continue;
    const n = indentOf(l);
    if (n < min) min = n;
  }
  if (!isFinite(min) || min === 0) return lines;
  return lines.map((l) => l.slice(min));
}

/** Remove blank lines at both ends. */
function trimBlankEdges(lines: string[]): string[] {
  let a = 0, b = lines.length;
  while (a < b && isBlank(lines[a])) a++;
  while (b > a && isBlank(lines[b - 1])) b--;
  return lines.slice(a, b);
}

/** Clean the inside of a block comment: drop the delimiters and leading `*`. */
function cleanBlock(raw: string[], open: string, close: string): string[] {
  let text = raw.join('\n');
  const oi = text.indexOf(open);
  if (oi >= 0) text = text.slice(oi + open.length);
  const ci = text.lastIndexOf(close);
  if (ci >= 0) text = text.slice(0, ci);
  let lines = text.split('\n');
  const starred = lines.filter((l) => !isBlank(l)).length > 0 &&
    lines.slice(1).filter((l) => !isBlank(l)).every((l) => /^\s*\*/.test(l));
  if (starred) lines = lines.map((l) => l.replace(/^\s*\* ?/, ''));
  if (open === '--[[') lines = lines.map((l) => l.replace(/^\s*-- ?/, ''));
  return trimBlankEdges(dedent(lines));
}

/** Find a comment block ending on line index `end` (0-based). */
function blockAbove(lines: string[], end: number, lang: Lang): Found | null {
  const t = lines[end].trim();
  const blocks = BLOCKS[lang] || [];
  for (const [open, close] of blocks) {
    if (!t.endsWith(close)) continue;
    // Single-line block: /** text */
    for (let i = end; i >= 0 && i >= end - 400; i--) {
      const li = lines[i];
      const idx = li.indexOf(open.length > 2 && open !== '--[[' ? open.slice(0, 2) : open);
      if (idx >= 0 && (i < end || li.indexOf(close) > idx)) {
        // Ensure the comment starts the line (otherwise it's trailing code).
        if (li.slice(0, idx).trim() !== '') return null;
        const raw = lines.slice(i, end + 1);
        const opener = raw[0].trim().startsWith(open) ? open : open.slice(0, 2);
        return { start: i, lines: cleanBlock(raw, opener, close), style: open };
      }
    }
  }
  return null;
}

/** Language-specific doc blocks that sit above the symbol. */
function specialAbove(lines: string[], end: number, lang: Lang): Found | null {
  const t = lines[end].trim();
  if (lang === 'elixir') {
    if (t === '"""' || t === "'''") {
      for (let i = end - 1; i >= 0 && i >= end - 400; i--) {
        const m = /^\s*@(doc|moduledoc|typedoc)\s+(~[sS])?("""|''')\s*$/.exec(lines[i]);
        if (m) return { start: i, lines: trimBlankEdges(dedent(lines.slice(i + 1, end))), style: '@doc' };
      }
    }
    const one = /^\s*@(doc|moduledoc|typedoc)\s+"(.*)"\s*$/.exec(lines[end]);
    if (one) return { start: end, lines: [one[2]], style: '@doc' };
    if (/^\s*@(doc|moduledoc)\s+false\s*$/.test(lines[end])) return { start: end, lines: [], style: '@doc' };
  }
  if (lang === 'perl' && /^=cut\b/.test(t)) {
    // The POD block starts at the first `=directive` after the previous `=cut` (or file start).
    let s = -1;
    for (let i = end - 1; i >= 0; i--) {
      if (/^=cut\b/.test(lines[i])) break;
      if (/^=(head\d|pod|item|over|begin|encoding)\b/.test(lines[i])) s = i;
    }
    if (s >= 0) {
      const body = lines.slice(s, end).filter((l) => !/^=(pod|cut|over|back|encoding)\b/.test(l))
        .map((l) => l.replace(/^=head\d\s*/, '').replace(/^=item\s*/, '• '));
      return { start: s, lines: trimBlankEdges(body), style: 'pod' };
    }
  }
  if (lang === 'ruby' && /^=end\b/.test(t)) {
    for (let i = end - 1; i >= 0; i--) {
      if (/^=begin\b/.test(lines[i])) return { start: i, lines: trimBlankEdges(dedent(lines.slice(i + 1, end))), style: '=begin' };
    }
  }
  return null;
}

/** Contiguous line comments ending on line index `end`. */
function lineCommentsAbove(lines: string[], end: number, lang: Lang): Found | null {
  const prefixes = LINE_PREFIXES[lang] || LINE_PREFIXES.unknown;
  if (!prefixes.length) return null;
  const out = [];
  let i = end;
  let firstPrefix = null;
  while (i >= 0) {
    const t = lines[i].replace(/^\s+/, '');
    let used = null;
    for (const p of prefixes) if (t.startsWith(p)) { used = p; break; }
    if (!used) break;
    const s = stripLinePrefix(lines[i], [used]);
    if (s === null) break;
    if (firstPrefix === null) firstPrefix = used;
    out.unshift(s);
    i--;
  }
  if (!out.length) return null;
  // Region markers / lint pragmas / separators are not documentation.
  const meaningful = out.filter((l) => !/^\s*(eslint|prettier|@ts-|noinspection|region|endregion|#region|pylint:|type:\s*ignore|nolint|-{3,}|={3,}|\*{3,})/.test(l));
  if (!meaningful.length) return null;
  return { start: i + 1, lines: trimBlankEdges(dedent(meaningful)), style: firstPrefix || '' };
}

/**
 * Doc comment immediately above a symbol.
 * @param {string[]} lines file lines
 * @param {number} line 1-based symbol start line
 */
export function docAbove(lines: string[], line: number, lang: Lang, opts?: { maxBlankLines?: number }): Found | null {
  let i = line - 2;
  const maxBlank = (opts && opts.maxBlankLines) || 0;
  // Skip decorators / annotations.
  let guard = 0;
  while (i >= 0 && guard++ < 50 && isDecorator(lines[i], lang)) i--;
  let blanks = 0;
  while (i >= 0 && isBlank(lines[i]) && blanks < maxBlank) { i--; blanks++; }
  // POD / =begin blocks are conventionally followed by a blank line.
  if (i >= 1 && isBlank(lines[i]) && /^=(cut|end)\b/.test(lines[i - 1].trim())) i--;
  if (i < 0 || isBlank(lines[i])) return null;
  return specialAbove(lines, i, lang) || blockAbove(lines, i, lang) || lineCommentsAbove(lines, i, lang);
}

const STRING_OPENERS = /^\s*(?:[rRuUbB]{0,2})("""|''')/;

/** Python-style docstring: first statement of the body is a string literal. */
export function docInBody(lines: string[], line: number, endLine: number | undefined, lang: Lang): Found | null {
  if (lang !== 'python') return null;
  // Find the end of the signature: first line (from `line`) ending with ':'.
  let i = line - 1;
  const stop = Math.min(lines.length, (endLine || line + 40));
  let depth = 0;
  for (; i < stop; i++) {
    const l = lines[i].replace(/#.*$/, '');
    for (const ch of l) { if (ch === '(' || ch === '[' || ch === '{') depth++; else if (ch === ')' || ch === ']' || ch === '}') depth--; }
    if (depth <= 0 && /:\s*$/.test(l)) break;
    // one-liner `def f(): return 1` → no docstring possible
    if (depth <= 0 && /:\s*\S/.test(l) && /^\s*(async\s+)?(def|class)\b/.test(lines[i])) return null;
  }
  i++;
  while (i < lines.length && isBlank(lines[i])) i++;
  if (i >= lines.length) return null;
  return stringLiteralAt(lines, i);
}

/** Parse a triple-quoted or single-line string literal starting on line i. */
function stringLiteralAt(lines: string[], i: number): Found | null {
  const first = lines[i];
  const m = STRING_OPENERS.exec(first);
  if (m) {
    const q = m[1];
    const startCol = first.indexOf(q) + 3;
    const rest = first.slice(startCol);
    const closeIdx = rest.indexOf(q);
    if (closeIdx >= 0) return { start: i, lines: [rest.slice(0, closeIdx).trim()], style: q };
    const out = [rest];
    for (let j = i + 1; j < lines.length && j < i + 400; j++) {
      const k = lines[j].indexOf(q);
      if (k >= 0) {
        out.push(lines[j].slice(0, k));
        const body = [out[0].trim()].concat(dedent(out.slice(1)));
        return { start: i, lines: trimBlankEdges(body), style: q };
      }
      out.push(lines[j]);
    }
    return null;
  }
  const s = /^\s*[rRuU]?(["'])(.*)\1\s*$/.exec(first);
  if (s) return { start: i, lines: [s[2]], style: s[1] };
  return null;
}

// ---------------------------------------------------------------- tags

/**
 * Split doc text into summary, description and structured tags.
 * Understands JSDoc/Javadoc/KDoc (@param), reST (:param x:), Google
 * (Args:/Returns:/Raises:) and NumPy (Parameters\n----------) styles.
 */
export function parseTags(text: string): Omit<DocInfo, 'text' | 'source'> {
  const lines = text.split('\n');
  const params: DocTag[] = [];
  const returns: DocTag[] = [];
  const throws: DocTag[] = [];
  const other: DocTag[] = [];
  const body: string[] = [];
  let section: { kind: string; style: 'google' | 'numpy'; indent: number } | null = null;
  const cur: { last: DocTag | null } = { last: null };

  const pushTo = (sec: string, name: string, desc: string) => {
    const item: DocTag = { name: name || '', description: (desc || '').trim() };
    if (sec === 'params') params.push(item);
    else if (sec === 'returns') returns.push(item);
    else if (sec === 'throws') throws.push(item);
    else other.push(Object.assign({ tag: sec }, item));
    cur.last = item;
  };

  const SECTION: Record<string, string> = {
    'args': 'params', 'arguments': 'params', 'parameters': 'params', 'params': 'params',
    'keyword args': 'params', 'keyword arguments': 'params', 'other parameters': 'params',
    'returns': 'returns', 'return': 'returns', 'yields': 'returns', 'yield': 'returns',
    'raises': 'throws', 'throws': 'throws', 'exceptions': 'throws', 'errors': 'throws',
    'example': 'example', 'examples': 'example', 'note': 'note', 'notes': 'note',
    'see also': 'see', 'attributes': 'attributes',
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const t = raw.trim();
    let m;
    // JSDoc / Javadoc / KDoc / PHPDoc
    if ((m = /^@(param|arg|argument|property|prop)\s+(?:\{[^}]*\}\s*)?(\[?[\w.$\[\]=]+\]?)\s*(?:-\s*)?(.*)$/.exec(t))) {
      section = null; pushTo('params', m[2].replace(/^\[|\]$/g, '').split('=')[0], m[3]); continue;
    }
    if ((m = /^@(returns?|return)\s*(?:\{[^}]*\}\s*)?(.*)$/.exec(t))) { section = null; pushTo('returns', '', m[2]); continue; }
    if ((m = /^@(throws|exception|raises)\s+(?:\{([^}]*)\}\s*)?(\S+)?\s*(.*)$/.exec(t))) { section = null; pushTo('throws', m[2] || m[3] || '', m[4]); continue; }
    if ((m = /^@(\w+)\s*(.*)$/.exec(t)) && !/^@(link|code)\b/.test(t)) { section = null; pushTo(m[1], '', m[2]); continue; }
    // reST / Sphinx
    if ((m = /^:(param|parameter|arg|key|keyword)\s+(?:[\w.\[\], ]+\s+)?(\w+):\s*(.*)$/.exec(t))) { section = null; pushTo('params', m[2], m[3]); continue; }
    if ((m = /^:(returns?|rtype):\s*(.*)$/.exec(t))) { section = null; pushTo('returns', m[1] === 'rtype' ? 'type' : '', m[2]); continue; }
    if ((m = /^:raises?\s+(\w+):\s*(.*)$/.exec(t))) { section = null; pushTo('throws', m[1], m[2]); continue; }
    // NumPy section header: Name\n-----
    if (t && idx + 1 < lines.length && /^-{3,}\s*$/.test(lines[idx + 1].trim()) && SECTION[t.toLowerCase()]) {
      section = { kind: SECTION[t.toLowerCase()], style: 'numpy', indent: indentOf(raw) };
      idx++; continue;
    }
    // Google section header: "Args:"
    if ((m = /^([A-Za-z][A-Za-z ]+):\s*$/.exec(t)) && SECTION[m[1].toLowerCase()]) {
      section = { kind: SECTION[m[1].toLowerCase()], style: 'google', indent: indentOf(raw) };
      continue;
    }
    if (section) {
      if (!t) { cur.last = null; continue; }
      const ind = indentOf(raw);
      if (section.style === 'google') {
        if (ind <= section.indent) { section = null; body.push(raw); continue; }
        if ((m = /^(\*{0,2}[\w.]+)\s*(?:\(([^)]*)\))?\s*:\s*(.*)$/.exec(t)) && (section.kind === 'params' || section.kind === 'throws' || section.kind === 'attributes')) {
          pushTo(section.kind, m[1], m[3]); continue;
        }
        if (section.kind === 'returns' && !cur.last) { pushTo('returns', '', t.replace(/^[\w\[\], .]+:\s*/, (s) => (/^\w+:\s*$/.test(s) ? '' : s))); continue; }
        if (cur.last) { cur.last.description = (cur.last.description + ' ' + t).trim(); continue; }
        pushTo(section.kind, '', t); continue;
      }
      if (section.style === 'numpy') {
        if (ind <= section.indent) {
          if (SECTION[t.toLowerCase()] || /^-{3,}$/.test(t)) { section = null; idx--; continue; }
          if ((m = /^(\*{0,2}[\w.]+)\s*(?::\s*(.*))?$/.exec(t))) {
            if (section.kind === 'returns') pushTo('returns', m[2] ? m[1] : '', m[2] ? '' : t);
            else pushTo(section.kind, m[1], '');
            continue;
          }
          pushTo(section.kind, '', t); continue;
        }
        if (cur.last) { cur.last.description = (cur.last.description + ' ' + t).trim(); continue; }
        pushTo(section.kind, '', t); continue;
      }
    }
    // Continuation line of the previous tag (JSDoc / reST).
    if (cur.last && !section && t) {
      cur.last.description = (cur.last.description + ' ' + t).trim(); continue;
    }
    cur.last = null;
    body.push(raw);
  }

  const bodyText = trimBlankEdges(body).join('\n').trim();
  const firstPara = bodyText.split(/\n\s*\n/)[0] || '';
  let summary = firstPara.replace(/\s*\n\s*/g, ' ').trim();
  // Javadoc-style: summary is the first sentence when the paragraph is long.
  if (summary.length > 240) {
    const s = /^(.+?[.!?])(\s|$)/.exec(summary);
    if (s) summary = s[1];
  }
  summary = summary.replace(/\{@(?:link|code)\s+([^}]+)\}/g, '$1');
  return { summary, description: bodyText, params, returns, throws, tags: other };
}

// ------------------------------------------------------------ public API

/**
 * Extract documentation for a symbol.
 * @param {string[]} lines file content split into lines
 * @param {{line:number,endLine?:number,kind?:string}} sym 1-based range
 * @param {string} lang language family (see langOf)
 * @returns {null|{text:string,summary:string,description:string,params:object[],returns:object[],throws:object[],tags:object[],source:string}}
 */
export function extractForSymbol(lines: string[] | null, sym: { line: number; endLine?: number; kind?: string } | null, lang: Lang): DocInfo | null {
  if (!lines || !sym || !sym.line) return null;
  let found = null;
  if (lang === 'python' || lang === 'unknown') {
    found = docInBody(lines, sym.line, sym.endLine, 'python');
    if (found) found.where = 'body';
  }
  if (!found) {
    found = docAbove(lines, sym.line, lang);
    if (found) found.where = 'above';
  }
  if (!found || !found.lines.length) return null;
  const text = found.lines.join('\n').trim();
  if (!text) return null;
  return Object.assign({ text, source: found.where + ':' + found.style }, parseTags(text));
}

/** Module / file level documentation (first doc block, package comment, module docstring). */
export function extractForFile(lines: string[] | null, lang: Lang): DocInfo | null {
  if (!lines || !lines.length) return null;
  let i = 0;
  if (/^#!/.test(lines[0] || '')) i++;
  while (i < lines.length && (isBlank(lines[i]) || /^\s*(['"]use strict['"];?|# -\*-.*-\*-|#\s*(frozen_string_literal|encoding|coding)[:=])/.test(lines[i]))) i++;
  if (i >= lines.length) return null;
  let found = null;
  if (lang === 'python') found = stringLiteralAt(lines, i);
  if (!found && lang === 'elixir') {
    for (let j = i; j < Math.min(lines.length, i + 5); j++) {
      if (/@moduledoc\s+("""|''')/.test(lines[j])) {
        for (let k = j + 1; k < lines.length; k++) {
          if (/^\s*("""|''')\s*$/.test(lines[k])) { found = { lines: trimBlankEdges(dedent(lines.slice(j + 1, k))), style: '@moduledoc' }; break; }
        }
        break;
      }
    }
  }
  if (!found) {
    // A leading comment block: walk forward to its end, then reuse the "above" parsers.
    let end = i;
    const t0 = lines[i].trim();
    const blocks = BLOCKS[lang] || [];
    const blk = blocks.find(([o]) => t0.startsWith(o) || t0.startsWith(o.slice(0, 2)));
    if (blk) {
      while (end < lines.length && lines[end].indexOf(blk[1]) < 0) end++;
      if (end < lines.length) found = blockAbove(lines, end, lang);
    } else {
      const prefixes = LINE_PREFIXES[lang] || LINE_PREFIXES.unknown;
      while (end + 1 < lines.length && prefixes.some((p) => lines[end + 1].trim().startsWith(p))) end++;
      if (prefixes.some((p) => lines[i].trim().startsWith(p))) found = lineCommentsAbove(lines, end, lang);
    }
    // Skip licence headers.
    if (found && /copyright|licen[cs]e|spdx/i.test(found.lines.join(' ')) && found.lines.length > 3) found = null;
    // Go: the package comment sits above `package x`; covered by the leading block.
  }
  if (!found || !found.lines.length) return null;
  const text = found.lines.join('\n').trim();
  if (!text) return null;
  return Object.assign({ text, source: 'file:' + found.style }, parseTags(text));
}
