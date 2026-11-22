/*
 * Read-only queries over a repository's or workspace's code graph, shared by
 * the `codeatlas` CLI and the MCP server: search, read (describe a symbol),
 * relations and impact.
 */
import * as store from '../main/store.js';
import * as ow from '../main/openwiki.js';
import * as workspaces from '../main/workspaces.js';
import { createModel, type Model } from '../shared/model.js';
import { compute as computeImpact } from '../shared/impact.js';
import { describeEdgeText } from '../shared/aggregate.js';
import type { CodeAtlasIndex, IndexNode } from '../shared/types.js';

/** A loaded index with its model, scope and repositories. */
export interface Loaded { index: CodeAtlasIndex; model: Model; scope: string; repos: string[] }

/** Error for an unknown or ambiguous scope. */
export class ScopeError extends Error {
  constructor(message: string, readonly code: string, readonly details?: unknown) { super(message); }
}

/**
 * Load the graph that a search from `cwd` should cover, with OpenWiki's
 * workspace rules (`openwiki link`): the repo itself, its only workspace,
 * or the active one among several.
 */
export async function loadScope(cwd: string, workspace?: string, opts?: { build?: boolean }): Promise<Loaded> {
  const repo = workspaces.findRepoRoot(cwd);
  const scope = ow.scopeFor(ow.readRegistry(), cwd, repo, workspace);
  if (scope.type === 'error') {
    throw new ScopeError(`This repository belongs to several OpenWiki workspaces (${scope.workspaces.join(', ')}). Choose one with \`openwiki workspace use <name>\` or --workspace.`, scope.error, scope.workspaces);
  }
  if (scope.type === 'workspace') {
    const ws = scope.workspace;
    let index = workspaces.loadWorkspaceIndex(ws.id);
    if (!index && opts && opts.build) index = (await workspaces.buildWorkspace(ws.id)).index;
    if (!index) throw new ScopeError(`Workspace "${ws.name}" has no code graph yet. Run \`codeatlas workspace build "${ws.name}"\`.`, 'workspace_not_built');
    return { index, model: createModel(index), scope: `workspace:${ws.name}`, repos: ws.wikis.map((w) => w.root) };
  }
  let index = store.loadIndex(scope.repo);
  if (!index && opts && opts.build) index = (await store.sync(scope.repo)).index;
  if (!index) throw new ScopeError(`No Code Atlas index for ${scope.repo}. Run \`codeatlas sync\` there first.`, 'not_indexed');
  return { index, model: createModel(index), scope: `repo:${scope.repo}`, repos: [scope.repo] };
}

/** Readable location of a node (path and lines). */
const loc = (n: IndexNode) => (n.path ? `${n.path}${n.line && n.kind !== 'file' ? `:${n.line}${n.endLine && n.endLine !== n.line ? '-' + n.endLine : ''}` : ''}` : '');

/** One search result. */
export interface SearchHit { id: string; kind: string; name: string; location: string; summary?: string; signature?: string; routes?: string[]; test?: boolean }

/** Search nodes by words (names, signatures, docs, paths) with optional kind filter. */
export function search(model: Model, query: string, opts?: { limit?: number; kind?: string; includeTests?: boolean }): SearchHit[] {
  const o = opts || {};
  const hits = model.search(query, (o.limit || 20) * 3)
    .filter((n) => (!o.kind || n.kind === o.kind) && (o.includeTests || !n.test))
    .slice(0, o.limit || 20);
  return hits.map((n) => ({
    id: n.id, kind: n.kind, name: n.name, location: loc(n),
    summary: n.doc ? n.doc.summary : undefined,
    signature: n.signature,
    routes: n.routes ? n.routes.map((r) => `${r.method || 'ANY'} ${r.path}`) : undefined,
    test: n.test || undefined,
  }));
}

/** Resolve a user-supplied symbol reference: exact id, id suffix, or a unique name. */
export function resolveId(model: Model, ref: string): { id?: string; candidates?: string[] } {
  if (model.get(ref)) return { id: ref };
  const all = [...model.nodes.keys()];
  const suffix = all.filter((id) => id.endsWith('::' + ref) || id.endsWith('.' + ref) || id.endsWith('/' + ref));
  if (suffix.length === 1) return { id: suffix[0] };
  const byName = [...model.nodes.values()].filter((n) => n.name === ref).map((n) => n.id);
  if (byName.length === 1) return { id: byName[0] };
  const cands = suffix.length ? suffix : byName;
  return { candidates: cands.length ? cands.slice(0, 20) : model.search(ref, 10).map((n) => n.id) };
}

/** The relations of one kind and direction for a node. */
export interface RelationList { relation: string; direction: 'out' | 'in'; items: { id: string; count: number; confidence: string; detail?: string }[] }

/** List a node's relations in and out, grouped by kind. */
export function relations(model: Model, id: string): RelationList[] {
  const out: RelationList[] = [];
  const add = (dir: 'out' | 'in') => {
    const by = new Map<string, Map<string, { id: string; count: number; confidence: string; detail?: string }>>();
    for (const e of (dir === 'out' ? model.out.get(id) : model.in.get(id)) || []) {
      const other = dir === 'out' ? e.to : e.from;
      if (!by.has(e.relation)) by.set(e.relation, new Map());
      const g = by.get(e.relation)!;
      const cur = g.get(other) || { id: other, count: 0, confidence: e.confidence, detail: e.detail };
      cur.count += e.count || 1;
      g.set(other, cur);
    }
    for (const [relation, g] of by) out.push({ relation, direction: dir, items: [...g.values()].sort((a, b) => b.count - a.count) });
  };
  add('out');
  add('in');
  return out;
}

/** Markdown description of one node (docs, signature, relations, children). */
export function describe(model: Model, id: string): string {
  const n = model.get(id);
  if (!n) return `No node "${id}".`;
  const L: string[] = [`# ${n.kind} ${n.id.includes('::') ? n.id.slice(n.id.indexOf('::') + 2) : n.name}`, ''];
  L.push(`- **id:** \`${n.id}\``);
  if (n.path) L.push(`- **source:** \`repo://${loc(n).replace(/:(\d+)(?:-(\d+))?$/, (_m, a: string, b?: string) => `#L${a}${b ? '-L' + b : ''}`)}\``);
  if (n.language) L.push(`- **language:** ${n.language}`);
  if (n.routes) L.push(`- **routes:** ${n.routes.map((r) => `\`${r.method || 'ANY'} ${r.path}\``).join(', ')}`);
  if (n.test) L.push('- **test code**');
  L.push('');
  if (n.signature) L.push('```', n.signature, '```', '');
  if (n.doc) {
    L.push(n.doc.description || n.doc.summary, '');
    for (const p of n.doc.params) L.push(`- param \`${p.name}\`: ${p.description}`);
    for (const r of n.doc.returns) L.push(`- returns: ${r.description}`);
    for (const t of n.doc.throws) L.push(`- throws \`${t.name}\`: ${t.description}`);
    L.push('');
  } else if (n.kind !== 'dir' && n.kind !== 'repository' && n.kind !== 'package') L.push('_No docstring._', '');
  const kids = model.childrenOf(id);
  if (kids.length) {
    L.push(`## Contains (${kids.length})`, '');
    for (const k of kids.slice(0, 60)) { const c = model.get(k)!; L.push(`- ${c.kind} \`${k}\`${c.doc ? ' — ' + c.doc.summary : ''}`); }
    if (kids.length > 60) L.push(`- … ${kids.length - 60} more`);
    L.push('');
  }
  // What the outgoing links mean, in words (docs of both ends; no AI).
  const outs = model.edges.filter((e) => e.from === id && e.relation !== 'member' && e.confidence !== 'ambiguous').slice(0, 12);
  if (outs.length) { L.push('## In words', ''); for (const e of outs) L.push(`- ${describeEdgeText(model, e)}`); L.push(''); }
  for (const r of relations(model, id)) {
    if (r.relation === 'member') continue;
    L.push(`## ${r.direction === 'out' ? r.relation : `${r.relation} (incoming)`}`, '');
    for (const it of r.items.slice(0, 25)) L.push(`- \`${it.id}\`${it.count > 1 ? ` ×${it.count}` : ''}${it.detail ? ` (${it.detail})` : ''}${it.confidence === 'ambiguous' ? ' _(ambiguous)_' : ''}`);
    if (r.items.length > 25) L.push(`- … ${r.items.length - 25} more`);
    L.push('');
  }
  if (n.ambiguousLinks) {
    L.push('## Ambiguous links (not drawn)', '');
    for (const a of n.ambiguousLinks) L.push(`- ${a.relation} \`${a.detail}\` → ${a.candidates.map((c) => '`' + c + '`').join(', ')}`);
    L.push('');
  }
  return L.join('\n').trimEnd() + '\n';
}

/** Impact analysis summarised for the CLI and agent. */
export interface ImpactSummary {
  seed: string; depth: number; risk: string; score: number;
  impacted: { id: string; depth: number; relation: string | null; via: string | null }[];
  files: string[]; tests: { path: string; tests: string[] }[]; ambiguousHops: number;
}

/** Summarise the impact of changing a node, down to a depth. */
export function impact(model: Model, id: string, depth = 3): ImpactSummary {
  const r = computeImpact(model, [id], { depth });
  return {
    seed: id, depth, risk: r.risk.level, score: r.risk.score,
    impacted: r.impacted.map((x) => ({ id: x.id, depth: x.depth, relation: x.relation, via: x.via })),
    files: r.files.filter((f) => f.depth > 0 && !f.test).map((f) => f.path),
    tests: r.tests.map((t) => ({ path: t.path, tests: t.tests })),
    ambiguousHops: r.ambiguousHops,
  };
}

/** Format an impact summary as markdown. */
export function impactMarkdown(s: ImpactSummary): string {
  const L = [`# Impact of \`${s.seed}\` (≤ ${s.depth} hops) — ${s.risk} risk (${s.score})`, ''];
  for (let d = 1; d <= s.depth; d++) {
    const at = s.impacted.filter((x) => x.depth === d);
    if (!at.length) continue;
    L.push(`## Depth ${d} (${at.length})`, '');
    for (const x of at.slice(0, 50)) L.push(`- \`${x.id}\` — ${x.relation} \`${x.via}\``);
    L.push('');
  }
  L.push(`## Files (${s.files.length})`, '', ...s.files.map((f) => `- ${f}`), '');
  L.push(`## Tests to run (${s.tests.length})`, '', ...(s.tests.length ? s.tests.map((t) => `- ${t.path}${t.tests.length ? ': ' + t.tests.join(', ') : ''}`) : ['_No tests reference the impacted code._']), '');
  if (s.ambiguousHops) L.push(`_${s.ambiguousHops} hops went through ambiguous links._`, '');
  return L.join('\n');
}
