/*
 * Compact views of proposed changes — code shapes, not prose (in the spirit of HumanLayer's show-me skill):
 *
 *   changeLabel(c)      "+ add function qualifiesForFreeShipping"      the one-line name of a change
 *   changeShape(c)      ≤ 8 lines: signature, "-" / "+" lines of what changes, "quote ──calls──▶ x"
 *   proposalTree(p)     a file-tree diff of the whole proposal:  "+" new, "-" removed, "~" changed, "→" links
 *   compactDiff(text)   a unified diff reduced to the changed lines with one line of context
 *
 * No DOM; shared by the renderer (Inspector, Proposals view, chat) and the tests.
 */
import type { IndexNode, Proposal, ProposalChange } from './types.js';

/** The marker of a change: + add, - delete, ~ update, ↪ move. */
export function marker(c: ProposalChange): string {
  return c.op.startsWith('add') ? '+' : c.op.startsWith('remove') ? '-' : c.op === 'move_node' ? '↪' : '~';
}
/** The verb of a change in the simple vocabulary. */
export const verb = (c: ProposalChange): string => (c.op.startsWith('add') ? 'add' : c.op.startsWith('remove') ? 'delete' : c.op === 'move_node' ? 'move' : 'update');

/** The node id a change is about (target, new node, or the edge's source). */
export const changeTarget = (c: ProposalChange): string => String(c.target || (c.node && c.node.id) || (c.edge && c.edge.from) || '');
/** The short name of a node id: the symbol, or the file / folder name. */
export function shortName(id: string | undefined): string {
  const s = String(id || '');
  const i = s.indexOf('::');
  if (i >= 0) return s.slice(i + 2).replace(/@\d+$/, '');
  return s.slice(s.lastIndexOf('/') + 1) || s;
}
/** The file of a node id. */
export const fileOf = (id: string | undefined): string => String(id || '').split('::')[0];

/** A lookup of existing nodes (for kinds and signatures). */
export type NodeLookup = (id: string) => IndexNode | undefined;

/** The kind of the node a change is about. */
function kindOf(c: ProposalChange, get?: NodeLookup): string {
  const id = changeTarget(c);
  return (c.node && c.node.kind) || (get && get(id)?.kind) || (id.includes('::') ? 'symbol' : /\.[\w]+$/.test(id) ? 'file' : 'folder');
}

/** One-line name of a change in the simple vocabulary: "+ add function quote", "+ add calls quote → total". */
export function changeLabel(c: ProposalChange, get?: NodeLookup): string {
  if (c.op === 'add_edge' || c.op === 'remove_edge') {
    const e = c.edge || ({} as NonNullable<ProposalChange['edge']>);
    return `${marker(c)} ${verb(c)} ${e.relation || 'calls'} ${shortName(e.from)} → ${shortName(e.to)}`;
  }
  const k = kindOf(c, get) === 'dir' ? 'folder' : kindOf(c, get);
  if (c.op === 'move_node') return `↪ move ${k} ${shortName(c.target)} → ${shortName(c.new_parent) || '?'}`;
  return `${marker(c)} ${verb(c)} ${k} ${shortName(changeTarget(c)) || '?'}`;
}

/** A unified diff (or before / after) reduced to changed lines with one line of context; gaps become "…". */
export function compactDiff(diff: string, max = 12): string[] {
  const lines = String(diff || '').replace(/\r\n/g, '\n').split('\n').filter((l) => !/^(---|\+\+\+|diff |index )/.test(l));
  const keep = new Set<number>();
  lines.forEach((l, i) => { if (/^[+-]/.test(l)) { keep.add(i); keep.add(i - 1); keep.add(i + 1); } });
  const out: string[] = [];
  let last = -2;
  for (let i = 0; i < lines.length; i++) {
    if (!keep.has(i) || /^@@/.test(lines[i])) continue;
    if (i > last + 1 && out.length) out.push('  …');
    out.push(lines[i].replace(/\s+$/, ''));
    last = i;
    if (out.length >= max) { out.push('  …'); break; }
  }
  return out;
}

/** before → after as "-" / "+" lines (only the lines that differ, by position after trimming the shared head and tail). */
function beforeAfter(before: string, after: string, max: number): string[] {
  const a = String(before || '').split('\n'), b = String(after || '').split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const out = [...a.slice(head, a.length - tail).map((l) => '- ' + l), ...b.slice(head, b.length - tail).map((l) => '+ ' + l)];
  return out.length > max ? [...out.slice(0, max), '  …'] : out;
}

/** The first line that looks like a signature in code (declaration line), trimmed. */
const firstSig = (code: string): string => (String(code || '').split('\n').map((l) => l.trim()).find((l) => /\b(function|def|class|interface|type|const|let|func|fn|public|private|export)\b|=>|\)\s*[{:]/.test(l)) || '').replace(/\s*\{\s*$/, '');

/**
 * The shape of a change in at most `max` lines: what it is, then only what changes.
 *   + function qualifiesForFreeShipping(cart: Cart): boolean      (web/lib/pricing.ts)
 *   ~ quote(cart)  then  - / + lines of the doc, signature or code that change
 *   quote ──calls──▶ qualifiesForFreeShipping
 */
export function changeShape(c: ProposalChange, get?: NodeLookup, max = 8): string[] {
  const out: string[] = [];
  const id = changeTarget(c);
  const n = get ? get(id) : undefined;
  if (c.op === 'add_edge' || c.op === 'remove_edge') {
    const e = c.edge || ({} as NonNullable<ProposalChange['edge']>);
    out.push(`${marker(c)} ${shortName(e.from)} ──${e.relation || 'calls'}──▶ ${shortName(e.to)}`);
    if (fileOf(e.from) !== fileOf(e.to)) out.push(`  ${fileOf(e.from)} → ${fileOf(e.to)}`);
    return out;
  }
  if (c.op === 'move_node') return [`↪ ${shortName(c.target)}`, `  ${fileOf(c.target)} → ${c.new_parent || '?'}`];
  const sig = (c.node && c.node.signature) || (c.patch && typeof c.patch.signature === 'string' && c.patch.signature) || (n && n.signature) || firstSig((c.code && (c.code.after || c.code.before)) || '');
  out.push(`${marker(c)} ${sig || `${kindOf(c, get)} ${shortName(id)}`}`.slice(0, 140));
  out.push(`  ${fileOf(id)}`);
  if (c.op === 'modify_node') {
    if (c.patch && typeof c.patch.signature === 'string' && n && n.signature && n.signature !== c.patch.signature) out.push(`- ${n.signature}`, `+ ${c.patch.signature}`);
    const doc = c.patch && c.patch.doc;
    const docText = typeof doc === 'string' ? doc : doc && typeof doc === 'object' ? String((doc as { summary?: string; text?: string }).summary || (doc as { text?: string }).text || '') : '';
    if (docText) out.push(`+ /** ${docText.split('\n')[0].slice(0, 100)} */`);
  }
  const code = c.code;
  if (code) {
    const body = code.diff ? compactDiff(code.diff, max) : code.before != null && code.after != null ? beforeAfter(code.before, code.after, max) : c.op === 'add_node' && code.after ? code.after.split('\n').slice(1, 4).map((l) => '+ ' + l) : [];
    out.push(...body);
  }
  return out.length > max ? [...out.slice(0, max), '  …'] : out;
}

/**
 * The whole proposal as a file-tree diff: files (and folders for new files) with their changed symbols and links.
 *    web/lib/pricing.ts
 *   +  qualifiesForFreeShipping
 *   ~  quote                 → calls qualifiesForFreeShipping
 */
export function proposalTree(p: Pick<Proposal, 'changes'>, get?: NodeLookup): string[] {
  const files = new Map<string, { sym: Map<string, string>; links: string[]; self?: string }>();
  /** The row of a file (created on first use). */
  const fileRow = (f: string) => { let r = files.get(f); if (!r) { r = { sym: new Map(), links: [] }; files.set(f, r); } return r; };
  for (const c of p.changes || []) {
    if (c.op === 'add_edge' || c.op === 'remove_edge') {
      const e = c.edge || ({} as NonNullable<ProposalChange['edge']>);
      const r = fileRow(fileOf(e.from));
      const s = shortName(e.from);
      if (!r.sym.has(s) && String(e.from || '').includes('::')) r.sym.set(s, ' ');
      r.links.push(`${s}|${c.op === 'remove_edge' ? '✕' : '→'} ${e.relation || 'calls'} ${shortName(e.to)}`);
      continue;
    }
    const id = changeTarget(c);
    const r = fileRow(fileOf(id));
    const m = marker(c);
    if (!id.includes('::')) r.self = m;
    else { const s = shortName(id); const prev = r.sym.get(s); r.sym.set(s, prev && prev !== ' ' && prev !== m ? '~' : m); }
    if (c.op === 'move_node' && c.new_parent) r.links.push(`${shortName(id)}|↪ ${c.new_parent}`);
  }
  const out: string[] = [];
  const width = Math.min(28, Math.max(8, ...[...files.values()].flatMap((r) => [...r.sym.keys()].map((k) => k.length))));
  for (const [f, r] of [...files].sort((a, b) => a[0].localeCompare(b[0]))) {
    const isNew = r.self === '+' || (get && !get(f) && [...r.sym.values()].every((m) => m === '+'));
    out.push(`${r.self === '-' ? '-' : isNew ? '+' : ' '} ${f}`);
    const links = new Map<string, string[]>();
    for (const l of r.links) { const [s, t] = l.split('|'); links.set(s, [...(links.get(s) || []), t]); }
    for (const [s, m] of r.sym) {
      const ls = links.get(s) || [];
      out.push(`${m === ' ' ? (ls.length ? '~' : ' ') : m}   ${ls.length ? s.padEnd(width) + '  ' + ls.join(', ') : s}`);
    }
  }
  return out;
}

/** A short title of a change for lists and the stepper (the label, no file). */
export const changeTitle = (c: ProposalChange, get?: NodeLookup): string => changeLabel(c, get);
