/*
 * Code Atlas — compute what is visible at one drill-down level.
 *
 * The children of the current container are shown, and (with a depth) their
 * own children drawn inside them. Every underlying edge between two different
 * drawn boxes is rolled up onto the innermost drawn boxes and counted.
 */
import type { ChangeAnchor, ChangeStatus, Confidence, Finding, IndexEdge, IndexNode } from './types.js';
import { CONF_RANK, type Model } from './model.js';

export const REL_PRIORITY = ['http_calls', 'messages', 'calls', 'renders', 'extends', 'implements', 'overrides', 'instantiates', 'injects', 'throws',
  'uses_type', 'writes', 'reads', 'decorated_by', 'uses', 'imports', 'exports', 'depends_on', 'tested_by', 'member'];

/** Filters applied when computing a level of the graph. `depth` draws inner contents inside boxes, within the `maxInner` / `maxNodes` limits. `open` / `closed` are boxes opened or closed by hand. `linkBudget` limits the links that boxes opened by default may bring; `trimAmbiguous` drops name-only links over it. */
export interface LevelFilters {
  hiddenKinds?: Set<string>;
  hiddenRelations?: Set<string>;
  hiddenConfidences?: Set<string>;
  showTests?: boolean;
  strongestOnly?: boolean;
  showRemoved?: boolean;
  /** how many levels of inner contents to draw inside each box by default (0 = only the boxes) */
  depth?: number;
  /** boxes the developer opened (drawn open whatever the depth or their size) */
  open?: Set<string>;
  /** boxes the developer closed (drawn closed whatever the depth) */
  closed?: Set<string>;
  /** a box is opened inline only when it has at most this many visible children */
  maxInner?: number;
  /** stop opening boxes inline once this many boxes are drawn */
  maxNodes?: number;
  /** boxes opened by default (not by hand) open, smallest first, only while the level keeps at most this many links (0 / unset = no limit) */
  linkBudget?: number;
  /** when more links than the budget are drawn, leave out the ones that are only name matches (ambiguous, no proposal change) */
  trimAmbiguous?: boolean;
}

/** A link between two boxes of a level with its rolled-up counts. */
export interface LevelLink {
  id: string;
  from: string;
  to: string;
  relation: string;
  count: number;
  edges: number;
  confidence: Confidence;
  byConfidence: Partial<Record<Confidence, number>>;
  status: ChangeStatus | null;
  statusCounts: Partial<Record<ChangeStatus, number>>;
  cross?: boolean;
}

/** One level of the graph: the boxes and links visible inside a container. `parents` places inner boxes in their box; `folded` lists boxes kept closed. `openable` lists the drawn boxes that have contents; `foldReason` says why a box stayed closed and `hiddenAmbiguous` counts name-only links left out. */
export interface Level {
  container: string;
  nodes: IndexNode[];
  /** inner box id → the drawn box it sits in (only when inner contents are shown) */
  parents: Record<string, string>;
  /** boxes not opened inline because they hold too much */
  folded: string[];
  /** why each folded box stayed closed: too many children or boxes ('size'), or opening it would pass the link budget ('links') */
  foldReason: Record<string, 'size' | 'links'>;
  /** drawn boxes that have contents (each can be opened or closed in place) */
  openable: string[];
  links: LevelLink[];
  /** name-only links left out because the level had more links than the budget (trimAmbiguous) */
  hiddenAmbiguous: number;
  totalLinks: number;
  totalUnderlying: number;
}

/** Compute the boxes and rolled-up links shown inside a container. With a depth, boxes are opened inline and links go to the innermost drawn boxes. Boxes opened by hand open past the depth, size and link limits; boxes closed by hand stay closed. Boxes opened by default open smallest first while the level stays within `linkBudget` links. */
export function computeLevel(model: Model, container: string | null, f?: LevelFilters): Level {
  const filters = f || {};
  const hiddenKinds = filters.hiddenKinds || new Set<string>();
  const hiddenRel = filters.hiddenRelations || new Set<string>();
  const hiddenConf = filters.hiddenConfidences || new Set<string>();
  const showTests = !!filters.showTests;
  const key = container || '';

  const visible: IndexNode[] = [];
  const visibleSet = new Set<string>();
  const parents: Record<string, string> = {};
  const folded: string[] = [];
  /** The children of a box that pass the filters. */
  const shown = (id: string): IndexNode[] => {
    const out: IndexNode[] = [];
    for (const c of model.childrenOf(id)) {
      const n = model.get(c);
      if (!n || hiddenKinds.has(n.kind) || (!showTests && n.test) || (filters.showRemoved === false && n.status === 'removed')) continue;
      out.push(n);
    }
    return out;
  };
  for (const n of shown(key)) { visible.push(n); visibleSet.add(n.id); }
  // Inner contents: open boxes inline, breadth first — to the default depth (small boxes only),
  // plus the boxes the developer opened, minus the ones they closed.
  const depth = Math.max(0, Math.min(5, filters.depth || 0));
  const maxInner = filters.maxInner || 40, maxNodes = filters.maxNodes || 400;
  const opened = filters.open || new Set<string>(), closed = filters.closed || new Set<string>();
  const openable: string[] = [];
  const foldReason: Record<string, 'size' | 'links'> = {};
  const budget = Math.max(0, filters.linkBudget || 0);
  // Link budget: the links the level would draw, counted per (from, to[, relation]) key and kept up to date as boxes open.
  const keep = (e: IndexEdge): boolean => {
    if (e.relation === 'member' || hiddenRel.has(e.relation) || hiddenConf.has(e.confidence)) return false;
    if (!showTests) { const fn = model.get(e.from), tn = model.get(e.to); if ((fn && fn.test) || (tn && tn.test)) return false; }
    return true;
  };
  const edges = budget ? model.edges.filter(keep) : [];
  const incident = new Map<string, number[]>();
  /** The innermost drawn box holding a node, walking up (null when outside the level). */
  const drawnOf = (id: string): string | null => {
    for (let cur: string | undefined = id; cur && cur !== key; cur = model.get(cur)?.parent || undefined) if (visibleSet.has(cur)) return cur;
    return null;
  };
  /** The key of the link an edge rolls up to now, or null when it is not drawn. */
  const linkKey = (e: IndexEdge): string | null => {
    const a = drawnOf(e.from), b = a && drawnOf(e.to);
    if (!a || !b || a === b || enclosesNow(a, b) || enclosesNow(b, a)) return null;
    return filters.strongestOnly ? a + '\u0000' + b : a + '\u0000' + b + '\u0000' + e.relation;
  };
  /** Is box `a` drawn around box `b` (with the parents placed so far)? */
  const enclosesNow = (a: string, b: string): boolean => { for (let p = parents[b]; p; p = parents[p]) if (p === a) return true; return false; };
  const keyCount = new Map<string, number>();
  /** Count a link key up or down (dropped at 0). */
  const bump = (k: string | null, by: number) => { if (!k) return; const v = (keyCount.get(k) || 0) + by; if (v > 0) keyCount.set(k, v); else keyCount.delete(k); };
  if (budget) {
    edges.forEach((e, i) => {
      for (const end of [e.from, e.to]) { let l = incident.get(end); if (!l) incident.set(end, (l = [])); l.push(i); }
      bump(linkKey(e), 1);
    });
  }
  /** Edges with an end inside a box. */
  const edgesUnder = (id: string): number[] => {
    const out = new Set<number>();
    for (const d of [id, ...model.descendants(id)]) for (const i of incident.get(d) || []) out.add(i);
    return [...out];
  };
  /** Open a box: draw its children inside it (and keep the link count current). */
  const openBox = (box: IndexNode, kids: IndexNode[], next: IndexNode[]) => {
    const touched = budget ? edgesUnder(box.id) : [];
    for (const i of touched) bump(linkKey(edges[i]), -1);
    for (const k of kids) { visible.push(k); visibleSet.add(k.id); parents[k.id] = box.id; next.push(k); }
    for (const i of touched) bump(linkKey(edges[i]), 1);
  };
  /** How many links the level would have with a box open (it is opened and closed again). */
  const linksIfOpen = (box: IndexNode, kids: IndexNode[]): number => {
    const touched = edgesUnder(box.id);
    const before = touched.map((i) => linkKey(edges[i]));
    for (const k of before) bump(k, -1);
    for (const k of kids) { visibleSet.add(k.id); parents[k.id] = box.id; }
    const after = touched.map((i) => linkKey(edges[i]));
    for (const k of after) bump(k, 1);
    const n = keyCount.size;
    for (const k of after) bump(k, -1);
    for (const k of kids) { visibleSet.delete(k.id); delete parents[k.id]; }
    for (const k of before) bump(k, 1);
    return n;
  };
  let ring = visible.slice();
  for (let d = 0; ring.length && d < 50; d++) {
    const next: IndexNode[] = [];
    const auto: { box: IndexNode; kids: IndexNode[]; cost: number }[] = [];
    for (const box of ring) {
      const kids = shown(box.id);
      if (!kids.length) continue;
      openable.push(box.id);
      if (closed.has(box.id)) continue;
      const asked = opened.has(box.id);
      if (!asked && d >= depth) continue;
      if ((!asked && kids.length > maxInner) || visible.length + kids.length > maxNodes) { folded.push(box.id); foldReason[box.id] = 'size'; continue; }
      // boxes opened by hand open first, whatever the budget
      if (asked || !budget) openBox(box, kids, next);
      else auto.push({ box, kids, cost: 0 });
    }
    // boxes opened by default: the ones that add the fewest links first, while the level stays within the budget
    for (const a of auto) a.cost = linksIfOpen(a.box, a.kids) - keyCount.size;
    auto.sort((x, y) => x.cost - y.cost || x.kids.length - y.kids.length || x.box.id.localeCompare(y.box.id));
    for (const a of auto) {
      if (visible.length + a.kids.length > maxNodes) { folded.push(a.box.id); foldReason[a.box.id] = 'size'; continue; }
      if (linksIfOpen(a.box, a.kids) > budget) { folded.push(a.box.id); foldReason[a.box.id] = 'links'; continue; }
      openBox(a.box, a.kids, next);
    }
    ring = next;
  }

  const memo = new Map<string, string | null>();
  /** The innermost drawn box that holds a node (the node itself when drawn). */
  const visAncestor = (id: string): string | null => {
    const m = memo.get(id);
    if (m !== undefined) return m;
    let r: string | null = null;
    if (visibleSet.has(id)) r = id;
    else {
      const n = model.get(id);
      r = n && n.parent && n.parent !== key && model.get(n.parent) ? visAncestor(n.parent) : null;
    }
    memo.set(id, r);
    return r;
  };
  /** Is box `a` drawn around box `b`? */
  const encloses = (a: string, b: string): boolean => { for (let p = parents[b]; p; p = parents[p]) if (p === a) return true; return false; };

  const groups = new Map<string, LevelLink>();
  let totalUnderlying = 0;
  for (const e of model.edges) {
    if (e.relation === 'member') continue;
    if (hiddenRel.has(e.relation) || hiddenConf.has(e.confidence)) continue;
    if (!showTests) {
      const fn = model.get(e.from), tn = model.get(e.to);
      if ((fn && fn.test) || (tn && tn.test)) continue;
    }
    const a = visAncestor(e.from);
    if (!a) continue;
    const b = visAncestor(e.to);
    if (!b || a === b || encloses(a, b) || encloses(b, a)) continue;
    totalUnderlying++;
    const k = a + '\u0000' + b + '\u0000' + e.relation;
    let g = groups.get(k);
    if (!g) {
      g = { id: 'e:' + k, from: a, to: b, relation: e.relation, count: 0, edges: 0, confidence: 'ambiguous', byConfidence: {}, status: null, statusCounts: {} };
      groups.set(k, g);
    }
    g.count += e.count || 1;
    g.edges++;
    g.byConfidence[e.confidence] = (g.byConfidence[e.confidence] || 0) + 1;
    if (CONF_RANK[e.confidence] > CONF_RANK[g.confidence]) g.confidence = e.confidence;
    if (e.status) g.statusCounts[e.status] = (g.statusCounts[e.status] || 0) + 1;
  }

  let links = [...groups.values()];
  for (const g of links) {
    // An aggregated link is "added"/"removed" only if all its underlying edges are.
    const sc = g.statusCounts;
    if (sc.added === g.edges) g.status = 'added';
    else if (sc.removed === g.edges) g.status = 'removed';
    else if (sc.added || sc.removed) g.status = 'modified';
  }
  const totalLinks = links.length;
  if (filters.strongestOnly) {
    const best = new Map<string, LevelLink>();
    for (const g of links) {
      const pk = g.from + '\u0000' + g.to;
      const cur = best.get(pk);
      if (!cur || better(g, cur)) best.set(pk, g);
    }
    links = [...best.values()];
  }
  let hiddenAmbiguous = 0;
  if (filters.trimAmbiguous && budget && links.length > budget) {
    const kept = links.filter((g) => g.confidence !== 'ambiguous' || g.status);
    hiddenAmbiguous = links.length - kept.length;
    links = kept;
  }
  return { container: key, nodes: visible, parents, folded, foldReason, openable, links, hiddenAmbiguous, totalLinks, totalUnderlying };
}

/** Is link `a` stronger than link `b` (changes, count, relation priority)? */
function better(a: LevelLink, b: LevelLink): boolean {
  // Proposal changes always win so they stay visible.
  const sa = a.status ? 1 : 0, sb = b.status ? 1 : 0;
  if (sa !== sb) return sa > sb;
  if (a.count !== b.count) return a.count > b.count;
  return REL_PRIORITY.indexOf(a.relation) < REL_PRIORITY.indexOf(b.relation);
}

/** Counts of proposal changes on a box. */
export interface Badge { added: number; removed: number; modified: number; total: number }

/** Proposal badge counts per visible node: changes anchored in its subtree. */
export function changeBadges(model: Model, visibleIds: string[], anchors?: Pick<ChangeAnchor, 'id' | 'kind'>[]): Map<string, Badge> {
  const res = new Map<string, Badge>();
  const set = new Set(visibleIds);
  let list = anchors;
  if (!list) {
    list = [];
    for (const n of model.nodes.values()) if (n.status) list.push({ id: n.id, kind: n.status });
  }
  for (const a of list) {
    if (!model.get(a.id)) continue;
    for (const c of model.ancestors(a.id).concat([a.id])) {
      if (!set.has(c)) continue;
      let b = res.get(c);
      if (!b) res.set(c, (b = { added: 0, removed: 0, modified: 0, total: 0 }));
      b[a.kind]++;
      b.total++;
    }
  }
  return res;
}

// ------------------------------------------------------------ findings

/** Which findings to show: severities, categories and rules hidden, and whether baselined / dismissed ones show. */
export interface FindingFilters { hiddenSeverities?: Set<string>; hiddenCategories?: Set<string>; hiddenRules?: Set<string>; /** also findings in the baseline or dismissed as not useful */ showBaselined?: boolean; /** fingerprints dismissed as not useful */ dismissed?: Set<string> }
/** Counts of findings on a box by severity. */
export interface FindingBadge { total: number; docs: number; error: number; warning: number; info: number; hint: number }

/** 'docs' for missing-docs rules, otherwise the rule's category or 'rules'. */
export const findingCategory = (f: Finding): string => f.category || 'rules';

/** Titles of the checks Code Atlas computes itself (their findings have no YAML rule). */
export const BUILTIN_TITLES: Record<string, string> = {
  'design-cycle': 'Files in a dependency cycle', 'design-folder-cycle': 'Folders in a dependency cycle', 'design-layer': 'Layer rule broken', 'design-forbidden': 'Forbidden dependency', 'design-layer-skip': 'Layer skipped', 'health-dead-code': 'Never used',
  'design-long-function': 'Long function', 'design-many-params': 'Too many parameters', 'design-large-class': 'Large class', 'design-large-file': 'Large file',
  'design-high-fan-out': 'Calls too many other functions', 'design-zone-of-pain': 'Concrete and widely used (hard to change)',
  'health-complexity': 'Many paths (cyclomatic complexity)', 'health-cognitive': 'Hard to understand (cognitive complexity)', 'health-crap': 'Risky to change (CRAP)',
  'health-maintainability': 'Low maintainability index', 'health-big-o': 'Grows fast with input (estimated Big-O)', 'health-duplicate': 'Copied code',
  'health-hotspot': 'Hotspot: complex and changed often', 'health-change-coupling': 'Changes together without a dependency',
  'docs-folder-missing': 'Folder without a README', 'docs-missing': 'Missing documentation',
};

/** A rule's short title: the built-in title, or its message without the matched code ($VARS become …), or its id. */
export function ruleTitleOf(id: string, message: string): string {
  if (BUILTIN_TITLES[id]) return BUILTIN_TITLES[id];
  const t = message.replace(/\s*[:—–-]\s*`?\$[A-Z_]+`?.*$/, '').replace(/\$[A-Z_]+/g, '…').replace(/`/g, '').trim();
  return t || id;
}

/** Apply severity, category and rule filters to findings. Baselined and dismissed findings are hidden unless showBaselined. */
export function filterFindings(findings: Finding[] | undefined, f?: FindingFilters): Finding[] {
  const ff = f || {};
  return (findings || []).filter((x) => (ff.showBaselined || !(x.baselined || (x.fp && ff.dismissed && ff.dismissed.has(x.fp))))
    && !(ff.hiddenSeverities && ff.hiddenSeverities.has(x.severity))
    && !(ff.hiddenCategories && ff.hiddenCategories.has(findingCategory(x)))
    && !(ff.hiddenRules && ff.hiddenRules.has(x.rule)));
}

/** Finding counts per visible node, rolled up from everything in its subtree. */
export function findingBadges(model: Model, visibleIds: string[], findings: Finding[]): Map<string, FindingBadge> {
  const res = new Map<string, FindingBadge>();
  const set = new Set(visibleIds);
  for (const f of findings) {
    if (!f.node || !model.get(f.node)) continue;
    for (const c of model.ancestors(f.node).concat([f.node])) {
      if (!set.has(c)) continue;
      let b = res.get(c);
      if (!b) res.set(c, (b = { total: 0, docs: 0, error: 0, warning: 0, info: 0, hint: 0 }));
      b.total++;
      if (findingCategory(f) === 'docs') b.docs++;
      b[f.severity] = (b[f.severity] || 0) + 1;
    }
  }
  return res;
}

/** Findings attached to `id` or anything below it. */
export function findingsUnder(model: Model, id: string, findings: Finding[]): Finding[] {
  return findings.filter((f) => f.node && (f.node === id || model.ancestors(f.node).includes(id)));
}

// ------------------------------------------------------------ node descriptions (hover cards)

export interface NodeCard {
  id: string;
  kind: string;
  name: string;
  test: boolean;
  location?: string;
  signature?: string;
  /** first sentences of the docstring, or undefined when there is none */
  doc?: string;
  documentable: boolean;
  contains: string[];
  out: [string, number][];
  in: [string, number][];
  findings: { total: number; docs: number; top?: string };
  routes: string[];
  language?: string;
  status?: string;
  changes: { key: string; op?: string; seq?: number; rationale?: string }[];
}

const SKIP_REL = new Set(['member']);
const UNDOC = new Set(['dir', 'repository', 'package']);

/** Everything a hover card shows about a node (pure; the renderer lays it out). */
export function describeNode(model: Model, id: string, opts?: { findings?: Finding[]; change?: (key: string) => { op?: string; seq?: number; rationale?: string } | null }): NodeCard | null {
  const n = model.get(id);
  if (!n) return null;
  const out = new Map<string, number>(), inc = new Map<string, number>();
  for (const e of model.edges) {
    if (SKIP_REL.has(e.relation)) continue;
    if (e.from === id) out.set(e.relation, (out.get(e.relation) || 0) + (e.count || 1));
    if (e.to === id) inc.set(e.relation, (inc.get(e.relation) || 0) + (e.count || 1));
  }
  const kids = new Map<string, number>();
  for (const k of model.childrenOf(id)) { const kk = model.get(k); if (kk) kids.set(kk.kind, (kids.get(kk.kind) || 0) + 1); }
  const fs = opts && opts.findings ? findingsUnder(model, id, opts.findings) : [];
  const byRule = new Map<string, number>();
  for (const f of fs) byRule.set(f.rule, (byRule.get(f.rule) || 0) + 1);
  const top = [...byRule.entries()].sort((a, b) => b[1] - a[1])[0];
  const text = n.doc && (n.doc.summary || n.doc.text);
  const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]) as [string, number][];
  return {
    id, kind: n.kind, name: n.name || id, test: !!n.test,
    location: n.path && !UNDOC.has(n.kind) ? `${n.path}${n.line && n.kind !== 'file' ? ':' + n.line + (n.endLine && n.endLine !== n.line ? '-' + n.endLine : '') : ''}` : undefined,
    signature: n.signature, language: n.language, status: n.status,
    doc: text ? String(text).replace(/\s+/g, ' ').trim().slice(0, 240) : undefined,
    documentable: true,
    contains: [...kids.entries()].map(([k, c]) => `${c} ${k}${c > 1 && !k.endsWith('s') ? 's' : ''}`),
    out: sorted(out), in: sorted(inc),
    findings: { total: fs.length, docs: fs.filter((f) => findingCategory(f) === 'docs').length, top: top ? `${top[0]} ×${top[1]}` : undefined },
    routes: (n.routes || []).map((r) => `${r.method || 'ANY'} ${r.path}`),
    changes: (n.changes || []).filter((k, i, a) => a.indexOf(k) === i).map((key) => ({ key, ...((opts && opts.change && opts.change(key)) || {}) })),
  };
}

export const DOCUMENTABLE_KINDS = new Set(['class', 'struct', 'interface', 'enum', 'trait', 'protocol', 'record', 'object', 'function', 'method', 'constructor', 'type', 'module']);

/** Documentation coverage by level: repositories, folders, files, symbols (tests excluded). */
export function docsCoverage(nodes: IndexNode[]): { level: string; have: number; total: number }[] {
  const lv: Record<string, { have: number; total: number }> = { repositories: { have: 0, total: 0 }, folders: { have: 0, total: 0 }, files: { have: 0, total: 0 }, symbols: { have: 0, total: 0 } };
  for (const n of nodes) {
    if (n.test || n.proposed) continue;
    const key = n.kind === 'repository' ? 'repositories' : n.kind === 'dir' || n.kind === 'package' ? 'folders' : n.kind === 'file' ? 'files' : DOCUMENTABLE_KINDS.has(n.kind) ? 'symbols' : '';
    if (!key) continue;
    lv[key].total++;
    if (n.doc) lv[key].have++;
  }
  return Object.entries(lv).filter(([, v]) => v.total).map(([level, v]) => ({ level, ...v }));
}

// ------------------------------------------------------------ edge descriptions

/** How each relation reads in a sentence ("A <verb> B"). */
const VERB: Record<string, string> = {
  calls: 'calls', instantiates: 'creates a', renders: 'renders', injects: 'gets injected', throws: 'throws',
  extends: 'extends', implements: 'implements', overrides: 'overrides', uses_type: 'uses the type',
  reads: 'reads', writes: 'assigns', uses: 'uses', decorated_by: 'is decorated by',
  imports: 'imports', exports: 're-exports', depends_on: 'depends on', member: 'contains',
  tested_by: 'is tested by', http_calls: 'sends an HTTP request handled by', messages: 'publishes a message consumed by',
};

/** First sentence of a doc summary, trimmed, without the final period. */
function gist(n: IndexNode | undefined): string | null {
  const s = n?.doc?.summary || n?.doc?.text;
  if (!s) return null;
  const first = String(s).replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, '');
  return first ? first.slice(0, 160) : null;
}

const VERBS = new Set(('add apply assign build calculate call check clamp clean clear close collect combine compare compute convert copy count create decode delete describe detect draw emit encode ensure escape expand extract fetch filter find fix flatten format generate get group handle hash index init initialise initialize insert join keep list load lookup make map mark match merge move normalize normalise notify open order parse pick place post prepare print process publish push put read record reduce refresh register reject release remove render reorder replace report reserve reset resolve restore return round run save scan search select send serialize set show sort split start stop store strip subscribe sum test toggle track transform trim update upload validate verify walk watch wrap write').split(' '));

/** Does a doc summary start with a verb ("Apply …", "Formats …"), so it reads as a purpose? */
export function isVerbPhrase(summary: string): boolean {
  const [first, second] = summary.split(/\s+/);
  if (/^(of|for|from|that|which|to)$/i.test(second || '')) return false; // "Sum of …", "List of …" are noun phrases
  const w = (first || '').toLowerCase().replace(/[^a-z]/g, '');
  if (VERBS.has(w)) return true;
  const base = w.endsWith('ies') ? w.slice(0, -3) + 'y' : /(ches|shes|sses|xes|zes)$/.test(w) ? w.slice(0, -2) : w.endsWith('s') ? w.slice(0, -1) : '';
  return !!base && VERBS.has(base);
}

/** "Formats money" → "format money"; "Apply a discount" → "apply a discount" (for "… to <purpose>"). */
export function asPurpose(summary: string): string {
  const words = summary.split(' ');
  let w = words[0];
  if (/^[A-Z][a-z]+$/.test(w)) w = w.toLowerCase();
  if (/^[a-z]+(?<!s)s$/.test(w) && !/(ss|us|is)$/.test(w)) w = w.endsWith('ies') ? w.slice(0, -3) + 'y' : /(ches|shes|sses|xes|zes)$/.test(w) ? w.slice(0, -2) : w.slice(0, -1);
  return [w, ...words.slice(1)].join(' ');
}

/** The argument list written at the reference, e.g. "(sub, discount)" for `applyDiscount(sub, discount)`. */
export function callArgs(code: string | undefined, name: string): string | null {
  if (!code) return null;
  const i = code.search(new RegExp(`\\b${name.replace(/[$]/g, '\\$')}\\s*\\(`));
  if (i < 0) return null;
  let depth = 0, out = '';
  for (let j = code.indexOf('(', i); j < code.length; j++) {
    const c = code[j];
    if (c === '(') depth++;
    if (c === ')') depth--;
    out += c;
    if (depth === 0) break;
  }
  return depth === 0 && out.length <= 120 ? out : null;
}

/** An edge in words: sentence, purpose, the caller's context, code evidence and certainty. */
export interface EdgeDescription { sentence: string; purpose?: string; context?: string; evidence?: string; certainty: string }

/**
 * Describe one relation in plain words — no AI: the relation's verb, the docs of
 * both ends, and (when given) the code written at the reference line.
 */
export function describeEdge(model: Model, e: IndexEdge, code?: string): EdgeDescription {
  const a = model.get(e.from), b = model.get(e.to);
  const an = a ? a.name : e.from, bn = b ? b.name : e.to;
  const verb = VERB[e.relation] || e.relation.replace(/_/g, ' ');
  const times = e.count > 1 ? ` (${e.count} times)` : '';
  const args = e.relation === 'calls' || e.relation === 'instantiates' ? callArgs(code, bn) : null;
  const sentence = `${an} ${verb} ${bn}${args ? ` with ${args}` : ''}${times}`;
  const bg = gist(b), ag = gist(a);
  const purpose = bg && ['calls', 'instantiates', 'renders', 'injects', 'http_calls'].includes(e.relation) && isVerbPhrase(bg) ? `to ${asPurpose(bg)}`
    : bg ? `${bn}: ${bg}` : undefined;
  const context = ag ? `within ${an}: ${ag}` : undefined;
  const certainty = e.confidence === 'typed' ? 'resolved through types or imports'
    : e.confidence === 'unique' ? 'the only symbol with that name'
      : `name matches ${e.candidates || 'several'} symbols — may be another one`;
  const where = b && a && a.path ? `${a.path}${e.line ? ':' + e.line : ''}` : undefined;
  const evidence = code ? `${where ? where + '  ' : ''}${code.trim().slice(0, 160)}` : where;
  return { sentence, purpose, context, evidence, certainty };
}

/** One-paragraph description of an edge (sentence and purpose; the caller's context when asked). */
export function describeEdgeText(model: Model, e: IndexEdge, code?: string, withContext = false): string {
  const d = describeEdge(model, e, code);
  return `${d.sentence}${d.purpose && d.purpose.startsWith('to ') ? ' ' + d.purpose : ''}.${d.purpose && !d.purpose.startsWith('to ') ? ` ${d.purpose}.` : ''}${withContext && d.context ? ` (${d.context}.)` : ''}`;
}
