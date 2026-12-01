/*
 * Code Atlas — change proposals (format "codeatlas.proposal/v1").
 *
 * A proposal is a plan document (what / why / how / risks / testing) plus a
 * list of graph changes: add/modify/remove/move nodes and add/remove edges.
 * See schema/proposal.schema.json and docs/PROPOSAL_FORMAT.md.
 */
import { KIND_INFO, RELATION_INFO } from './model.js';
import type {
  ChangeAnchor, ChangeOp, ChangeStatus, CodeAtlasIndex, DocInfo, IndexEdge, IndexNode, OverlayWarning,
  Proposal, ProposalChange, ReviewDecision,
} from './types.js';

export const FORMAT = 'codeatlas.proposal/v1' as const;
export const OPS: ChangeOp[] = ['add_node', 'modify_node', 'remove_node', 'move_node', 'add_edge', 'remove_edge'];
const STATUSES = ['draft', 'ready', 'approved', 'rejected', 'applied'];
export const OP_KIND: Record<ChangeOp, ChangeStatus> = {
  add_node: 'added', remove_node: 'removed', modify_node: 'modified', move_node: 'modified', add_edge: 'added', remove_edge: 'removed',
};

/** A value as an id string: strings as they are, numbers, objects with an `id` (or `path` / `name`); anything else undefined. */
export function idStr(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (v && typeof v === 'object') { const o = v as Record<string, unknown>; return idStr(o.id ?? o.path ?? o.name); }
  return undefined;
}
/** A value as text: strings, arrays of lines joined, numbers; anything else undefined. */
const textOf = (v: unknown): string | undefined => (typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => String(x ?? '')).join('\n') : typeof v === 'number' ? String(v) : undefined);

/** Verb aliases of the simple op form `<verb>_<category>`. */
const VERBS: Record<string, 'add' | 'modify' | 'remove' | 'move'> = { add: 'add', create: 'add', new: 'add', insert: 'add', update: 'modify', modify: 'modify', change: 'modify', edit: 'modify', delete: 'remove', remove: 'remove', drop: 'remove', move: 'move', relocate: 'move' };
/** Category aliases that mean a node or an edge of any kind. */
const NODE_WORDS = new Set(['node', 'symbol']), EDGE_WORDS = new Set(['edge', 'link', 'relation', 'dependency']);
const KIND_ALIAS: Record<string, string> = { folder: 'dir', directory: 'dir', fn: 'function', func: 'function', def: 'function', interface_: 'interface' };

/**
 * The canonical op of a change written in the simple form `<verb>_<category>` — add / update / delete / move, then
 * `node`, `edge`, a node kind (`function`, `class`, `file`, `folder`…) or a relation (`calls`, `imports`, `renders`…):
 * `add_function` → add_node (kind function), `delete_method` → remove_node, `add_calls` → add_edge (relation calls).
 * The stored ops (add_node, modify_node, remove_node, move_node, add_edge, remove_edge) pass through.
 */
export function canonicalOp(op: unknown, hasEdge = false): { op: ChangeOp | null; kind?: string; relation?: string; verb?: string; category?: string } {
  const raw = String(op ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if ((OPS as string[]).includes(raw)) return { op: raw as ChangeOp };
  const m = /^([a-z]+)(?:_(.+))?$/.exec(raw);
  if (!m) return { op: null };
  const verb = VERBS[m[1]];
  if (!verb) return { op: null };
  const word = m[2] || (hasEdge ? 'edge' : 'node');
  /** Has an object this own key? */
  const has = (o: object, w: string) => Object.prototype.hasOwnProperty.call(o, w);
  // plurals of kinds (add_functions) count as the kind; relation names keep their s (calls, imports)
  const c0 = has(RELATION_INFO, word) || has(KIND_INFO, word) || !has(KIND_INFO, word.replace(/s$/, '')) ? word : word.replace(/s$/, '');
  const isRel = has(RELATION_INFO, c0);
  if (EDGE_WORDS.has(c0) || isRel) {
    const op: ChangeOp | null = verb === 'remove' ? 'remove_edge' : verb === 'move' ? null : 'add_edge';
    return { op, relation: isRel ? c0 : undefined, verb, category: c0 };
  }
  const kind = KIND_ALIAS[c0] || (has(KIND_INFO, c0) ? c0 : undefined);
  if (!NODE_WORDS.has(c0) && !kind) return { op: null };
  return { op: `${verb}_node` as ChangeOp, kind, verb, category: c0 };
}

/**
 * One change made safe to use: the simple op form mapped to the stored op, and every id, relation, doc and code
 * field coerced to the type the rest of the app expects (AI-written proposals send objects, arrays and nulls).
 */
export function canonicalChange(raw: unknown, i = 0): ProposalChange {
  const c = (raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {}) as Record<string, unknown>;
  const edgeIn = c.edge && typeof c.edge === 'object' ? c.edge as Record<string, unknown> : null;
  const k = canonicalOp(c.op, !!edgeIn);
  const out: ProposalChange = { ...(c as unknown as ProposalChange), id: idStr(c.id) || `c${i + 1}`, op: (k.op || String(c.op ?? '')) as ChangeOp };
  if (k.op && k.op !== c.op) (out as ProposalChange & { opAs?: string }).opAs = String(c.op);
  for (const f of ['target', 'new_parent', 'step'] as const) { const v = idStr(c[f]); if (v) out[f] = v; else delete out[f]; }
  if (out.rationale !== undefined) out.rationale = textOf(c.rationale) ?? (c.rationale == null ? undefined : JSON.stringify(c.rationale));
  if (c.node && typeof c.node === 'object') {
    const n = { ...(c.node as Record<string, unknown>) };
    const id = idStr(n.id); if (id) n.id = id; else delete n.id;
    const par = idStr(n.parent); if (par) n.parent = par; else delete n.parent;
    if (n.name != null && typeof n.name !== 'string') n.name = String(n.name);
    if (n.doc != null && typeof n.doc !== 'string' && typeof n.doc !== 'object') n.doc = String(n.doc);
    if (!n.kind && k.kind) n.kind = k.kind;
    out.node = n as unknown as ProposalChange['node'];
  } else if (k.op === 'add_node' && out.target) {
    out.node = { id: out.target, kind: k.kind } as ProposalChange['node'];
  } else delete out.node;
  if (edgeIn) {
    const e = { ...edgeIn };
    for (const f of ['from', 'to'] as const) { const v = idStr(e[f]); if (v) e[f] = v; else delete e[f]; }
    const rel = idStr(e.relation) || k.relation; if (rel) e.relation = rel; else delete e.relation;
    out.edge = e as unknown as ProposalChange['edge'];
  } else delete out.edge;
  if (c.patch && typeof c.patch === 'object') {
    const pt = { ...(c.patch as Record<string, unknown>) };
    if (pt.doc != null && typeof pt.doc !== 'string' && typeof pt.doc !== 'object') pt.doc = String(pt.doc);
    out.patch = pt as ProposalChange['patch'];
  }
  if (c.code && typeof c.code === 'object') {
    const cd = { ...(c.code as Record<string, unknown>) };
    for (const f of ['before', 'after', 'diff', 'file', 'lang'] as const) { const v = textOf(cd[f]); if (v !== undefined) cd[f] = v; else delete cd[f]; }
    out.code = cd as ProposalChange['code'];
  } else delete out.code;
  return out;
}

/** Validation outcome: errors and warnings. */
export interface Validation { errors: string[]; warnings: string[] }

/** Validate a proposal object (untrusted JSON); warns when code changes carry no code (Apply cannot write them). Changes are canonicalised first (simple op form, coerced fields). */
export function validate(input: unknown): Validation {
  const errors: string[] = [], warnings: string[] = [];
  if (!input || typeof input !== 'object') return { errors: ['Proposal is not a JSON object'], warnings };
  const p = input as Partial<Proposal> & Record<string, unknown>;
  if (p.format !== FORMAT) {
    if (!p.format) warnings.push(`Missing "format" (expected "${FORMAT}")`);
    else errors.push(`Unsupported format "${String(p.format)}" (expected "${FORMAT}")`);
  }
  if (!p.title) errors.push('Missing "title"');
  if (!p.id) warnings.push('Missing "id" (one will be derived from the title)');
  if (p.status && !STATUSES.includes(p.status)) warnings.push(`Unknown status "${p.status}"`);
  if (!p.plan || typeof p.plan !== 'object') warnings.push('Missing "plan" document');
  else if (!p.plan.summary) warnings.push('Plan has no "summary"');
  else if (String(p.plan.summary).length > 400) warnings.push(`Plan summary is long (${String(p.plan.summary).length} chars) — 1–2 sentences read best`);
  if (!Array.isArray(p.changes)) { errors.push('"changes" must be an array'); return { errors, warnings }; }
  const ids = new Set<string>();
  const seqs = new Set<number>();
  p.changes.forEach((c0: ProposalChange, i: number) => {
    const where = `changes[${i}]${c0 && idStr(c0.id) ? ` (${idStr(c0.id)})` : ''}`;
    if (!c0 || typeof c0 !== 'object') { errors.push(`${where}: not an object`); return; }
    const c = canonicalChange(c0, i);
    if (!OPS.includes(c.op)) { errors.push(`${where}: unknown op "${String(c.op)}"`); return; }
    if (c.id) { if (ids.has(c.id)) errors.push(`${where}: duplicate id`); ids.add(c.id); }
    if (c.op === 'add_node' && !(c.node && c.node.id)) errors.push(`${where}: add_node needs node.id`);
    if ((c.op === 'modify_node' || c.op === 'remove_node' || c.op === 'move_node') && !c.target) errors.push(`${where}: ${c.op} needs "target"`);
    if (c.op === 'move_node' && !c.new_parent) errors.push(`${where}: move_node needs "new_parent"`);
    if ((c.op === 'add_edge' || c.op === 'remove_edge') && !(c.edge && c.edge.from && c.edge.to)) errors.push(`${where}: ${c.op} needs edge.from and edge.to`);
    if (c.op === 'add_edge' && c.edge && !c.edge.relation) warnings.push(`${where}: edge.relation missing, "calls" assumed`);
    if (typeof c.rationale === 'string' && c.rationale.length > 240) warnings.push(`${where}: rationale is long (${c.rationale.length} chars) — one sentence reads best`);
    if (!c.rationale) warnings.push(`${where}: no rationale`);
    if (c.seq !== undefined) {
      if (!Number.isInteger(c.seq) || c.seq < 1) warnings.push(`${where}: "seq" should be a positive integer (got ${JSON.stringify(c.seq)}); it is ignored`);
      else if (seqs.has(c.seq)) warnings.push(`${where}: duplicate seq ${c.seq} (file order breaks the tie)`);
      else seqs.add(c.seq);
    }
  });
  if (p.plan && Array.isArray(p.plan.steps)) {
    for (const s of p.plan.steps) for (const cid of s.changes || []) if (!ids.has(cid)) warnings.push(`plan step "${s.id || s.title}" references unknown change "${cid}"`);
  }
  const noCode = (p.changes as ProposalChange[]).filter((c) => c && ['add_node', 'modify_node', 'remove_node', 'move_node'].includes(c.op) && !(c.code && (c.code.diff || c.code.after || c.code.before)) && c.op !== 'remove_node');
  if (noCode.length) warnings.push(`${noCode.length} code change${noCode.length === 1 ? ' has' : 's have'} no code (${noCode.slice(0, 5).map((c) => c.id).join(', ')}${noCode.length > 5 ? ', …' : ''}): Apply cannot write ${noCode.length === 1 ? 'it' : 'them'}; the AI can implement ${noCode.length === 1 ? 'it' : 'them'}.`);
  return { errors, warnings };
}

/** Normalize: give every change an id, default fields. Does not mutate the input. Every change goes through canonicalChange. */
export function normalize(input: unknown): Proposal {
  const q = JSON.parse(JSON.stringify(input)) as Proposal;
  q.format = q.format || FORMAT;
  q.id = q.id || String(q.title || 'proposal').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  q.status = q.status || 'draft';
  q.plan = q.plan || {};
  q.changes = (Array.isArray(q.changes) ? q.changes : []).map((c, i) => canonicalChange(c, i));
  q.title = typeof q.title === 'string' ? q.title : String(q.title ?? 'Proposal');
  // Every change gets a stable review number: after the highest given one, in file order.
  let next = Math.max(0, ...q.changes.map((c) => (Number.isInteger(c.seq) && (c.seq as number) >= 1 ? (c.seq as number) : 0))) + 1;
  for (const c of q.changes) if (!(Number.isInteger(c.seq) && (c.seq as number) >= 1)) c.seq = next++;
  return q;
}

/** The parent id of a node id (file for symbols, folder for files). */
export function parentFromId(id: string): string | null {
  const i = id.indexOf('::');
  if (i >= 0) {
    const file = id.slice(0, i);
    const qual = id.slice(i + 2);
    const dot = qual.lastIndexOf('.');
    return dot >= 0 ? file + '::' + qual.slice(0, dot) : file;
  }
  const s = id.lastIndexOf('/');
  return s >= 0 ? id.slice(0, s) : null;
}

/** The display name encoded in a node id. */
function nameFromId(id: string): string {
  const i = id.indexOf('::');
  if (i >= 0) { const q = id.slice(i + 2); return q.slice(q.lastIndexOf('.') + 1).replace(/@\d+$/, ''); }
  return id.slice(id.lastIndexOf('/') + 1);
}

/** Guess a node kind from its id. */
function guessKind(id: string): string {
  if (id.includes('::')) return 'function';
  return /\.[A-Za-z0-9]+$/.test(id.slice(id.lastIndexOf('/') + 1)) ? 'file' : 'dir';
}

/** Accept a docstring as text or structured and return structured docs. */
function toDoc(d: string | DocInfo | undefined): DocInfo | undefined {
  if (d == null) return undefined;
  if (typeof d !== 'string') return d;
  return { text: d, summary: d.split(/\n\s*\n/)[0].replace(/\s+/g, ' '), description: d, params: [], returns: [], throws: [], tags: [] };
}

/** Find a node by a loosely written id (case, separators). */
function relaxedFind(nodes: Map<string, IndexNode>, id: string | undefined): string | null {
  if (!id) return null;
  if (nodes.has(id)) return id;
  const alt = id.replace(/#/g, '.');
  if (nodes.has(alt)) return alt;
  for (const k of nodes.keys()) if (k.startsWith(id + '@')) return k;
  return null;
}

/** Copy only the listed keys of an object. */
function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Partial<T> {
  const r: Partial<T> = {};
  for (const k of keys) if (o[k] !== undefined) r[k] = o[k];
  return r;
}

/** A proposal applied to the base graph: nodes, edges and warnings. */
export interface Overlay {
  index: CodeAtlasIndex;
  warnings: OverlayWarning[];
  anchors: ChangeAnchor[];
  touched: Map<string, { proposal: string; change: string }[]>;
}

/**
 * Overlay proposals on an index. Returns a new index plus diagnostics.
 * Rejected changes (review[`${proposalId}/${changeId}`] === 'rejected') are skipped. Each change is applied on its own (an error is a warning); "applied" proposals mark existing nodes added and draw deleted ones as ghosts. */
export function apply(index: CodeAtlasIndex, proposals: Proposal[], opts?: { review?: Record<string, ReviewDecision> }): Overlay {
  const review = (opts && opts.review) || {};
  const nodes = new Map<string, IndexNode>();
  for (const n of index.nodes) nodes.set(n.id, Object.assign({}, n));
  const edges: IndexEdge[] = index.edges.map((e) => Object.assign({}, e));
  const warnings: OverlayWarning[] = [];
  const anchors: ChangeAnchor[] = [];
  const touched = new Map<string, { proposal: string; change: string }[]>();
  const touch = (id: string, p: Proposal, c: ProposalChange) => {
    if (!touched.has(id)) touched.set(id, []);
    touched.get(id)!.push({ proposal: p.id, change: c.id });
  };
  const ensureParents = (id: string, key: string) => {
    let parent = parentFromId(id);
    while (parent && !nodes.has(parent)) {
      nodes.set(parent, {
        id: parent, kind: guessKind(parent), name: nameFromId(parent), parent: parentFromId(parent),
        path: parent.split('::')[0], status: 'added', proposed: true, changes: [key],
      });
      parent = parentFromId(parent);
    }
  };
  const snapshot = (n: IndexNode) => pick(n, ['name', 'kind', 'signature', 'doc', 'line', 'endLine']);

  for (const p of proposals) {
    const rev = p.base && p.base.index_rev;
    const cur = index.meta && index.meta.rev;
    if (rev && cur && !String(cur).startsWith(String(rev)) && !String(rev).startsWith(String(cur))) {
      warnings.push({ proposal: p.id, change: null, message: `Proposal was written against ${rev}, index is at ${cur}` });
    }
    for (const c of (p.changes || []).map((x, i) => canonicalChange(x, i))) {
      const key = `${p.id}/${c.id}`;
      if (review[key] === 'rejected') continue;
      const warn = (m: string) => warnings.push({ proposal: p.id, change: c.id, message: m });
      const anchor = (id: string, kind: ChangeStatus, edge?: boolean) => anchors.push({ id, kind, proposal: p.id, change: c.id, edge });
      try { switch (c.op) {
        case 'add_node': {
          const nd = c.node;
          if (!nd || !nd.id) { warn('add_node without node.id'); break; }
          const id = nd.id;
          const existing = nodes.get(id);
          if (existing && p.status === 'applied') {
            // a proposal built from changes already made: the node is in the index — mark it added
            existing.status = 'added';
            (existing.changes = existing.changes || []).push(key);
            anchor(id, 'added');
            touch(id, p, c);
            break;
          }
          if (existing) {
            warn(`add_node: "${id}" already exists — shown as a modification`);
            existing.before = existing.before || snapshot(existing);
            if (nd.signature) existing.signature = nd.signature;
            if (nd.doc) existing.doc = toDoc(nd.doc);
            existing.status = existing.status || 'modified';
            (existing.changes = existing.changes || []).push(key);
            anchor(id, 'modified');
            touch(id, p, c);
            break;
          }
          const parent = nd.parent || parentFromId(id);
          if (parent && !nodes.has(parent)) ensureParents(id, key);
          nodes.set(id, {
            id, kind: nd.kind || guessKind(id), name: nd.name || nameFromId(id), parent: parent || null,
            path: nd.path || id.split('::')[0], line: nd.line, endLine: nd.endLine,
            signature: nd.signature, doc: toDoc(nd.doc), status: 'added', proposed: true, changes: [key], test: !!nd.test,
          });
          anchor(id, 'added');
          touch(id, p, c);
          break;
        }
        case 'modify_node': {
          const id = relaxedFind(nodes, c.target);
          if (!id) { warn(`modify_node: target "${c.target}" not found in index`); break; }
          const n = nodes.get(id)!;
          n.before = n.before || snapshot(n);
          const { doc, ...rest } = c.patch || {};
          Object.assign(n, rest);
          if (doc !== undefined) n.doc = toDoc(doc);
          if (n.status !== 'added' && n.status !== 'removed') n.status = 'modified';
          (n.changes = n.changes || []).push(key);
          anchor(id, 'modified');
          touch(id, p, c);
          break;
        }
        case 'remove_node': {
          const id = relaxedFind(nodes, c.target);
          if (!id && p.status === 'applied' && c.target) {
            // already deleted from the code: draw it as a removed ghost in its parent, so it can be reviewed
            const t = c.target, parent = parentFromId(t);
            if (parent && !nodes.has(parent)) ensureParents(t, key);
            nodes.set(t, { id: t, kind: (c.node && c.node.kind) || guessKind(t), name: nameFromId(t), parent: parent || null, path: t.split('::')[0], status: 'removed', proposed: true, changes: [key] });
            anchor(t, 'removed');
            touch(t, p, c);
            break;
          }
          if (!id) { warn(`remove_node: target "${c.target}" not found in index`); break; }
          const doomed = new Set([id]);
          let grew = true;
          while (grew) {
            grew = false;
            for (const n of nodes.values()) if (n.parent && doomed.has(n.parent) && !doomed.has(n.id)) { doomed.add(n.id); grew = true; }
          }
          for (const d of doomed) {
            const n = nodes.get(d)!;
            n.status = 'removed';
            (n.changes = n.changes || []).push(key);
          }
          for (const e of edges) if (doomed.has(e.from) || doomed.has(e.to)) { e.status = 'removed'; (e.changes = e.changes || []).push(key); }
          anchor(id, 'removed');
          touch(id, p, c);
          break;
        }
        case 'move_node': {
          const id = relaxedFind(nodes, c.target);
          if (!id || !c.new_parent) { warn(`move_node: target "${c.target}" not found in index`); break; }
          if (!nodes.has(c.new_parent)) {
            ensureParents(c.new_parent, key);
            nodes.set(c.new_parent, {
              id: c.new_parent, kind: guessKind(c.new_parent), name: nameFromId(c.new_parent), parent: parentFromId(c.new_parent),
              path: c.new_parent.split('::')[0], status: 'added', proposed: true, changes: [key],
            });
          }
          const n = nodes.get(id)!;
          n.before = n.before || snapshot(n);
          n.before.parent = n.parent;
          n.parent = c.new_parent;
          if (n.status !== 'added') n.status = 'modified';
          n.moved = true;
          (n.changes = n.changes || []).push(key);
          anchor(id, 'modified');
          touch(id, p, c);
          break;
        }
        case 'add_edge': {
          const ed = c.edge;
          const from = relaxedFind(nodes, ed && ed.from), to = relaxedFind(nodes, ed && ed.to);
          if (!ed || !from || !to) { warn(`add_edge: ${!from ? `"${ed && ed.from}"` : `"${ed && ed.to}"`} not found (add it with add_node first)`); break; }
          edges.push({ from, to, relation: ed.relation || 'calls', confidence: ed.confidence || 'typed', count: ed.count || 1, status: 'added', proposed: true, changes: [key], rationale: c.rationale });
          anchor(from, 'added', true);
          touch(from, p, c); touch(to, p, c);
          break;
        }
        case 'remove_edge': {
          const ed = c.edge;
          const from = relaxedFind(nodes, ed && ed.from), to = relaxedFind(nodes, ed && ed.to);
          const hits = ed ? edges.filter((e) => e.from === from && e.to === to && (!ed.relation || e.relation === ed.relation)) : [];
          if (!ed || !from || !hits.length) { warn(`remove_edge: no ${(ed && ed.relation) || ''} edge ${ed && ed.from} → ${ed && ed.to} in index`); break; }
          for (const e of hits) { e.status = 'removed'; (e.changes = e.changes || []).push(key); }
          anchor(from, 'removed', true);
          touch(from, p, c); if (to) touch(to, p, c);
          break;
        }
        default:
          warn(`unknown op "${String((c as ProposalChange).op)}"`);
      } } catch (err) { warn(`could not apply this change: ${(err as Error).message}`); }
    }
  }

  const merged: CodeAtlasIndex = Object.assign({}, index, {
    nodes: [...nodes.values()],
    edges,
    proposals: proposals.map((p) => ({ id: p.id, title: p.title, status: p.status, base: p.base })),
  });
  return { index: merged, warnings, anchors, touched };
}

/**
 * The changes in review order: `seq` ascending, changes without a valid `seq`
 * after the numbered ones, ties and unnumbered ones in file order. Always a
 * new array; the single source of order for the list, plan view and stepper.
 */
export function orderedChanges(p: Pick<Proposal, 'changes'>): ProposalChange[] {
  const valid = (c: ProposalChange) => Number.isInteger(c.seq) && (c.seq as number) >= 1;
  return (p.changes || []).map((c, i) => ({ c, i }))
    .sort((a, b) => (valid(a.c) ? (a.c.seq as number) : Infinity) - (valid(b.c) ? (b.c.seq as number) : Infinity) || a.i - b.i)
    .map((x) => x.c);
}

/** Short label for a change (for lists). */
export function describe(c: ProposalChange): string {
  switch (c.op) {
    case 'add_node': return (c.node && c.node.id) || '?';
    case 'modify_node': case 'remove_node': return c.target || '?';
    case 'move_node': return `${c.target} → ${c.new_parent}`;
    case 'add_edge': case 'remove_edge': return `${c.edge && c.edge.from} -> ${c.edge && c.edge.to} [${(c.edge && c.edge.relation) || 'calls'}]`;
    default: return String((c as ProposalChange).op);
  }
}

/** Existing node ids whose impact should be analysed for a proposal. */
export function impactSeeds(p: Proposal, index: CodeAtlasIndex): string[] {
  const ids = new Set(index.nodes.map((n) => n.id));
  const seeds = new Set<string>();
  for (const c of p.changes || []) {
    if ((c.op === 'modify_node' || c.op === 'remove_node' || c.op === 'move_node') && c.target && ids.has(c.target)) seeds.add(c.target);
    if ((c.op === 'add_edge' || c.op === 'remove_edge') && c.edge && ids.has(c.edge.from)) seeds.add(c.edge.from);
  }
  return [...seeds];
}
