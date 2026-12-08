/*
 * Apply a proposal's code without AI. A reviewed proposal often already carries the code:
 * a unified `diff`, `before` / `after` snippets, or the `after` of a new symbol. This module
 * turns those into file edits deterministically (pure: file contents in, new contents out),
 * so "Apply" writes exactly what was reviewed. Changes without code are reported as needing
 * the AI; code that no longer matches the file is reported as a conflict, never guessed.
 *
 *   diff            hunks applied by context (at the stated line, else the unique match)
 *   before + after  `before` replaced by `after` (exact, else line-by-line ignoring indentation)
 *   after only      add_node: inserted into its file (inside its parent class, else at the end;
 *                   a new file is created); modify_node: treated as needing the AI
 *   remove_node     `before` removed, else the symbol's lines from the index
 */

/** Where a change's node lives, from the index (filled in by the caller). */
export interface ChangeSite {
  /** repository-relative file of the target / new node */
  file?: string;
  line?: number;
  endLine?: number;
  /** the parent symbol of a new node (class, struct…), when it is not the file */
  parent?: { kind: string; line: number; endLine: number };
}

/** The parts of a proposal change this module needs. */
export interface CodeChange {
  id: string;
  op: string;
  seq?: number;
  title?: string;
  code?: { language?: string; before?: string; after?: string; diff?: string };
  site?: ChangeSite;
}

/** Kinds of symbol a new member is inserted into (rather than at the end of the file). */
const CLASSLIKE = new Set(['class', 'struct', 'interface', 'trait', 'enum', 'object', 'impl', 'module', 'record', 'protocol']);

/** The fields of a proposal change siteOf reads. */
export interface SiteChange { op: string; target?: string; node?: { id?: string; parent?: string | null }; edge?: { from?: string } }
/** The fields of an index node siteOf reads. */
export interface SiteNode { kind: string; path?: string; line?: number; endLine?: number }

/** Where a change's code goes, from the index: its file, line range and (for a new member) its parent class. */
export function siteOf(c: SiteChange, nodeOf: (id: string) => SiteNode | undefined): ChangeSite {
  const id = c.target || (c.node && c.node.id) || (c.edge && c.edge.from) || '';
  const n = nodeOf(id);
  const file = (n && n.path) || id.split('::')[0] || undefined;
  const site: ChangeSite = { file, line: n && n.line, endLine: n && n.endLine };
  if (c.op === 'add_node') {
    const parentId = (c.node && c.node.parent) || (id.includes('::') && id.lastIndexOf('.') > id.indexOf('::') ? id.slice(0, id.lastIndexOf('.')) : '');
    const p = parentId ? nodeOf(parentId) : undefined;
    if (p && CLASSLIKE.has(p.kind) && p.line && p.endLine) site.parent = { kind: p.kind, line: p.line, endLine: p.endLine };
  }
  return site;
}

/** What happened to one change. */
export interface ChangeOutcome { id: string; status: 'applied' | 'already' | 'conflict' | 'needs-ai' | 'no-code'; reason?: string; files: string[] }

/** The new content of one file and the changes that produced it. */
export interface FileEdit { path: string; original: string | null; updated: string; changes: string[] }

/** One hunk of a unified diff (exported for clients that rebuild a file's text before a change). */
export interface Hunk { oldStart: number; lines: string[] }
/** The hunks for one file of a unified diff. */
interface DiffFile { path: string | null; hunks: Hunk[] }

/** The hunks the other way round (added lines become removed and back), to tell a diff that is already applied, or to rebuild a file's text before a change (the chat's Show changes). */
export function reverseHunks(hunks: Hunk[]): Hunk[] {
  return hunks.map((h) => ({ oldStart: h.oldStart, lines: h.lines.map((l) => (l.startsWith('+') ? '-' + l.slice(1) : l.startsWith('-') ? '+' + l.slice(1) : l)) }));
}

/** Parse a unified diff into files and hunks (paths without the a/ b/ prefixes; null when the diff has no headers). */
export function parseDiff(text: string): DiffFile[] {
  const out: DiffFile[] = [];
  let cur: DiffFile | null = null;
  let hunk: Hunk | null = null;
  // A trailing newline ends the last line; it is not an extra (blank) context line.
  for (const raw of text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')) {
    if (raw.startsWith('diff --git') || raw.startsWith('index ')) continue;
    if (raw.startsWith('--- ')) { cur = null; continue; }
    if (raw.startsWith('+++ ')) {
      const p = raw.slice(4).trim().replace(/^b\//, '').replace(/\t.*$/, '');
      cur = { path: p === '/dev/null' ? null : p, hunks: [] };
      out.push(cur);
      hunk = null;
      continue;
    }
    const m = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(raw);
    if (m) {
      if (!cur) { cur = { path: null, hunks: [] }; out.push(cur); }
      hunk = { oldStart: Number(m[1]), lines: [] };
      cur.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (raw.startsWith('\\')) continue; // "\ No newline at end of file"
    if (raw === '' ) { hunk.lines.push(' '); continue; }
    if (' +-'.includes(raw[0])) hunk.lines.push(raw);
  }
  return out.filter((f) => f.hunks.length);
}

/** Lines equal when trailing whitespace is ignored. */
const same = (a: string, b: string) => a.replace(/\s+$/, '') === b.replace(/\s+$/, '');
/** Lines equal when all leading and trailing whitespace is ignored. */
const loose = (a: string, b: string) => a.trim() === b.trim();

/** Where `needle` occurs in `lines` (by `eq`), nearest to `near` (0-based); -1 when absent. */
function findLines(lines: string[], needle: string[], near: number, eq: (a: string, b: string) => boolean): number {
  if (!needle.length) return Math.max(0, Math.min(near, lines.length));
  let best = -1;
  for (let i = 0; i + needle.length <= lines.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length && ok; j++) ok = eq(lines[i + j], needle[j]);
    if (ok && (best < 0 || Math.abs(i - near) < Math.abs(best - near))) best = i;
  }
  return best;
}

/** Apply diff hunks to a text. Throws with a reason when a hunk's context is not in the file. */
export function applyHunks(text: string, hunks: Hunk[]): string {
  const lines = text.split('\n');
  let offset = 0;
  for (const h of hunks) {
    const oldL = h.lines.filter((l) => l[0] !== '+').map((l) => l.slice(1));
    const newL = h.lines.filter((l) => l[0] !== '-').map((l) => l.slice(1));
    const want = Math.max(0, h.oldStart - 1 + offset);
    let at = findLines(lines, oldL, want, same);
    if (at < 0) at = findLines(lines, oldL, want, loose);
    if (at < 0) throw new Error(`the code around line ${h.oldStart} is different now`);
    lines.splice(at, oldL.length, ...newL);
    offset += newL.length - oldL.length;
  }
  return lines.join('\n');
}

/** Replace `before` with `after` in a text, nearest to a line; null when `before` is not there. */
export function replaceSnippet(text: string, before: string, after: string, nearLine = 1): string | null {
  const exact = text.split(before);
  if (exact.length === 2) return exact.join(after);
  const lines = text.split('\n');
  const want = before.replace(/\n+$/, '').split('\n');
  let at = findLines(lines, want, nearLine - 1, same);
  if (at < 0) at = findLines(lines, want, nearLine - 1, loose);
  if (at < 0) return null;
  // Keep the file's indentation for the replacement.
  const indent = (/^\s*/.exec(lines[at]) || [''])[0];
  const wantIndent = (/^\s*/.exec(want[0]) || [''])[0];
  const repl = after.replace(/\n+$/, '').split('\n').map((l) => (l.startsWith(wantIndent) ? indent + l.slice(wantIndent.length) : l));
  lines.splice(at, want.length, ...repl);
  return lines.join('\n');
}

/** Insert a new symbol's code into a file: inside its parent class when known, else at the end. */
export function insertSymbol(text: string, after: string, site: ChangeSite | undefined, pythonLike: boolean): string {
  const code = after.replace(/\n+$/, '');
  const lines = text.split('\n');
  const p = site && site.parent;
  if (p && p.endLine >= p.line && p.endLine <= lines.length) {
    // Brace languages: before the closing line of the parent; Python-like: after its last line.
    const at = pythonLike ? p.endLine : p.endLine - 1;
    // Members use the indentation of the parent's first member line.
    const member = lines.slice(p.line, p.endLine).find((l) => l.trim() && !/^\s*[})\]]/.test(l));
    const indent = member ? (/^\s*/.exec(member) || [''])[0] : '  ';
    const src = code.split('\n');
    const common = Math.min(...src.filter((l) => l.trim()).map((l) => (/^\s*/.exec(l) || [''])[0].length));
    const block = ['', ...src.map((l) => (l.trim() ? indent + l.slice(Number.isFinite(common) ? common : 0) : ''))];
    lines.splice(at, 0, ...block);
    return lines.join('\n');
  }
  const body = text.replace(/\n*$/, '');
  return `${body}${body ? '\n\n' : ''}${code}\n`;
}

/** Is this file in an indentation-scoped language? */
const indentScoped = (path: string) => /\.(py|pyi|rb|ex|exs|nim|coffee|yaml|yml)$/i.test(path);

/**
 * Work out the file edits for the accepted changes, in review order. `read(path)` returns a file's
 * current text (null when it does not exist). Pure: nothing is written. A change whose code is already
 * in the file (a diff whose reverse applies, a replacement or a new symbol already there) is "already".
 */
export function computeEdits(changes: CodeChange[], read: (path: string) => string | null): { edits: FileEdit[]; outcomes: ChangeOutcome[] } {
  const files = new Map<string, { original: string | null; text: string | null; changes: Set<string> }>();
  /** The working copy of a file (read once). */
  const get = (p: string) => { let f = files.get(p); if (!f) { const t = read(p); f = { original: t, text: t, changes: new Set() }; files.set(p, f); } return f; };
  const outcomes: ChangeOutcome[] = [];
  const ordered = changes.slice().sort((a, b) => (a.seq ?? 1e9) - (b.seq ?? 1e9));
  for (const c of ordered) {
    const code = c.code || {};
    const site = c.site || {};
    const out: ChangeOutcome = { id: c.id, status: 'needs-ai', files: [] };
    outcomes.push(out);
    try {
      if (code.diff && code.diff.trim()) {
        const parts = parseDiff(code.diff);
        if (!parts.length) throw new Error('the diff has no hunks');
        // already in the files: the diff does not apply, but its reverse does
        const done = parts.every((part) => {
          const path = part.path || site.file;
          const f = path ? get(path) : null;
          if (!f || f.text == null) return false;
          try { applyHunks(f.text, part.hunks); return false; } catch { /* not as before */ }
          try { applyHunks(f.text, reverseHunks(part.hunks)); return true; } catch { return false; }
        });
        if (done) { out.status = 'already'; out.files.push(...parts.map((p) => (p.path || site.file) as string)); continue; }
        for (const part of parts) {
          const path = part.path || site.file;
          if (!path) throw new Error('the diff does not say which file');
          const f = get(path);
          const base = f.text == null ? '' : f.text;
          f.text = applyHunks(base, part.hunks);
          f.changes.add(c.id);
          out.files.push(path);
        }
        out.status = 'applied';
      } else if (code.before && code.after != null && site.file) {
        const f = get(site.file);
        if (f.text == null) throw new Error(`${site.file} does not exist`);
        if (f.text.includes(code.after) && !f.text.includes(code.before)) { out.status = 'already'; out.files.push(site.file); continue; }
        const next = replaceSnippet(f.text, code.before, code.after, site.line || 1);
        if (next == null) throw new Error('the "before" code is not in the file any more');
        f.text = next; f.changes.add(c.id); out.files.push(site.file); out.status = 'applied';
      } else if (c.op === 'remove_node' && site.file) {
        const f = get(site.file);
        if (f.text == null) throw new Error(`${site.file} does not exist`);
        if (code.before) {
          const next = replaceSnippet(f.text, code.before, '', site.line || 1);
          if (next == null) throw new Error('the code to remove is not in the file any more');
          f.text = next.replace(/\n{3,}/g, '\n\n');
        } else if (site.line && site.endLine) {
          const lines = f.text.split('\n');
          lines.splice(site.line - 1, site.endLine - site.line + 1);
          f.text = lines.join('\n').replace(/\n{3,}/g, '\n\n');
        } else throw new Error('no code and no line range to remove');
        f.changes.add(c.id); out.files.push(site.file); out.status = 'applied';
      } else if (c.op === 'add_node' && code.after && site.file) {
        const f = get(site.file);
        if (f.text != null && f.text.includes(code.after.trim())) { out.status = 'already'; out.files.push(site.file); continue; }
        f.text = insertSymbol(f.text == null ? '' : f.text, code.after, site, indentScoped(site.file));
        f.changes.add(c.id); out.files.push(site.file); out.status = 'applied';
      } else if (c.op === 'add_edge' || c.op === 'remove_edge') {
        out.status = 'no-code';
        out.reason = 'a relation: it follows from the code of the other changes';
      } else {
        out.status = 'needs-ai';
        out.reason = code.after ? 'only the new code is given, not where it replaces the old' : 'the proposal has no code for it';
      }
    } catch (e) {
      out.status = 'conflict';
      out.reason = (e as Error).message;
      // Roll back this change's partial edits to its files.
      for (const p of out.files) { const f = files.get(p); if (f && !f.changes.size) f.text = f.original; }
      out.files = [];
    }
  }
  const edits: FileEdit[] = [];
  for (const [path, f] of files) if (f.changes.size && f.text != null && f.text !== f.original) edits.push({ path, original: f.original, updated: f.text, changes: [...f.changes] });
  return { edits: edits.sort((a, b) => a.path.localeCompare(b.path)), outcomes };
}

/** Lines added and removed between two texts (common prefix and suffix trimmed; for display). */
export function changeCounts(a: string | null, b: string): { added: number; removed: number } {
  const x = (a || '').split('\n'), y = b.split('\n');
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  let j = 0;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  return { added: a == null ? y.length : y.length - i - j, removed: a == null ? 0 : x.length - i - j };
}

/**
 * The smallest whole-line range two texts differ in (their common first and last lines kept), and the
 * text that replaces it: replacing `start`..`end` (0-based line and column) of `before` with `text`
 * gives `after`. Lets an editor show a proposal's change itself instead of a whole-file replace.
 */
export function narrowEdit(before: string, after: string): { start: { line: number; ch: number }; end: { line: number; ch: number }; text: string } {
  const a = before.split('\n'), b = after.split('\n');
  let s = 0;
  while (s < a.length - 1 && s < b.length - 1 && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea - 1 > s && eb - 1 > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  if (ea === a.length) {
    // the change reaches the end of the text: replace up to its very end (no newline is added or lost)
    return { start: { line: s, ch: 0 }, end: { line: a.length - 1, ch: a[a.length - 1].length }, text: b.slice(s).join('\n') };
  }
  return { start: { line: s, ch: 0 }, end: { line: ea, ch: 0 }, text: b.slice(s, eb).map((l) => `${l}\n`).join('') };
}
