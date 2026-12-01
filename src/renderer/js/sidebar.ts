/* Code Atlas renderer — right sidebar: inspector, impact analysis, tests, proposed changes. */
import * as falsepos from './falsepos.js';
import * as graph from './graphview.js';
import { $, h, diffHtml, plural, toast, type Child } from './util.js';
import { kindColor, relColor } from './palette.js';
import { state, actions, type LoadedProposal } from './context.js';
import { openFile } from './dock.js';
import { icon, iconButton, type IconName } from './icons.js';
import { info, TIPS } from './glossary.js';
import { enhanceAll } from './select.js';
import { designInfo } from './design.js';
import * as verifyview from './verifyview.js';
import { section as wikiSection } from './wiki.js';
import { CONF_RANK, type Model } from '../../shared/model.js';
import { REL_PRIORITY, describeEdge, filterFindings, findingsUnder, findingCategory, type LevelLink } from '../../shared/aggregate.js';
import { unifiedDiff } from '../../shared/diff.js';
import { compute as computeImpact, type ImpactResult } from '../../shared/impact.js';
import { describe as describeChange, orderedChanges } from '../../shared/proposal.js';
import { changeLabel, changeShape, changeTarget, fileOf, proposalTree, shortName } from '../../shared/changeview.js';
import type { CodeSnippet, Confidence, DocInfo, Finding, IndexNode, ProposalChange } from '../../shared/types.js';
import type { TestEvent } from '../../shared/ipc.js';

const CONTAINERISH = new Set(['repository', 'package', 'dir', 'module', 'namespace', 'file']);

/** A tag with the colour dot of a kind. */
const kindTag = (kind: string) => h('span.kind-tag', h('span.dot', { style: { background: kindColor(kind) } }), String(kind).replace('_', ' '));
/** A badge with a confidence tier. */
const confBadge = (c?: string) => h('span.badge.' + (c || 'typed'), c || 'typed');
/** A titled section. */
const section = (title: Child, ...kids: Child[]) => h('div.sec', h('h4', title), ...kids);
/** A tag with a change status. */
const statusTag = (s: string) => h('span.status-tag.status-' + s, s);

/** A readable label for a node id. */
export function nodeLabel(model: Model | null, id: string): string {
  const n = model && model.get(id);
  if (!n) return id;
  if (['file', 'dir', 'repository', 'package'].includes(n.kind)) return n.id;
  const i = id.indexOf('::');
  return i >= 0 ? id.slice(i + 2) : n.name;
}

// ------------------------------------------------------------ relations

interface RelItem { id: string; count: number; confidence: Confidence; status: string | null; detail: string | null; via: string[] }
/** Relations grouped by relation and target. */
type RelMap = Map<string, Map<string, RelItem>>;

/** Edges crossing the boundary of `id`'s subtree (or the node's own edges for leaves). */
function relationsOf(model: Model, id: string): { out: RelMap; inc: RelMap } {
  const n = model.get(id)!;
  const inside = new Set([id]);
  if (CONTAINERISH.has(n.kind) || model.hasChildren(id)) for (const d of model.descendants(id)) inside.add(d);
  const out: RelMap = new Map(), inc: RelMap = new Map();
  const push = (map: RelMap, rel: string, other: string, e: { count: number; confidence: Confidence; status?: string; detail?: string; from: string; to: string }) => {
    if (!map.has(rel)) map.set(rel, new Map());
    const g = map.get(rel)!;
    const cur = g.get(other) || { id: other, count: 0, confidence: 'ambiguous' as Confidence, status: null, detail: null, via: [] };
    cur.count += e.count || 1;
    if (CONF_RANK[e.confidence] > CONF_RANK[cur.confidence]) cur.confidence = e.confidence;
    if (e.status) cur.status = e.status;
    if (e.detail && !cur.detail) cur.detail = e.detail;
    if (e.from !== id && inside.has(e.from)) cur.via.push(e.from);
    if (e.to !== id && inside.has(e.to)) cur.via.push(e.to);
    g.set(other, cur);
  };
  for (const sid of inside) {
    for (const e of model.out.get(sid) || []) if (!inside.has(e.to)) push(out, e.relation, e.to, e);
    for (const e of model.in.get(sid) || []) if (!inside.has(e.from)) push(inc, e.relation, e.from, e);
  }
  if (!CONTAINERISH.has(n.kind)) {
    const kids = model.childrenOf(id);
    if (kids.length) {
      const g = new Map<string, RelItem>();
      for (const k of kids) g.set(k, { id: k, count: 1, confidence: 'typed', status: model.get(k)!.status || null, detail: null, via: [] });
      out.set('member', g);
    }
  }
  return { out, inc };
}

const OUT_LABEL: Record<string, string> = {
  calls: 'Calls', renders: 'Renders', instantiates: 'Instantiates', injects: 'Injects', extends: 'Extends', implements: 'Implements',
  overrides: 'Overrides', uses_type: 'Uses types', reads: 'Reads', writes: 'Writes', throws: 'Throws', decorated_by: 'Decorated by',
  uses: 'Uses', imports: 'Imports', exports: 'Re-exports', depends_on: 'Depends on', http_calls: 'HTTP calls', messages: 'Publishes to',
  tested_by: 'Tested by', member: 'Members',
};
const IN_LABEL: Record<string, string> = {
  calls: 'Called by', renders: 'Rendered by', instantiates: 'Instantiated by', injects: 'Injected into', extends: 'Extended by',
  implements: 'Implemented by', overrides: 'Overridden by', uses_type: 'Type used by', reads: 'Read by', writes: 'Written by',
  throws: 'Thrown by', decorated_by: 'Decorates', uses: 'Used by', imports: 'Imported by', exports: 'Re-exported by',
  depends_on: 'Depended on by', http_calls: 'HTTP callers', messages: 'Consumes from', tested_by: 'Tests', member: 'Member of',
};

/** Render grouped relations as lists. */
function relGroups(model: Model, map: RelMap, labels: Record<string, string>, title: string): HTMLElement | null {
  if (!map.size) return null;
  const wrap = h('div.sec', h('h4', title));
  const rels = [...map.keys()].sort((a, b) => REL_PRIORITY.indexOf(a) - REL_PRIORITY.indexOf(b));
  for (const rel of rels) {
    const items = [...map.get(rel)!.values()].sort((a, b) => b.count - a.count);
    const g = h('div.rel-group', h('div.rel-head', h('span.swatch', { style: { background: relColor(rel) } }), labels[rel] || rel, h('span.badge.n', String(items.length))));
    const ul = h('ul.rel-list');
    const LIMIT = 12;
    const draw = (all: boolean) => {
      ul.textContent = '';
      for (const it of all ? items : items.slice(0, LIMIT)) {
        const other = model.get(it.id);
        const title = it.id + (it.detail ? `\n${it.detail}` : '') + (it.via.length ? `\nvia ${[...new Set(it.via)].slice(0, 5).join(', ')}` : '');
        ul.appendChild(h('li', { title, onclick: () => actions.reveal(it.id) },
          other ? h('span.heat', { style: { background: kindColor(other.kind), borderRadius: '2px' } }) : null,
          h('span.nm', nodeLabel(model, it.id)),
          h('span.where', it.detail || (other && other.kind !== 'file' && other.path ? other.path : '')),
          it.count > 1 ? h('span.badge.n', '×' + it.count) : null,
          it.status ? statusTag(it.status) : confBadge(it.confidence)));
      }
      if (!all && items.length > LIMIT) ul.appendChild(h('li', { onclick: () => draw(true) }, h('span.nm', `… ${items.length - LIMIT} more`)));
    };
    draw(false);
    g.appendChild(ul);
    wrap.appendChild(g);
  }
  return wrap;
}

// ------------------------------------------------------------ docs & changes

function docBlock(doc: DocInfo | undefined): HTMLElement | null {
  if (!doc) return null;
  const wrap = h('div.sec', h('h4', 'Documentation', doc.source ? h('span.muted', { title: 'where the docstring was found' }, '· ' + doc.source.replace(':', ' ')) : null));
  if (doc.summary) wrap.appendChild(h('div.doc-summary', doc.summary));
  const rest = (doc.description || '').slice((doc.summary || '').length).trim();
  if (rest) wrap.appendChild(h('div.doc-desc', rest));
  const rows: [string, string][] = [];
  for (const p of doc.params || []) rows.push(['param ' + p.name, p.description]);
  for (const r of doc.returns || []) rows.push(['returns' + (r.name ? ' ' + r.name : ''), r.description]);
  for (const t of doc.throws || []) rows.push(['throws ' + t.name, t.description]);
  for (const t of doc.tags || []) rows.push(['@' + (t.tag || ''), t.description]);
  if (rows.length) wrap.appendChild(h('table.tags', rows.map(([a, b]) => h('tr', h('td', a), h('td', b || '')))));
  return wrap;
}

/** Render before/after code or a diff. */
function codeBlock(code: CodeSnippet | undefined): HTMLElement | null {
  if (!code) return null;
  const box = h('div.code-pair');
  if (code.diff) { box.appendChild(h('div.lbl', 'diff')); box.appendChild(h('pre.diff', { html: diffHtml(code.diff) })); }
  if (code.before && !code.diff) { box.appendChild(h('div.lbl', 'before')); box.appendChild(h('pre', code.before)); }
  if (code.after && !code.diff) { box.appendChild(h('div.lbl', 'after')); box.appendChild(h('pre', code.after)); }
  return box.children.length ? box : null;
}

/** Find a change of the loaded proposals by key. */
function findChange(key: string): { p: LoadedProposal; c: ProposalChange } | null {
  const i = key.indexOf('/');
  const p = state.proposals.find((x) => x.id === key.slice(0, i));
  const c = p && p.changes.find((x) => x.id === key.slice(i + 1));
  return p && c ? { p, c } : null;
}

/** Render the detail of one proposed change. */
function changeDetail(key: string): HTMLElement | null {
  const found = findChange(key);
  if (!found) return null;
  const { p, c } = found;
  const step = (p.plan.steps || []).find((s) => s.id === c.step || (s.changes || []).includes(c.id));
  const rv = state.review[key];
  return h('div.change.op-' + c.op + (rv ? '.' + rv : ''), { style: { cursor: 'default' } },
    h('div', h('span.op', c.op), ' ', h('span.muted.small', `${p.title} · ${c.id}`), rv ? statusTag(rv === 'accepted' ? 'added' : 'removed') : null),
    step ? h('div.step-label', 'Step: ' + (step.title || step.id)) : null,
    c.rationale ? h('div.why', c.rationale) : null,
    c.patch ? h('pre.sig', JSON.stringify(c.patch, null, 2)) : null,
    codeBlock(c.code));
}

// ------------------------------------------------------------ inspector

export function clear(): void {
  $('#inspector').innerHTML = '<p class="muted">Click a node to inspect it.</p>';
}

/** Show a node in the Inspector: a header card (tags, name, id, location, Impact and icon tools), then its sections. Shows code-metric tiles for functions and files. Includes the Tests section. */
export function showNode(id: string): void {
  const model = state.model;
  const n = model && model.get(id);
  const box = $('#inspector');
  box.textContent = '';
  if (!model || !n) { clear(); return; }

  const unitLike = ['dir', 'repository', 'package'].includes(n.kind);
  const canSource = !!(n.path && n.status !== 'added' && state.root);
  const loc = n.path && !unitLike ? `${n.path}${n.line ? ':' + n.line + (n.endLine && n.endLine !== n.line ? '–' + n.endLine : '') : ''}` : '';
  // Header card: what it is, where it is, and what you can do with it.
  box.appendChild(h('div.insp-head',
    h('div.insp-tags', kindTag(n.kind), n.status ? statusTag(n.status) : null,
      n.test ? h('span.insp-tag', 'test') : null, n.moved ? h('span.insp-tag', 'moved') : null),
    h('h2', n.name || n.id),
    h('div.id', { title: n.id }, n.id),
    loc ? h('button.link.insp-loc', { title: 'Open in the file viewer', onclick: () => { void openFile(n.path!, n.kind === 'file' ? undefined : n.line, n.kind === 'file' ? undefined : n.endLine); } }, icon('file'), loc) : null,
    h('div.insp-tools',
      h('button.primary.tiny', { title: 'What depends on this, by depth, and which tests to run', onclick: () => { void runImpact([id], n.name); } }, icon('target'), 'Impact analysis'),
      model.hasChildren(id) ? iconButton('folder', 'Open it in the graph (drill in)', () => actions.openContainer(id)) : null,
      canSource ? iconButton('list', 'Show the source here', () => { void showSource(n); }) : null,
      canSource ? iconButton('file', 'Open the whole file in the file viewer', () => { void openFile(n.path!, n.kind === 'file' ? undefined : n.line, n.kind === 'file' ? undefined : n.endLine); }) : null,
      canSource ? iconButton('external', 'Open in your editor', () => { window.atlas.openInEditor(state.root!, n.path!, n.line || 1).catch((e: Error) => toast(e.message, 'error')); }) : null)));

  const kv: [string, string][] = [];
  if (n.language) kv.push(['language', n.language]);
  if (n.packageName) kv.push(['package', n.packageName]);
  if (n.manifest) kv.push(['manifest', n.manifest]);
  if (n.rev) kv.push(['revision', `${n.rev}${n.dirty ? '+dirty' : ''}${n.branch ? ` (${n.branch})` : ''}`]);
  if (n.qualifiedName) kv.push(['qualified', n.qualifiedName]);
  if (n.externalBases) kv.push(['bases', n.externalBases.map((b) => `${b.relation} ${b.name}`).join(', ')]);
  if (n.routes) kv.push(['routes', n.routes.map((r) => `${r.method || 'ANY'} ${r.path}`).join(', ')]);
  const kids = model.childrenOf(id);
  if (kids.length) {
    const counts: Record<string, number> = {};
    for (const k of kids) { const kk = model.get(k)!.kind; counts[kk] = (counts[kk] || 0) + 1; }
    kv.push(['contains', Object.entries(counts).map(([k, c]) => `${c} ${k}`).join(', ')]);
  }
  if (kv.length) box.appendChild(h('dl.kv', kv.flatMap(([k, v]) => [h('dt', k), h('dd', v)])));

  if (n.signature) box.appendChild(section('Signature', h('pre.sig', n.signature)));
  if (n.before && n.before.signature && n.before.signature !== n.signature) box.appendChild(section('Signature before', h('pre.sig', n.before.signature)));
  const docEl = docBlock(n.doc);
  if (docEl) box.appendChild(docEl);
  else box.appendChild(section('Documentation', h('div.muted.small', unitLike ? 'No documentation found (add a README.md).' : 'No docstring found.'),
    findingActions.addDocs ? h('div.actions', h('button.tiny', { title: 'Ask the assistant to write the documentation for this symbol', onclick: () => findingActions.addDocs!(id, false) }, icon('edit'), 'Add documentation')) : null));
  const stale = state.docsStale.find((s) => n.path === s.file && (n.name === s.symbol || s.symbol.endsWith('.' + n.name)));
  if (stale && findingActions.addDocs) {
    box.appendChild(section('Documentation out of date', h('div.warn', stale.reason),
      h('div.actions', h('button.primary', { onclick: () => findingActions.addDocs!(id, true) }, 'Update documentation'))));
  }

  if (n.ambiguousLinks && n.ambiguousLinks.length) {
    box.appendChild(section('Ambiguous links (not drawn)', ...n.ambiguousLinks.slice(0, 8).map((a) =>
      h('div.warn', `${a.relation.replace('_', ' ')} ${a.detail}: `, ...a.candidates.map((c, i) => [i ? ', ' : '', h('button.link', { onclick: () => actions.reveal(c) }, nodeLabel(model, c))])))));
  }

  if (n.changes && n.changes.length) {
    const sec = h('div.sec', h('h4', 'Proposed changes'));
    for (const key of [...new Set(n.changes)]) { const d = changeDetail(key); if (d) sec.appendChild(d); }
    box.appendChild(sec);
  }

  const mInfo = metricsInfo(n);
  if (mInfo) box.appendChild(mInfo);
  const dInfo = designInfo(id);
  if (dInfo) box.appendChild(dInfo);

  box.appendChild(h('div#findingsBox'));
  refreshFindings(id);
  box.appendChild(h('div#testsBox'));
  if (testsHook.section) void testsHook.section(id);
  box.appendChild(h('div#wikiBox'));
  void wikiSection(id);
  box.appendChild(h('div#sourceBox'));
  box.appendChild(h('div#impactBox'));

  const { out, inc } = relationsOf(model, id);
  const container = CONTAINERISH.has(n.kind);
  const o = relGroups(model, out, OUT_LABEL, container ? 'Outgoing (from inside)' : 'Outgoing');
  const i = relGroups(model, inc, IN_LABEL, container ? 'Incoming (from outside)' : 'Incoming');
  if (o) box.appendChild(o);
  if (i) box.appendChild(i);
  if (!o && !i) box.appendChild(section('Relations', h('div.muted.small', 'No resolved relations.')));
}

/** Hook for the Tests section (set by the Tests view, to avoid an import cycle). */
export const testsHook: { section?: (id: string) => Promise<void> } = {};

/** Hook for the AI side panel ("Document this" / "Document missing"); set by the AI module. */
export const findingActions: { document?: (nodeId: string, findings: Finding[]) => void; addDocs?: (nodeId: string, update: boolean) => void; fix?: (findings: Finding[], label: string) => void } = {};

const MAX_FINDINGS = 60;

/** Findings in the selected node's subtree (filtered like the graph badges): a severity summary, one action row, then one row per problem (rule and message) with its places. The header has an ⓘ on severities. */
export function refreshFindings(id: string): void {
  const box = document.getElementById('findingsBox');
  const model = state.model;
  if (!box || !model || !state.base) return;
  box.textContent = '';
  const list = findingsUnder(model, id, filterFindings(state.base.findings, state.filters));
  if (!list.length) return;
  list.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const docs = list.filter((f) => findingCategory(f) === 'docs');
  const fixable = list.filter((f) => findingCategory(f) !== 'docs');
  const bySev = SEVS.map((sv) => [sv, list.filter((f) => f.severity === sv).length] as const).filter(([, n]) => n);
  const sec = h('div.sec.findings', h('h4', 'Findings', h('span.count', String(list.length)), info('severity')));
  sec.appendChild(h('div.f-summary', ...bySev.map(([sv, n]) => h('span.f-sev.sev-' + sv, icon(('sev-' + sv) as IconName), `${n} ${sv}${n > 1 && sv !== 'info' ? 's' : ''}`)),
    docs.length ? h('span.f-sev.sev-docs', icon('edit'), `${docs.length} docs`) : null));
  // one row of actions for the whole list
  const acts = h('div.f-actions');
  if (docs.length && findingActions.document) {
    const self = docs.filter((f) => f.node === id);
    if (self.length) acts.appendChild(h('button.tiny', { title: 'Ask the AI to write the missing documentation for this symbol', onclick: () => findingActions.document!(id, self) }, icon('edit'), 'Document this'));
    if (docs.length > self.length) acts.appendChild(h('button.tiny', { title: 'Ask the AI to document everything missing below this node', onclick: () => findingActions.document!(id, docs) }, icon('edit'), `Document missing (${docs.length})`));
  }
  if (fixable.length && findingActions.fix) {
    const self = fixable.filter((f) => f.node === id);
    if (self.length) acts.appendChild(h('button.tiny', { title: 'Ask the assistant to fix the findings of this symbol in a new chat', onclick: () => findingActions.fix!(self, nodeLabel(model, id)) }, icon('sparkle'), `Fix with AI (${self.length})`));
    if (fixable.length > self.length) acts.appendChild(h('button.tiny', { title: 'Ask the assistant to fix every finding below this node in a new chat', onclick: () => findingActions.fix!(fixable, nodeLabel(model, id)) }, icon('sparkle'), `Fix all with AI (${fixable.length})`));
  }
  if (acts.childElementCount) sec.appendChild(acts);
  // group by rule: worst first, then the most frequent
  const groups = new Map<string, Finding[]>();
  for (const f of list) { const k = f.rule + '\u0000' + f.severity; const g = groups.get(k); if (g) g.push(f); else groups.set(k, [f]); }
  const sorted = [...groups.values()].sort((a, b) => SEVS.indexOf(a[0].severity) - SEVS.indexOf(b[0].severity) || b.length - a.length);
  const ul = h('ul.fgroups');
  for (const g of sorted.slice(0, MAX_FINDINGS)) ul.appendChild(findingGroup(g, g.length === 1 || sorted.length === 1));
  sec.appendChild(ul);
  if (sorted.length > MAX_FINDINGS) sec.appendChild(h('div.muted.small', `… ${sorted.length - MAX_FINDINGS} more kinds of problem — drill in to narrow down.`));
  box.appendChild(sec);
}

const SEVS = ['error', 'warning', 'info', 'hint'] as const;
const MAX_PLACES = 25;

/** One rule's findings: severity icon, the problem and how many places, the rule and its advice once; its places listed under it (open when there is one, or on click). When the messages differ (numbers), the problem is their shared start and each place shows its own detail. */
function findingGroup(g: Finding[], open: boolean): HTMLElement {
  const f0 = g[0];
  const same = g.every((f) => f.message === f0.message);
  const colon = f0.message.indexOf(': ');
  const shared = colon > 0 && g.every((f) => f.message.startsWith(f0.message.slice(0, colon + 2)));
  const title = same ? f0.message : shared ? f0.message.slice(0, colon) : f0.message;
  /** What a place adds to the shared message (empty when all messages are the same). */
  const detail = (f: Finding) => (same ? '' : shared ? f.message.slice(colon + 2) : f.message);
  const notes = new Set(g.map((f) => f.note || ''));
  const places = h('ul.f-places');
  places.hidden = !open;
  const li = h('li.fgroup.sev-' + f0.severity + (open ? '.open' : ''),
    h('button.f-row', { type: 'button', 'aria-expanded': String(open), title: open ? '' : 'Show where', onclick: () => { places.hidden = !places.hidden; li.classList.toggle('open', !places.hidden); } },
      h('span.f-ico', icon(('sev-' + (f0.severity in SEV_ICON ? f0.severity : 'info')) as IconName)),
      h('span.f-msg', title),
      g.length > 1 ? h('span.f-n', String(g.length)) : null,
      g.length > 1 ? icon('chevron-right', 'f-caret') : null),
    h('div.f-rule', f0.rule, notes.size === 1 && f0.note ? h('div.f-note', f0.note) : null),
    places);
  for (const f of g.slice(0, MAX_PLACES)) places.appendChild(findingItem(f, detail(f), notes.size > 1));
  if (g.length > MAX_PLACES) places.appendChild(h('li.muted.small', `… ${g.length - MAX_PLACES} more`));
  return li;
}
const SEV_ICON: Record<string, true> = { error: true, warning: true, info: true, hint: true };

/** One place of a finding: location, symbol and its own detail, the note when the group's notes differ, and actions (fix with AI, add docs, fix preview) on the right. Has False positive. */
function findingItem(f: Finding, detail = '', withNote = true): HTMLElement {
  const model = state.model!;
  const where = `${f.file.split('/').pop()}:${f.line}`;
  const tools = h('span.f-tools');
  const li = h('li.finding.sev-' + f.severity,
    h('div.f-place',
      h('button.link.f-loc', { title: `Open ${f.file}:${f.line} in the file viewer`, onclick: () => { void openFile(f.file, f.line, f.endLine); } }, where),
      f.node && f.node !== state.selected && model.get(f.node) ? h('button.link.f-sym', { title: 'Show it in the graph', onclick: () => actions.reveal(f.node!) }, nodeLabel(model, f.node)) : null,
      tools),
    detail ? h('div.f-detail', detail) : null,
    withNote && f.note ? h('div.f-note', f.note) : null);
  if (findingCategory(f) === 'docs' && f.node && findingActions.addDocs) {
    tools.appendChild(h('button.link.f-act', { title: 'Ask the assistant to write this documentation', onclick: () => findingActions.addDocs!(f.node!, false) }, icon('edit'), 'Add docs'));
  } else if (findingActions.fix) {
    tools.appendChild(h('button.link.f-act.fix-ai', { title: 'Ask the assistant to fix this finding', onclick: () => findingActions.fix!([f], `${f.file}:${f.line}`) }, icon('sparkle'), 'Fix'));
  }
  if (f.fp && findingCategory(f) !== 'docs') tools.appendChild(h('button.link.f-act.f-fp', { title: 'False positive: the code is right and the rule is wrong here. Hides it and keeps it to improve the rule.', onclick: () => { void falsepos.mark(f); } }, icon('x'), 'False positive'));
  if (f.fix != null && f.text != null) {
    const pre = h('pre.diff');
    pre.innerHTML = diffHtml(unifiedDiff(f.text, f.fix, f.file, 2).split('\n').filter((l) => !/^(---|\+\+\+)/.test(l)).join('\n'));
    pre.hidden = true;
    tools.prepend(h('button.link.f-act', { title: 'Show the rule\'s suggested fix', onclick: () => { pre.hidden = !pre.hidden; } }, 'Fix preview'));
    li.appendChild(pre);
  }
  return li;
}

/** Show a node's source in the Inspector. */
async function showSource(n: IndexNode): Promise<void> {
  const el = $('#sourceBox');
  el.textContent = 'Loading…';
  try {
    const isFile = n.kind === 'file';
    const from = isFile ? 1 : Math.max(1, (n.line || 1) - 3);
    const to = isFile ? 400 : (n.endLine || n.line || 1) + 1;
    const res = await window.atlas.readSource(state.root!, n.path!, { from, to });
    if (res.text == null) { el.textContent = 'File too large to preview.'; return; }
    const pre = h('pre.source');
    res.text.split('\n').forEach((l, k) => { pre.appendChild(h('span.ln', String((res.from || 1) + k))); pre.appendChild(document.createTextNode(l + '\n')); });
    el.textContent = '';
    el.appendChild(section(`Source · ${n.path}:${res.from}-${res.to}${res.total && res.to && res.to < res.total ? ' of ' + res.total : ''}`, pre));
  } catch (e) {
    el.textContent = '';
    el.appendChild(h('div.err', (e as Error).message));
  }
}

/** Show a link (rolled-up edge) in the Inspector. Underlying links are matched to the innermost drawn boxes. */
export function showLink(link: LevelLink): void {
  const model = state.model;
  if (!model) return;
  const box = $('#inspector');
  box.textContent = '';
  box.appendChild(h('div', h('span.kind-tag', h('span.dot', { style: { background: relColor(link.relation) } }), 'link · ' + link.relation.replace('_', ' '))));
  box.appendChild(h('h2', `${model.get(link.from)!.name} → ${model.get(link.to)!.name}`));
  box.appendChild(h('div.id', `${plural(link.edges, 'underlying link')}, ${plural(link.count, 'reference')}`));
  const under = model.edges.filter((e) => e.relation === link.relation &&
    graph.boxOf(model, e.from) === link.from && graph.boxOf(model, e.to) === link.to);
  const ul = h('ul.rel-list.edge-desc');
  const items: { e: typeof under[number]; li: HTMLElement }[] = [];
  const render = (e: typeof under[number], code?: string) => {
    const d = describeEdge(model, e, code);
    return [h('div.ed-sentence', d.sentence, d.purpose && d.purpose.startsWith('to ') ? ` ${d.purpose}` : '', ' ', e.status ? statusTag(e.status) : confBadge(e.confidence)),
      d.purpose && !d.purpose.startsWith('to ') ? h('div.ed-doc', d.purpose) : null,
      d.context ? h('div.ed-doc', d.context) : null,
      d.evidence ? h('div.ed-code.mono', d.evidence) : null,
      h('div.ed-cert', d.certainty)];
  };
  for (const e of under.slice(0, 120)) {
    const li = h('li', { onclick: () => actions.reveal(e.from), title: `${e.from} → ${e.to}` }, ...render(e));
    items.push({ e, li });
    ul.appendChild(li);
  }
  box.appendChild(section('What this link means', ul));
  // Read each file once and add the code written at every reference line.
  void (async () => {
    const byFile = new Map<string, typeof items>();
    for (const it of items) { const p = model.get(it.e.from)?.path; if (p && it.e.line) { if (!byFile.has(p)) byFile.set(p, []); byFile.get(p)!.push(it); } }
    for (const [file, list] of byFile) {
      if (!state.root) return;
      let lines: string[] = [];
      try { const r = await window.atlas.readSource(state.root, file); lines = (r.text || '').split(/\r?\n/); } catch { continue; }
      for (const it of list) { const code = lines[it.e.line! - 1]; if (code) { it.li.textContent = ''; it.li.append(...render(it.e, code).filter(Boolean) as HTMLElement[]); } }
    }
  })();
}

// ------------------------------------------------------------ impact

export async function runImpact(seedIds: string[], label: string, opts?: { target?: HTMLElement; source?: string }): Promise<void> {
  const model = state.model;
  const target: HTMLElement = (opts && opts.target) || $<HTMLElement>('#impactBox');
  if (!model || !target) return;
  const depth = state.impactDepth || 3;
  const result = computeImpact(model, seedIds, { depth, includeAmbiguous: state.impactAmbiguous });
  result.seedRoots = seedIds.slice();
  result.source = (opts && opts.source) || `node:${seedIds[0]}`;
  actions.showImpact(result);
  renderImpact(target, result, label);
}

/** Render an impact analysis result. */
function renderImpact(target: HTMLElement, result: ImpactResult, label: string): void {
  const model = state.model!;
  target.textContent = '';
  const rerun = () => { void runImpact(result.seedRoots || result.seeds.slice(0, 1), label, { target, source: result.source }); };
  const head = h('div.sec', h('h4', 'Impact analysis', h('span.risk.' + result.risk.level, `${result.risk.level} risk`)));
  head.appendChild(h('div.row',
    h('label.check', 'depth ', h('select', { onchange: (e: Event) => { state.impactDepth = Number((e.target as HTMLSelectElement).value); rerun(); } },
      [1, 2, 3, 4, 5, 6].map((d) => h('option', { value: d, selected: d === result.depth ? true : null }, String(d))))),
    h('label.check', h('input', { type: 'checkbox', checked: state.impactAmbiguous ? true : null, onchange: (e: Event) => { state.impactAmbiguous = (e.target as HTMLInputElement).checked; rerun(); } }), 'follow ambiguous'),
    h('button.tiny', { onclick: () => { actions.showImpact(null); target.textContent = ''; } }, 'Clear')));
  const prodFiles = result.files.filter((f) => f.depth > 0 && !f.test);
  head.appendChild(h('div.small', `${plural(result.impacted.length, 'symbol')} in ${plural(prodFiles.length, 'file')} depend on ${label || 'this'} (≤ ${result.depth} hops) · ${plural(result.tests.length, 'test file')}` +
    (result.ambiguousHops ? ` · ${result.ambiguousHops} via ambiguous links` : '')));
  target.appendChild(head);
  enhanceAll(head);

  for (const lvl of result.levels) {
    const ul = h('ul.rel-list');
    for (const r of lvl.nodes.slice(0, 40)) {
      const n = model.get(r.id);
      ul.appendChild(h('li', { onclick: () => actions.reveal(r.id), title: r.via ? `via ${r.via} (${r.relation})` : '' },
        h('span.heat.heat-' + Math.min(3, lvl.depth)),
        h('span.nm', nodeLabel(model, r.id)),
        h('span.where', n && n.path && n.kind !== 'file' ? n.path : ''),
        r.relation ? h('span.badge.n', r.relation.replace('_', ' ')) : null,
        r.confidence === 'ambiguous' ? confBadge('ambiguous') : null));
    }
    if (lvl.nodes.length > 40) ul.appendChild(h('li', h('span.nm.muted', `… ${lvl.nodes.length - 40} more`)));
    target.appendChild(section(`Depth ${lvl.depth} · ${lvl.nodes.length}`, ul));
  }

  if (!result.tests.length) {
    target.appendChild(section('Affected tests', h('div.muted.small', 'No tests reference the impacted code. Consider adding one.')));
    return;
  }
  const ul = h('ul.rel-list');
  for (const t of result.tests) {
    ul.appendChild(h('li', { onclick: () => actions.reveal(t.path) },
      h('span.heat', { style: { background: kindColor('test') } }),
      h('span.nm', t.path), h('span.where', t.tests.slice(0, 4).join(', ') + (t.tests.length > 4 ? '…' : ''))));
  }
  const testsSec = section('Affected tests', ul);
  if (state.root) {
    const out = h('div#testRun');
    const files = result.tests.map((t) => ({ path: t.path, tests: t.tests }));
    const btn = h('button.primary', { onclick: () => { void runTests(files, out, btn); } }, 'Run affected tests');
    const planBtn = h('button', { onclick: async () => {
      const jobs = await window.atlas.planTests(state.root!, files);
      out.textContent = '';
      for (const j of jobs) out.appendChild(h('div.job', h('span.st', '•'), h('span', `[${j.cwd}] ${j.display}`)));
    } }, 'Show commands');
    testsSec.appendChild(h('div.actions', btn, planBtn));
    testsSec.appendChild(out);
  }
  target.appendChild(testsSec);
}

let currentRun: number | null = null;

/** Run the given test files and stream the output. */
async function runTests(files: { path: string; tests: string[] }[], out: HTMLElement, btn: HTMLElement): Promise<void> {
  if (currentRun != null) { await window.atlas.cancelTests(currentRun); return; }
  out.textContent = '';
  const jobsBox = h('div');
  const log = h('pre.test-output');
  out.appendChild(jobsBox);
  out.appendChild(log);
  btn.textContent = 'Cancel';
  const jobEls: HTMLElement[] = [];
  const pending: TestEvent[] = [];
  let runId: number | null = null;
  const onEvent = (ev: TestEvent) => {
    if (runId == null) { pending.push(ev); return; }
    if (ev.runId !== runId) return;
    if (ev.type === 'start') {
      log.appendChild(document.createTextNode(`$ (${ev.cwd}) ${ev.display}\n`));
      const el = jobEls[ev.job];
      if (el) el.querySelector('.st')!.textContent = '…';
    } else if (ev.type === 'output') {
      log.appendChild(document.createTextNode(ev.chunk));
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === 'jobDone') {
      const el = jobEls[ev.job];
      if (el) { el.classList.add(ev.exitCode === 0 ? 'pass' : 'fail'); el.querySelector('.st')!.textContent = ev.exitCode === 0 ? '✓' : '✗'; }
      log.appendChild(document.createTextNode(`\n[exit ${ev.exitCode}] ${((ev.durationMs || 0) / 1000).toFixed(1)}s\n\n`));
    } else if (ev.type === 'done') {
      off();
      currentRun = null;
      btn.textContent = 'Run affected tests';
      const failed = ev.results.filter((r) => r.exitCode !== 0).length;
      toast(failed ? `${failed} test job(s) failed` : 'All affected tests passed', failed ? 'error' : 'info');
    }
  };
  const off = window.atlas.onTestEvent(onEvent);
  try {
    const res = await window.atlas.runTests(state.root!, files);
    runId = currentRun = res.runId;
    res.jobs.forEach((j, i) => {
      const el = h('div.job', h('span.st', '·'), h('span', `[${j.cwd}] ${j.display}`));
      jobEls[i] = el;
      jobsBox.appendChild(el);
    });
    for (const ev of pending.splice(0)) onEvent(ev);
  } catch (e) {
    off();
    currentRun = null;
    btn.textContent = 'Run affected tests';
    out.appendChild(h('div.err', (e as Error).message));
  }
}

// ------------------------------------------------------------ proposed changes list


/** The active proposal's summary: title, review progress, how much carries code, and its standards verification card. Shows the proposal as a compact file-tree diff. */
function renderProposalMeta(active: LoadedProposal[]): void {
  const meta = document.getElementById('proposalMeta');
  if (!meta) return;
  meta.textContent = '';
  if (!active.length) {
    meta.appendChild(h('div.empty-state', icon('info'), h('span', state.proposals.length ? 'Pick a proposal above to review it on the graph.' : 'No proposal loaded. Load a JSON file, or ask the AI in Propose mode.')));
    return;
  }
  const all = active.flatMap((p) => p.changes.map((c) => ({ p, c })));
  let acc = 0, rej = 0, code = 0;
  for (const { p, c } of all) {
    const rv = state.review[`${p.id}/${c.id}`] || c.review;
    if (rv === 'accepted') acc++; else if (rv === 'rejected') rej++;
    if (c.code && (c.code.diff || c.code.after || c.code.before)) code++;
  }
  const n = all.length || 1;
  const p0 = active[0];
  if (active.length === 1 && p0.plan && p0.plan.summary) meta.appendChild(h('div.prop-sum', { title: p0.plan.summary }, p0.plan.summary.replace(/\*\*|__|`/g, '')));
  // the whole change set as a file-tree diff (code shapes, no prose)
  const get = (x: string) => (state.model ? state.model.get(x) : undefined);
  for (const p of active) {
    const tree = proposalTree(p, get);
    if (tree.length) meta.appendChild(h('pre.prop-tree', { title: 'What the proposal changes: + new, - removed, ~ changed, → links' }, ...tree.map((l) => h('span', { class: /^\+/.test(l) ? 'add' : /^-/.test(l) ? 'del' : /^~/.test(l) ? 'mod' : '' }, l + '\n'))));
  }
  meta.append(
    h('div.prop-bar', { title: `${acc} accepted · ${rej} rejected · ${all.length - acc - rej} to review` },
      h('span.ok', { style: `width:${(acc / n) * 100}%` }), h('span.bad', { style: `width:${(rej / n) * 100}%` })),
    h('div.prop-stats.small.muted',
      h('span', h('b', String(acc)), ' accepted'), h('span', h('b', String(rej)), ' rejected'), h('span', h('b', String(all.length - acc - rej)), ' to review'),
      h('span', { title: 'Changes whose code is in the proposal and can be applied without AI' }, icon('diff'), ` ${code}/${all.length} with code`)));
  for (const p of active) meta.appendChild(verifyview.card(p));
}

/** List the active proposals' changes in review order (op chip, has-code mark, standards badge, icon Accept / Reject) and fill the proposal summary card. Rows show the simple change label and a short why. */
export function renderChanges(): void {
  const list = $('#changeList');
  list.textContent = '';
  const active = actions.activeProposals();
  $('#changeCount').textContent = String(active.reduce((a, p) => a + p.changes.length, 0));
  ($('#btnExport') as HTMLButtonElement).disabled = !state.base;
  renderProposalMeta(active);
  if (!active.length) {
    list.appendChild(h('p.muted.small', state.proposals.length ? 'Select a proposal above.' : 'Load a proposal to review its changes.'));
    return;
  }
  const unresolved = new Set((state.overlay ? state.overlay.warnings : []).filter((w) => w.change).map((w) => `${w.proposal}/${w.change}`));
  for (const p of active) {
    const steps = p.plan.steps || [];
    let lastStep: unknown = null;
    if (active.length > 1) list.appendChild(h('div.step-label.prop-title', p.title));
    for (const c of orderedChanges(p)) {
      const s = steps.find((x) => x.id === c.step || (x.changes || []).includes(c.id));
      if (s && s !== lastStep) { list.appendChild(h('div.step-label', s.title || s.id)); lastStep = s; }
      const key = `${p.id}/${c.id}`;
      const rv = state.review[key];
      const hasCode = !!(c.code && (c.code.diff || c.code.after || c.code.before));
      const el = h('div.change.op-' + c.op, { onclick: () => actions.reviewTo(p, c), title: 'Show this change on the graph and in the Inspector' },
        h('div.op', h('span.seq', `#${c.seq ?? ''}`), h('span.chg-label.mono', changeLabel(c, (x) => (state.model ? state.model.get(x) : undefined))), hasCode ? h('span.code-chip', { title: 'The proposal has the code for this change' }, icon('diff')) : null, verifyview.badge(p, c)),
        h('div.target.small.muted', { title: describeChange(c) }, fileOf(changeTarget(c))),
        c.rationale ? h('div.why', { title: String(c.rationale) }, String(c.rationale).length > 120 ? String(c.rationale).slice(0, 117) + '…' : String(c.rationale)) : null,
        h('div.rv',
          h(rv === 'accepted' ? 'button.ibtn.on' : 'button.ibtn', { title: 'Accept', 'aria-label': 'Accept', onclick: (e: Event) => { e.stopPropagation(); actions.setReview(key, rv === 'accepted' ? null : 'accepted'); } }, icon('check')),
          h(rv === 'rejected' ? 'button.ibtn.on' : 'button.ibtn', { title: 'Reject (hides it from the merged view)', 'aria-label': 'Reject', onclick: (e: Event) => { e.stopPropagation(); actions.setReview(key, rv === 'rejected' ? null : 'rejected'); } }, icon('x'))));
      if (rv) el.classList.add(rv);
      if (state.reviewKey === key) el.classList.add('current');
      if (unresolved.has(key)) el.classList.add('unresolved');
      list.appendChild(el);
    }
  }
}

/** One metric: value, label and an explanation in its tooltip; `bad` colours it. */
/** The glossary key of each metric label. */
const METRIC_TIP: Record<string, string> = { Cyclomatic: 'cyclomatic', Cognitive: 'cognitive', Maintainability: 'maintainability', CRAP: 'crap', Growth: 'growth', Nesting: 'nesting', Lines: 'lines', Coverage: 'coverage', Functions: 'file-functions', Complexity: 'file-complexity', 'Most complex': 'file-maxcc', Comments: 'comments', Copied: 'copied' };
/** A metric's tooltip: what it is and how to read it (glossary), then this value's own note. */
const tipText = (key: string | undefined, own: string) => { const t = key ? TIPS[key] : null; return t ? `${t[0]}\n${t[1]}\n${own}` : own; };
/** One measure: label with its ⓘ (what it is, how to read it), value and (with a limit) whether it is within it. */
const metric = (label: string, value: string, tip: string, bad?: boolean, limit?: string) =>
  h('div.mrow' + (bad ? '.bad' : bad === false && limit ? '.ok' : ''),
    h('span.mlabel', label, info(METRIC_TIP[label] || '', tipText(METRIC_TIP[label], tip))),
    h('span.mval', limit ? h('span.mdot') : null, h('b', value), limit ? h('span.mlim', limit) : null));

/** The Metrics section of a function (complexity, growth, maintainability, coverage, CRAP) or a file (size, comments, duplication, coverage): rows of label and value, with a dot for measures that have a limit (amber when over it). Each label has an ⓘ: what it is and how to read it. */
function metricsInfo(n: IndexNode): HTMLElement | null {
  const th = (state.base && state.base.design && state.base.design.config.thresholds) || { cyclomatic: 10, cognitive: 15, crap: 30, maintainability: 10 };
  const m = n.metrics, f = n.fileMetrics;
  if (m) {
    const over = [m.cc > th.cyclomatic, m.cog > th.cognitive, m.mi < th.maintainability, (m.crap || 0) > th.crap].filter(Boolean).length;
    return section('Metrics',
      over ? h('div.m-note', icon('sev-warning'), `${over} measure${over > 1 ? 's' : ''} over the limit`) : null,
      h('div.mlist',
        metric('Cyclomatic', String(m.cc), `McCabe: ${m.cc} independent paths (tests to cover them). Limit ${th.cyclomatic}.`, m.cc > th.cyclomatic, `≤ ${th.cyclomatic}`),
        metric('Cognitive', String(m.cog), `SonarSource: how hard it is to follow — breaks in linear flow, more when nested. Limit ${th.cognitive}.`, m.cog > th.cognitive, `≤ ${th.cognitive}`),
        metric('Maintainability', String(m.mi), 'Maintainability Index 0–100 (Visual Studio): 20+ good, 10–19 moderate, under 10 low.', m.mi < th.maintainability, `≥ ${th.maintainability}`),
        metric('CRAP', m.crap == null ? '—' : String(m.crap), `cc² · (1 − coverage)³ + cc — over ${th.crap} is risky to change.${m.crap == null ? ' Needs a coverage report.' : ''}`, m.crap == null ? undefined : m.crap > th.crap, m.crap == null ? undefined : `≤ ${th.crap}`),
        metric('Growth', m.bigO, `Estimated from ${m.bigOWhy || 'its loops'} — a heuristic, check the real input sizes.`, /2ⁿ|³|\^|² log/.test(m.bigO) || undefined),
        metric('Nesting', String(m.nest), 'Deepest nesting of control structures.', m.nest > 4 || undefined),
        metric('Lines', String(m.loc), 'Lines of code (no blanks or comments).'),
        metric('Coverage', m.cov == null ? '—' : `${m.cov}%`, m.cov == null ? 'Not in the coverage report (or none found).' : 'Share of its reported lines run by the tests.')),
      h('details.m-more', h('summary', 'Halstead measures', info('halstead')),
        h('div.small.muted', `Volume ${m.hv} · difficulty ${m.hd} · effort ${m.he} · estimated bugs ${m.hb}${m.recursive ? ' · recursive' : ''}`)));
  }
  if (f) {
    return section('Metrics', h('div.mlist',
      metric('Lines', String(f.loc), 'Lines of code (no blanks or comments).'),
      metric('Functions', String(f.functions), 'Functions and methods measured.'),
      metric('Complexity', `${f.cc}`, `Sum of the functions' cyclomatic complexity (most complex: ${f.maxCc}).`, f.maxCc > th.cyclomatic * 2 || undefined),
      metric('Most complex', String(f.maxCc), `The most complex function's cyclomatic complexity. Limit ${th.cyclomatic}.`, f.maxCc > th.cyclomatic, `≤ ${th.cyclomatic}`),
      metric('Comments', f.loc ? `${Math.round((100 * f.comments) / (f.loc + f.comments))}%` : '—', 'Comment lines of all non-blank lines.'),
      metric('Copied', f.dupLines ? `${f.dupLines} lines` : '0', 'Lines in copies of code elsewhere.', (f.dupLines || 0) > 20 || undefined),
      metric('Coverage', f.cov == null ? '—' : `${f.cov}%`, f.cov == null ? 'Not in the coverage report (or none found).' : 'Reported lines run by the tests.')));
  }
  return null;
}

/** Show a proposed change in the Inspector as a compact card (label, code shape in show-me style, why, verdict, the changed lines, Accept / Reject / Previous / Next) above the node's usual Inspector sections. */
export function showChange(p: LoadedProposal, c: ProposalChange): void {
  const box = $('#inspector');
  // the node's usual Inspector (as on a click) stays below the card; a change without a node shows the card alone
  const about = changeTarget(c);
  if (about && state.model && state.model.get(about)) showNode(about); else box.textContent = '';
  /** A node of the graph, by id. */
  const get = (x: string) => (state.model ? state.model.get(x) : undefined);
  const key = `${p.id}/${c.id}`;
  const rv = state.review[key];
  const list = orderedChanges(p);
  const pos = list.findIndex((x) => x.id === c.id);
  const verdict = verifyview.results.get(p.id)?.verdicts.get(c.id);
  const why = String(c.rationale || '');
  const step = (p.plan.steps || []).find((s) => s.id === c.step || (s.changes || []).includes(c.id));
  const ids = [...new Set([changeTarget(c), c.edge && c.edge.to, c.new_parent].filter((x): x is string => !!x))];
  box.prepend(h('div.chg-card', { class: `chg-card op-${c.op}${rv ? ' ' + rv : ''}`, 'data-change': c.id },
    h('div.chg-head',
      h('span.chg-pos', `${pos + 1} / ${list.length}`),
      h('span.chg-label.mono', changeLabel(c, get)),
      rv ? statusTag(rv === 'accepted' ? 'added' : 'removed') : null),
    h('div.chg-sub.small.muted', fileOf(changeTarget(c)) || '', step ? ` · ${step.title || step.id}` : '', ` · ${p.title}`),
    h('pre.chg-shape', ...changeShape(c, get).map((l) => h('span', { class: /^[+]/.test(l) ? 'add' : /^-/.test(l) ? 'del' : /^[~↪]/.test(l) ? 'mod' : '' }, l + '\n'))),
    why ? h('div.chg-why', why.length > 160 ? [why.slice(0, 157) + '… ', h('button.link', { onclick: (e: Event) => { (e.target as HTMLElement).parentElement!.textContent = why; } }, 'more')] : why) : null,
    verdict ? h('div.chg-verdict', { class: `chg-verdict ${verdict.status}` }, icon(verdict.status === 'fail' ? 'sev-warning' : verdict.status === 'pass' ? 'check' : 'info'),
      verdict.status === 'fail' ? ` ${plural(verdict.findings.length, 'finding')} against your standards` : verdict.status === 'pass' ? ' Meets your standards' : ' Not verified against your standards yet') : null,
    ...(state.overlay ? state.overlay.warnings : []).filter((x) => x.proposal === p.id && x.change === c.id).map((w) => h('div.warn', w.message)),
    c.code ? h('details.chg-code', h('summary', 'Full code of the change'), codeBlock(c.code)) : null,
    h('div.chg-acts',
      iconButton('arrow-left', 'Previous change (Alt+←, [)', () => actions.reviewStep(-1), { disabled: pos <= 0 }),
      h('button.tiny.rv-ok' + (rv === 'accepted' ? '.on' : ''), { title: 'Accept and go to the next (A)', onclick: () => actions.reviewDecide('accepted') }, icon('check'), 'Accept'),
      h('button.tiny.rv-no' + (rv === 'rejected' ? '.on' : ''), { title: 'Reject and go to the next (X)', onclick: () => actions.reviewDecide('rejected') }, icon('x'), 'Reject'),
      iconButton('arrow-right', 'Next change (Alt+→, ])', () => actions.reviewStep(1), { disabled: pos >= list.length - 1 }),
      h('span.grow'),
      ...ids.filter((id) => get(id)).map((id) => h('button.link.small', { onclick: () => actions.reveal(id) }, `Show ${shortName(id)}`)))));
}
