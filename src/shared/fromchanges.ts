/*
 * Change first: the proposal built from code changes that are already made (an Agent run, or uncommitted edits).
 *
 * Each changed file's unified diff is mapped to the symbols the (re-)indexed graph has for those lines:
 *   new file                       add_file + add_<kind> for each of its symbols
 *   deleted file                   delete_file
 *   a symbol whose lines are all new          add_<kind>
 *   a symbol with changed lines               update_<kind>   (code = the hunks inside it)
 *   a declaration only on removed lines        delete_<kind>   (drawn as a removed ghost)
 *   links from changed symbols to new symbols  add_<relation>
 * The proposal has status "applied" so the overlay marks existing nodes as added instead of warning.
 */
import type { IndexEdge, IndexNode, Proposal, ProposalChange } from './types.js';

/** A changed file: path, unified diff, created / deleted. */
export interface FileChangeIn { file: string; diff: string; created?: boolean; deleted?: boolean }

/** Kinds of symbols that become changes (not files / folders / fields of no interest). */
const SYMBOLS = new Set(['class', 'struct', 'interface', 'trait', 'enum', 'type', 'function', 'method', 'constructor', 'component', 'hook', 'test', 'constant', 'object', 'record']);

/** The lines a unified diff adds (new-side numbers), removes (old-side text) and its hunks. */
export function parseDiff(diff: string): { added: Set<number>; removed: string[]; hunks: { newStart: number; newEnd: number; text: string }[] } {
  const added = new Set<number>(), removed: string[] = [], hunks: { newStart: number; newEnd: number; text: string }[] = [];
  let n = 0, cur: { newStart: number; newEnd: number; lines: string[] } | null = null;
  for (const l of String(diff || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (m) { if (cur) hunks.push({ newStart: cur.newStart, newEnd: cur.newEnd, text: cur.lines.join('\n') }); n = Number(m[1]); cur = { newStart: n, newEnd: n + Math.max(0, Number(m[2] ?? 1) - 1), lines: [l] }; continue; }
    if (!cur || /^(---|\+\+\+)/.test(l)) continue;
    cur.lines.push(l);
    if (l.startsWith('+')) { added.add(n); n++; } else if (l.startsWith('-')) removed.push(l.slice(1)); else if (l.startsWith(' ') || l === '') n++;
  }
  if (cur) hunks.push({ newStart: cur.newStart, newEnd: cur.newEnd, text: cur.lines.join('\n') });
  return { added, removed, hunks };
}

/** Names declared on removed lines (function x / def x / class X / const x = / x(…) { method). */
function declared(lines: string[]): { name: string; kind: string }[] {
  const out: { name: string; kind: string }[] = [];
  for (const l of lines) {
    const t = l.trim();
    let m = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|def|fn|func)\s+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/.exec(t);
    if (m) { out.push({ name: m[1], kind: 'function' }); continue; }
    m = /^(?:export\s+)?(?:abstract\s+)?(?:class|struct|interface|trait|enum)\s+([A-Za-z_$][\w$]*)/.exec(t);
    if (m) { out.push({ name: m[1], kind: 'class' }); continue; }
    m = /^(?:public|private|protected|static|async|\s)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^={]+)?\{\s*$/.exec(t);
    if (m && !/^(if|for|while|switch|catch|function|return)$/.test(m[1])) out.push({ name: m[1], kind: 'method' });
  }
  return out;
}

/** The hunks of a diff that overlap a line range, as one diff text. */
const hunksIn = (hunks: { newStart: number; newEnd: number; text: string }[], from: number, to: number) => hunks.filter((h) => h.newEnd >= from && h.newStart <= to).map((h) => h.text).join('\n');

/**
 * The proposal for changes already made. `nodes` / `edges` are the index after the change (re-indexed);
 * a symbol is "new" when every one of its lines is an added line.
 */
export function proposalFromChanges(files: FileChangeIn[], nodes: IndexNode[], edges: IndexEdge[], o: { title?: string; source?: string } = {}): Proposal {
  const changes: ProposalChange[] = [];
  const byFile = new Map<string, IndexNode[]>();
  for (const n of nodes) if (n.path && SYMBOLS.has(n.kind)) { const l = byFile.get(n.path); if (l) l.push(n); else byFile.set(n.path, [n]); }
  const added = new Set<string>(), touched = new Set<string>();
  const steps: { id: string; title: string; changes: string[] }[] = [];
  let k = 0;
  /** Add a change to a step. */
  const push = (c: Omit<ProposalChange, 'id'>, step: string) => { const id = `c${++k}`; changes.push({ id, seq: k, ...c } as ProposalChange); steps.find((s) => s.id === step)!.changes.push(id); };
  for (const f of files) {
    const step = `s${steps.length + 1}`;
    steps.push({ id: step, title: f.file, changes: [] });
    const syms = (byFile.get(f.file) || []).sort((a, b) => (a.line || 0) - (b.line || 0));
    if (f.deleted) { push({ op: 'remove_node', target: f.file, node: { id: f.file, kind: 'file' } as ProposalChange['node'], code: { diff: f.diff } }, step); continue; }
    const d = parseDiff(f.diff);
    if (f.created) {
      push({ op: 'add_node', node: { id: f.file, kind: 'file' } as ProposalChange['node'], code: { diff: f.diff } }, step);
      for (const s of syms.filter((x) => !syms.some((y) => y !== x && y.id !== x.id && x.id.startsWith(y.id + '.')))) { push({ op: 'add_node', node: { id: s.id, kind: s.kind, name: s.name, signature: s.signature } as ProposalChange['node'] }, step); added.add(s.id); }
      continue;
    }
    for (const s of syms) {
      const from = s.line || 0, to = s.endLine || from;
      if (!from) continue;
      let hit = 0;
      for (let i = from; i <= to; i++) if (d.added.has(i)) hit++;
      if (!hit && !d.hunks.some((h) => h.newEnd >= from && h.newStart <= to && /\n-/.test(h.text))) continue;
      // the innermost symbol carries the change (a method, not also its class)
      if (syms.some((y) => y !== s && y.id.startsWith(s.id + '.') && (y.line || 0) >= from && (y.endLine || 0) <= to && [...d.added].some((i) => i >= (y.line || 0) && i <= (y.endLine || 0)))) continue;
      const allNew = hit === to - from + 1;
      if (allNew) { push({ op: 'add_node', node: { id: s.id, kind: s.kind, name: s.name, signature: s.signature } as ProposalChange['node'], code: { diff: hunksIn(d.hunks, from, to) } }, step); added.add(s.id); }
      else { push({ op: 'modify_node', target: s.id, code: { diff: hunksIn(d.hunks, from, to) } }, step); touched.add(s.id); }
    }
    const still = new Set(syms.map((s) => s.name));
    for (const r of declared(d.removed)) if (!still.has(r.name)) {
      const owner = r.kind === 'method' ? syms.find((s) => ['class', 'struct', 'interface', 'object'].includes(s.kind)) : undefined;
      const id = `${f.file}::${owner ? owner.name + '.' : ''}${r.name}`;
      push({ op: 'remove_node', target: id, node: { id, kind: r.kind } as ProposalChange['node'] }, step);
    }
    if (!steps[steps.length - 1].changes.length) push({ op: 'modify_node', target: f.file, code: { diff: f.diff } }, step);
  }
  // new links from changed or new symbols to new symbols
  const from = new Set([...added, ...touched]);
  for (const e of edges) if (from.has(e.from) && added.has(e.to) && e.from !== e.to) {
    const step = steps.find((s) => changes.some((c) => s.changes.includes(c.id) && (c.target === e.from || (c.node && c.node.id === e.from))))?.id || steps[0]?.id;
    if (step) push({ op: 'add_edge', edge: { from: e.from, to: e.to, relation: e.relation } }, step);
  }
  const n = changes.length;
  return {
    format: 'codeatlas.proposal/v1', id: `from-changes-${Date.now().toString(36)}`, title: o.title || 'Changes made', status: 'applied', author: o.source || 'changes',
    plan: { summary: `Built from ${files.length} changed file${files.length === 1 ? '' : 's'}: ${n} change${n === 1 ? '' : 's'} on the graph.`, steps: steps.filter((s) => s.changes.length) },
    changes,
  } as Proposal;
}
