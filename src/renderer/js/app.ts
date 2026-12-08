/* Code Atlas renderer — application state and wiring (entry module). */
import { $, h, short, plural, toast, errText } from './util.js';
import * as views from './views.js';
import * as flow from './flow.js';
import * as appearance from './appearance.js';
import * as i18n from './i18n.js';
import { ACCENTS } from '../../shared/theme.js';
import { changeLabel } from '../../shared/changeview.js';
import * as lens from './lens.js';
import { initTips } from './glossary.js';
import * as falsepos from './falsepos.js';
import * as tests from './tests.js';
import * as setup from './setup.js';
import * as discover from './discover.js';
import * as graph from './graphview.js';
import * as filters from './filters.js';
import * as search from './search.js';
import * as sidebar from './sidebar.js';
import * as wiki from './wiki.js';
import * as ai from './ai.js';
import * as design from './design.js';
import * as hover from './hovercard.js';
import { icon } from './icons.js';
import { enhanceAll } from './select.js';
import * as workbench from './workbench.js';
import * as commands from './commands.js';
import * as layoutStore from './layout.js';
import * as plan from './planview.js';
import * as dock from './dock.js';
import * as patterns from './patterns.js';
import * as findings from './findings.js';
import * as rulesView from './rules.js';
import * as scm from './scm.js';
import * as applyview from './applyview.js';
import * as verifyview from './verifyview.js';
import { state, actions, type LoadedProposal } from './context.js';
import { createModel, INDEX_FORMAT } from '../../shared/model.js';
import { mergeChunks, chunkOf, fileOf, type IndexChunk } from '../../shared/chunks.js';
import { computeLevel, changeBadges, findingBadges, filterFindings, docsCoverage } from '../../shared/aggregate.js';
import { apply as applyProposals, describe as describeChange, normalize, orderedChanges, validate } from '../../shared/proposal.js';
import type { ImpactResult } from '../../shared/impact.js';
import type { CodeAtlasIndex, ProposalChange, ReviewDecision } from '../../shared/types.js';
import type { AppSettings, MenuEvent } from '../../shared/ipc.js';

const CROSS = new Set(['http_calls', 'messages', 'depends_on']);

// ------------------------------------------------------------ core render cycle

function activeProposals(): LoadedProposal[] {
  if (!state.activeId) return [];
  if (state.activeId === '__all__') return state.proposals;
  return state.proposals.filter((p) => p.id === state.activeId);
}

/** Recompute the model from the base graph and proposals, then redraw. While a change is being reviewed the Inspector keeps showing its change card. */
function recompute(keepViewport?: boolean): void {
  if (!state.base) return;
  const active = activeProposals();
  state.overlay = active.length
    ? applyProposals(state.base, active, { review: state.review })
    : { index: state.base, warnings: [], anchors: [], touched: new Map() };
  state.model = createModel(state.overlay.index);
  pruneHeat(active);
  if (state.container && !state.model.get(state.container)) state.container = '';
  if (state.selected && !state.model.get(state.selected)) state.selected = null;
  renderLevel(keepViewport);
  sidebar.renderChanges();
  // while a change is being reviewed the Inspector keeps its change card (a late verify / Accept re-renders it)
  const cur = currentReview();
  if (cur) sidebar.showChange(cur.p, cur.c); else if (state.selected) sidebar.showNode(state.selected);
  if (plan.isOpen()) plan.render();
  renderIndexLine();
  clampReview();
  renderReviewBar();
}

/** Open boxes this many levels deep by default (0 = closed), forget the boxes opened or closed by hand, and redraw keeping the zoom (the box in the middle stays in place). */
function setInnerDepth(d: number): void {
  state.innerDepth = Math.max(0, Math.min(3, d | 0));
  state.boxOpen.clear();
  state.boxClosed.clear();
  renderLevel(false, true);
}

/** Show the name-only (ambiguous) links even when a level has more links than the limit. */
let showNameOnly = false;

/** Show every view level by level (following the breadcrumb) or the full repository, and save it in Settings. */
async function setScope(scope: 'level' | 'full'): Promise<void> {
  state.settings = await window.atlas.setSettings({ viewScope: scope });
  renderLevel(false);
  toast(scope === 'full' ? 'Views show the full repository' : 'Views follow the breadcrumb, level by level');
}

/** Open a closed box in place (drawing its contents inside it), or close an open one; zoom and pan stay and the box stays where it was. */
function toggleBox(id: string): void {
  const cy = graph.instance();
  const n = cy && cy.getElementById(id);
  if (!n || n.empty() || !state.model || !state.model.hasChildren(id)) return;
  if (n.isParent()) { state.boxOpen.delete(id); state.boxClosed.add(id); }
  else { state.boxClosed.delete(id); state.boxOpen.add(id); }
  renderLevel(false, id);
  graph.select(state.selected);
}

/** Draw the current level of the graph, then refresh the filter chips, the Findings view and the chat's context chip. Opens boxes to the default depth (within the link budget) plus the ones opened or closed by hand. With an `anchor`, zoom and pan stay and that box stays in place. The Graph is coloured by the Design overlay (lenses colour the other views). A lens colours the graph when set. */
function renderLevel(keepViewport?: boolean, anchor?: string | true): void {
  const model = state.model;
  if (!model || !state.overlay) return;
  const budget = state.settings.graphLinkBudget ?? 150;
  // Full scope: the whole repository, boxes opened deep (within the link budget) and the current level's box opened
  const full = state.settings.viewScope === 'full';
  const open = full && state.container ? new Set([...state.boxOpen, ...model.ancestors(state.container), state.container]) : state.boxOpen;
  const level = computeLevel(model, full ? '' : state.container, { ...state.filters, strongestOnly: state.linksMode === 'strongest', depth: full ? 5 : state.innerDepth, open, closed: state.boxClosed, linkBudget: budget, trimAmbiguous: !showNameOnly });
  for (const l of level.links) if (CROSS.has(l.relation)) l.cross = true;
  const badges = changeBadges(model, level.nodes.map((n) => n.id), state.overlay.anchors);
  const fb = state.filters.findingBadges && state.base && state.base.findings
    ? findingBadges(model, level.nodes.map((n) => n.id), filterFindings(state.base.findings, state.filters)) : undefined;
  graph.render(level, model, { badges, findings: fb, layout: state.layout, keepViewport, anchor });
  if (state.selected) sidebar.refreshFindings(state.selected);
  applyHeat();
  // a lens colours the Graph too; without one, the Design overlay (if any) does
  if (!lens.applyGraph()) design.applyOverlay();
  if (state.selected && graph.has(state.selected)) graph.select(state.selected);
  if (full && state.container && !keepViewport && !anchor && graph.has(state.container)) graph.fitTo([state.container]);
  views.render();
  const where = full ? 'full repository' : state.container ? `in ${model.get(state.container)!.name}` : 'top level';
  const byLinks = level.folded.filter((id) => level.foldReason[id] === 'links').length, large = level.folded.length - byLinks;
  const folded = (large ? ` · ${large} large box${large > 1 ? 'es' : ''} closed` : '')
    + (byLinks ? ` · ${byLinks} box${byLinks > 1 ? 'es' : ''} kept closed to stay under ${budget} links — click ⊞ to open` : '')
    + (level.hiddenAmbiguous ? ` · ${level.hiddenAmbiguous} name-only links hidden (over ${budget}) — "Show Name-Only Links" to see them` : '');
  $('#statsLine').textContent = `${model.nodes.size} nodes total · ${level.nodes.length} shown (${where}) · ${level.links.length} of ${level.totalLinks} links${folded}`;
  renderCrumbs();
  filters.render(state, () => renderLevel(true));
  findings.render();
  ai.renderContext();
}

/** Render the breadcrumb of the current container. Back / Forward buttons come first. */
function renderCrumbs(): void {
  const c = $('#crumbs');
  c.textContent = '';
  const model = state.model!;
  c.appendChild(h('span.crumb-nav',
    h('button.ibtn#navBack', { title: 'Back to the previous level or selection (Ctrl/Cmd+Alt+←)', 'aria-label': 'Back', onclick: () => goNav(-1) }, icon('arrow-left')),
    h('button.ibtn#navFwd', { title: 'Forward (Ctrl/Cmd+Alt+→)', 'aria-label': 'Forward', onclick: () => goNav(1) }, icon('arrow-right'))));
  syncNavButtons();
  c.appendChild(h('a.crumb-home', { title: 'Top level', onclick: () => openContainer('') }, icon('home'), 'Home'));
  if (!state.container) return;
  const chain = model.ancestors(state.container).concat([state.container]);
  chain.forEach((id, i) => {
    c.appendChild(h('span.sep', icon('chevron-right')));
    const n = model.get(id)!;
    c.appendChild(i === chain.length - 1 ? h('span.current', n.name) : h('a', { onclick: () => openContainer(id) }, n.name));
  });
}

/** The project button in the top bar (name and branch, like an editor's title bar) and its menu's header: name, path and index details. */
function renderProjectButton(): void {
  const m = state.base && state.base.meta;
  const name = state.workspace ? state.workspace : m ? (m.name || (state.root || '').split(/[\\/]/).pop() || 'Project') : '';
  $('#projName').textContent = name || 'Open a project';
  const br = $('#projBranch');
  const branch = m && (m as { branch?: string }).branch;
  br.hidden = !m || !(branch || m.rev);
  br.textContent = branch ? branch : m && m.rev ? m.rev.slice(0, 7) : '';
  br.title = m && m.rev ? `Commit ${m.rev}${m.dirty ? ' (uncommitted changes)' : ''}` : '';
  br.classList.toggle('dirty', !!(m && m.dirty));
  $('#projBtn').classList.toggle('no-proj', !name);
  $('#projTitle').textContent = state.workspace ? `Workspace ${state.workspace}` : name || 'No project open';
  const st = $('#projStats');
  st.textContent = '';
  if (m && m.counts) {
    const files = state.base ? state.base.nodes.filter((n) => n.kind === 'file').length : 0;
    const byLang = new Map<string, number>();
    for (const n of state.base ? state.base.nodes : []) if (n.kind === 'file' && n.language && !['text', 'md', 'markdown', 'json', 'yml', 'yaml', 'gitignore'].includes(n.language)) byLang.set(n.language, (byLang.get(n.language) || 0) + 1);
    const langs = [...byLang].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l]) => l);
    st.append(...[[`${files}`, 'files'], [`${m.counts.nodes}`, 'symbols & folders'], [m.rev ? `${m.rev.slice(0, 7)}${m.dirty ? '+' : ''}` : '—', 'indexed at'], [langs.join(', ') || '—', 'languages']]
      .map(([v, k]) => h('div.proj-stat', h('b', v), h('span', k))));
  }
}

/** Open or close the project menu (closes on a click outside or Escape). */
function toggleProjectMenu(open?: boolean): void {
  const menu = $('#projMenu'), btn = $('#projBtn');
  const show = open ?? menu.hidden;
  menu.hidden = !show;
  btn.setAttribute('aria-expanded', String(show));
  btn.classList.toggle('on', show);
  if (show) renderProjectButton();
}

/** Render the status line with index counts and docs coverage. Also how long indexing took (phases in the tooltip). Also refreshes the project button and menu. */
function renderIndexLine(): void {
  const el = $('#indexLine');
  el.textContent = '';
  const m = state.base && state.base.meta;
  const info = document.getElementById('projectInfo');
  if (info) info.textContent = m ? (state.root && !state.root.startsWith('workspace:') ? state.root : `${(m.workspace && m.workspace.projects || []).length} repositories`) : 'Open a repository — or a folder of services — to build its code graph.';
  renderProjectButton();
  if (!m) return;
  const c = m.counts;
  const g = m.graph;
  const ws = m.workspace;
  const rev = m.rev ? `${m.rev}${m.dirty ? '+dirty' : ''}` : ws && ws.mode === 'multi' ? `${(ws.projects || []).length} projects` : 'no git';
  const refs = g && g.referencesSeen ? `${g.referencesLinked}/${g.referencesSeen} refs resolved` : `${c ? c.edges : 0} links`;
  const cov = state.base ? docsCoverage(state.base.nodes) : [];
  const docs = cov.length ? ` · docs ${cov.map((x) => `${x.have}/${x.total} ${x.level}`).join(', ')}` : c && c.documentable ? ` · docs ${c.documented}/${c.documentable}` : '';
  const lk = m.links;
  const amb = lk ? lk.httpAmbiguous + lk.messagesAmbiguous : 0;
  const links = lk && (lk.http || lk.messages || lk.packages) ? ` · cross-project ${lk.http} http / ${lk.messages} topic / ${lk.packages + lk.imports} pkg${amb ? ` (${amb} ambiguous)` : ''}` : '';
  const t = m.timings;
  /** Milliseconds as "820ms" or "11.9s". */
  const sec = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);
  const phases = t ? Object.entries(t).filter(([k]) => k !== 'total').sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${sec(v)}`).join(' · ') : '';
  el.append(state.workspace ? `Workspace ${state.workspace} · ` : '', 'Index @ ', h('b', rev), ` · ${c ? c.nodes : 0} nodes · ${refs}${docs}${links} · ${m.engine ? `${m.engine.reused} cached / ${m.engine.parsed} parsed` : ''}`);
  if (t && t.total != null) el.append(h('span.idx-time#indexTime', ` · indexed in ${sec(t.total)}`));
  el.title = `${m.root || ''}\n${m.projectLabel || ''}\nGenerated ${m.generatedAt || ''}${ws && ws.reason ? '\n' + ws.reason : ''}${phases ? `\nPhases (slowest first): ${phases}` : ''}`;
}

// ------------------------------------------------------------ navigation

/** Open a folder or file as the graph level (loading its symbols first when the index is still loading per folder). Remembered for Back / Forward. */
function openContainer(id: string): void {
  state.container = id || '';
  state.selected = null;
  recordNav();
  renderLevel(false);
  if (id) sidebar.showNode(id); else sidebar.clear();
  if (id && lazy) void ensureLoaded(id); // its symbols may not be loaded yet (lazy per folder)
}

/** Select a node: graph (or the current view), Inspector and the chat's context chip. Remembered for Back / Forward; selecting nothing clears the impact heat. */
function select(id: string | null): void {
  state.selected = id;
  if (id) recordNav();
  else if (state.impact || state.highlight) clearHeat(); // clicking away also clears the impact heat and highlights
  ai.renderContext();
  graph.select(id);
  views.showSelection(id);
  if (id) sidebar.showNode(id); else sidebar.clear();
  // Like an IDE's details view: selecting a node brings the Inspector forward.
  if (id) dock.reveal('inspector');
}

/** Clear the impact heat and highlights (and the Inspector's impact results). */
function clearHeat(): void {
  state.impact = null;
  state.highlight = null;
  applyHeat();
  const box = document.getElementById('impactBox');
  if (box) box.textContent = '';
}

// ------------------------------------------------------------ back / forward through the places visited

/** The levels and selections visited, like a browser's history, and where we are in it. */
const nav: { list: { container: string; selected: string | null }[]; at: number; moving: boolean } = { list: [], at: -1, moving: false };

/** Remember the current level and selection (skipped while going back or forward, and when nothing changed). */
function recordNav(): void {
  if (nav.moving) return;
  const here = { container: state.container || '', selected: state.selected };
  const cur = nav.list[nav.at];
  if (cur && cur.container === here.container && cur.selected === here.selected) return;
  // selecting inside the same level replaces a bare level entry, so Back does not stop on every click
  if (cur && cur.container === here.container && !cur.selected) nav.list[nav.at] = here;
  else { nav.list = nav.list.slice(0, nav.at + 1); nav.list.push(here); nav.at = nav.list.length - 1; }
  if (nav.list.length > 100) { nav.list.shift(); nav.at--; }
  syncNavButtons();
}

/** Go back (-1) or forward (+1) to a level and selection visited before. */
function goNav(step: number): void {
  const to = nav.at + step;
  const e = nav.list[to];
  if (!e || !state.model) return;
  nav.at = to;
  nav.moving = true;
  try {
    if (e.container && !state.model.get(e.container)) return;
    if (e.container !== (state.container || '')) openContainer(e.container);
    if (e.selected && state.model.get(e.selected)) { if (graph.has(e.selected)) { select(e.selected); graph.center(e.selected); } else reveal(e.selected); }
    else if (!e.selected && state.selected) select(null);
  } finally { nav.moving = false; syncNavButtons(); }
}

/** Enable the Back / Forward buttons of the breadcrumb bar. */
function syncNavButtons(): void {
  const b = document.getElementById('navBack') as HTMLButtonElement | null, f = document.getElementById('navFwd') as HTMLButtonElement | null;
  if (b) b.disabled = nav.at <= 0;
  if (f) f.disabled = nav.at >= nav.list.length - 1;
}

/** Open the container of a node and select it (back in the Graph view when it is a symbol). Remembered for Back / Forward. Leaves the Flow view (it has no graph). */
function reveal(id: string): void {
  const model = state.model;
  if (!model) return;
  const n = model.get(id);
  if (!n) { toast(`"${id}" is not in the graph`, 'error'); return; }
  state.filters.hiddenKinds.delete(n.kind);
  if (n.test && !state.filters.showTests) { state.filters.showTests = true; ($('#showTests') as HTMLInputElement).checked = true; }
  const parent = n.parent && model.get(n.parent) ? n.parent : '';
  if (views.current() === 'flow' || (views.current() !== 'graph' && n.kind !== 'file')) views.setView('graph'); // symbols are shown in the Graph; Flow has no graph
  const changed = parent !== state.container;
  state.container = parent;
  state.selected = id;
  recordNav();
  renderLevel(!changed);
  graph.select(id);
  graph.center(id);
  sidebar.showNode(id);
  dock.reveal('inspector');
}

// ------------------------------------------------------------ review stepper

type Step = { p: LoadedProposal; c: ProposalChange };

/** Every change of the active proposal(s) in review order (`seq`, then file order). */
function reviewList(): Step[] {
  return activeProposals().flatMap((p) => orderedChanges(p).map((c) => ({ p, c })));
}

/** Keep the review index within the list. */
function clampReview(): void {
  const list = reviewList();
  if (!list.length) { state.reviewIndex = -1; state.reviewKey = null; return; }
  if (state.reviewKey) {
    const i = list.findIndex((s) => `${s.p.id}/${s.c.id}` === state.reviewKey);
    state.reviewIndex = i;
    if (i < 0) state.reviewKey = null;
  } else state.reviewIndex = -1;
}

/** Show the change: select its node, open the level holding both ends of an edge, frame them. Ends map to their innermost drawn box. Highlights the change (both ends of a link). */
function stepTo(i: number): void {
  const list = reviewList();
  const model = state.model;
  if (!list.length || !model) return;
  const idx = Math.max(0, Math.min(list.length - 1, i));
  const { p, c } = list[idx];
  state.reviewIndex = idx;
  state.reviewKey = `${p.id}/${c.id}`;
  focusChange(p, c);
  const ends = [c.target, c.node && c.node.id, c.edge && c.edge.from, c.edge && c.edge.to, c.new_parent].filter((x): x is string => !!x && !!model.get(x));
  if (c.edge && ends.length > 1) {
    // Open the lowest container that holds both ends, so the edge is visible.
    const a = model.ancestors(c.edge.from), b = model.ancestors(c.edge.to);
    let lca = '';
    for (let k = 0; k < Math.min(a.length, b.length) && a[k] === b[k]; k++) lca = a[k];
    if (lca !== state.container) { state.container = lca; renderLevel(false); }
  }
  const visible = [...new Set(ends.map((id) => graph.boxOf(model, id)).filter((x): x is string => !!x))];
  // the change's node (or both ends of a link) stay highlighted while it is the current step
  state.highlight = ends.length ? new Set(ends) : null;
  applyHeat();
  graph.fitTo(visible);
  sidebar.renderChanges();
  renderReviewBar();
}

/** The change being reviewed (from state.reviewKey), when its proposal is still loaded. */
function currentReview(): { p: LoadedProposal; c: ProposalChange } | null {
  const k = state.reviewKey;
  if (!k) return null;
  const i = k.lastIndexOf('/');
  const p = state.proposals.find((x) => x.id === k.slice(0, i));
  const c = p && p.changes.find((x) => x.id === k.slice(i + 1));
  return p && c ? { p, c } : null;
}

/** Step the review by an offset, wrapping at the ends. */
const stepBy = (d: number) => { const n = reviewList().length; if (n) stepTo(state.reviewIndex < 0 ? (d > 0 ? 0 : n - 1) : state.reviewIndex + d); };

/** Accept / reject the current change and move on to the next one. */
function decide(value: ReviewDecision): void {
  const list = reviewList();
  if (!list.length) return;
  const cur = state.reviewIndex < 0 ? 0 : state.reviewIndex;
  const { p, c } = list[cur];
  setReview(`${p.id}/${c.id}`, value);
  if (cur < list.length - 1) stepTo(cur + 1); else stepTo(cur);
}

/** Reset view: fit, re-layout, clear selection, heat, highlights and review mode (filters stay). */
function resetView(): void {
  if (!state.model) return;
  state.selected = null;
  state.impact = null;
  state.highlight = null;
  state.reviewIndex = -1;
  state.reviewKey = null;
  hover.hide();
  sidebar.clear();
  renderLevel(false);
  graph.fit();
  sidebar.renderChanges();
  renderReviewBar();
}

/** Leave review mode. Clears the highlight. */
function exitReview(): void {
  state.reviewIndex = -1;
  state.reviewKey = null;
  state.highlight = null;
  applyHeat();
  sidebar.renderChanges();
  renderReviewBar();
}

/** Render the review bar. The title is the short change label; details are in the Inspector. */
function renderReviewBar(): void {
  const bar = $('#reviewBar');
  const list = reviewList();
  bar.hidden = !list.length;
  bar.textContent = '';
  if (!list.length) return;
  const i = state.reviewIndex;
  const cur = i >= 0 ? list[i] : null;
  const rv = cur ? state.review[`${cur.p.id}/${cur.c.id}`] : undefined;
  bar.appendChild(h('button.rv-nav', { title: 'First change (Alt+Shift+←)', disabled: i <= 0 && i !== -1 ? true : null, onclick: () => stepTo(0) }, icon('skip-start')));
  bar.appendChild(h('button.rv-nav', { title: 'Previous change (Alt+←, [)', disabled: i <= 0 && i !== -1 ? true : null, onclick: () => stepBy(-1) }, icon('arrow-left')));
  bar.appendChild(h('span.rv-pos', { title: 'Review order' }, `${i >= 0 ? i + 1 : '–'} / ${list.length}`));
  bar.appendChild(h('button.rv-nav', { title: 'Next change (Alt+→, ])', disabled: i >= list.length - 1 ? true : null, onclick: () => stepBy(1) }, icon('arrow-right')));
  bar.appendChild(h('button.rv-nav', { title: 'Last change (Alt+Shift+→)', disabled: i >= list.length - 1 ? true : null, onclick: () => stepTo(list.length - 1) }, icon('skip-end')));
  bar.appendChild(h('span.rv-title', cur
    ? [h('b', `#${cur.c.seq ?? i + 1}`), ' ', h('span.mono', changeLabel(cur.c, (x) => state.model?.get(x))), h('span.muted.small', ' · details in the Inspector')]
    : 'Step through the changes in review order with the arrows or Alt+← / Alt+→'));
  bar.appendChild(h('button.rv-ok' + (rv === 'accepted' ? '.on' : ''), { title: 'Accept and go to the next (A)', disabled: cur ? null : true, onclick: () => decide('accepted') }, icon('check')));
  bar.appendChild(h('button.rv-no' + (rv === 'rejected' ? '.on' : ''), { title: 'Reject and go to the next (X)', disabled: cur ? null : true, onclick: () => decide('rejected') }, icon('x')));
  bar.appendChild(h('button.tiny', { title: 'Leave review mode', onclick: exitReview }, 'Exit'));
}

/** Reveal and select the node or edge of a change. Always shows the Inspector tab. */
function focusChange(p: LoadedProposal, c: ProposalChange): void {
  const id = c.target || (c.node && c.node.id) || (c.edge && c.edge.from);
  if (id && state.model && state.model.get(id)) reveal(id);
  dock.reveal('inspector'); // the change card always shows in the Inspector, even when its node is not in the graph
  sidebar.showChange(p, c);
}

/** Accept or reject a change (or clear the decision). */
function setReview(key: string, value: ReviewDecision | null): void {
  if (value) state.review[key] = value; else delete state.review[key];
  recompute(true);
}

// ------------------------------------------------------------ impact heat

/**
 * Drop graph heat that no longer applies after the proposal set changed:
 * impact started from a proposal that is not active, impact whose seeds no
 * longer exist, and highlights of nodes that are gone (e.g. proposed nodes).
 */
function pruneHeat(active: LoadedProposal[]): void {
  const model = state.model;
  if (!model) return;
  const r = state.impact;
  if (r) {
    const src = r.source || '';
    const proposalGone = src.startsWith('proposal:') && !active.some((p) => `proposal:${p.id}` === src);
    const seedsGone = (r.seedRoots || r.seeds).some((id) => !model.get(id));
    if (proposalGone || seedsGone) {
      state.impact = null;
      const box = document.getElementById('impactBox');
      if (box) box.textContent = '';
    }
  }
  if (state.highlight) {
    const keep = new Set([...state.highlight].filter((id) => model.get(id)));
    state.highlight = keep.size ? keep : null;
  }
}


/** Show an impact result as heat on the graph. */
function showImpact(result: ImpactResult | null): void {
  state.impact = result;
  applyHeat();
}

/** Paint heat and highlights on the graph. Heat goes on the innermost drawn box. */
function applyHeat(): void {
  const r = state.impact;
  const hl = state.highlight;
  if ((!r && !hl) || !state.model) { graph.setHeat(null); return; }
  const vis = new Map<string, number>();
  /** Raise a drawn box's heat to this depth. */
  const put = (id: string, d: number) => {
    const a = graph.boxOf(state.model!, id);
    if (a) vis.set(a, Math.min(vis.has(a) ? vis.get(a)! : 99, d));
  };
  if (r) for (const [id, d] of r.heat) put(id, d);
  if (hl) for (const id of hl) put(id, 2);
  graph.setHeat(vis);
}

/** Highlight a set of nodes. */
function highlight(ids: Set<string> | null): void {
  state.highlight = ids && ids.size ? ids : null;
  applyHeat();
}

/** Re-index the open repository. */
async function reindex(): Promise<void> {
  if (state.repo) await openRepo(state.repo, { incremental: true });
  else if (state.workspace) await openWorkspace(state.workspace, true);
}

// ------------------------------------------------------------ loading

const progress = {
  /** Show the progress line. */
  show(msg: string) { $('#progress').hidden = false; $('#progressText').textContent = msg; },
  /** Hide the progress line. */
  hide() { $('#progress').hidden = true; },
};

/** Is a path absolute? */
function isAbsolute(p: string | undefined): boolean { return !!p && /^([A-Za-z]:)?[\\/]/.test(p); }

/**
 * Count findings fixed between two indexes of the same repository: a finding (by fingerprint) that is gone while its
 * file is still there. Sent per rule to the feedback store (with dismissals, it gives each rule's noise rate).
 */
function countFixed(prev: CodeAtlasIndex, next: CodeAtlasIndex): void {
  const before = prev.findings || [], after = next.findings || [];
  if (!state.root || prev.meta.partial || next.meta.partial || !before.length || !after.length) return;
  const now = new Set(after.map((f) => f.fp).filter(Boolean));
  const files = new Set(next.nodes.filter((n) => n.kind === 'file').map((n) => n.id));
  const fixed: Record<string, number> = {};
  for (const f of before) if (f.fp && !f.baselined && !now.has(f.fp) && files.has(f.file)) fixed[f.rule] = (fixed[f.rule] || 0) + 1;
  if (Object.keys(fixed).length) void window.atlas.findingFeedback(state.root, { fixed }).catch(() => undefined);
}

/** Record every current finding in codeatlas/baseline.json (explicit action): from now on only new findings show. */
async function baselineAll(): Promise<void> {
  if (!state.root || !state.base) return;
  const n = (state.base.findings || []).filter((f) => !f.baselined).length;
  if (!n) { toast('No findings to baseline'); return; }
  if (!window.confirm(`Record all ${plural(n, 'current finding')} in codeatlas/baseline.json?\n\nThey are hidden from then on (Show baselined brings them back); only findings in new or changed code show. Commit the file so the team and CI share it.`)) return;
  try { const b = await window.atlas.baselineWrite(state.root, '', null); toast(`Recorded ${plural(b.added, 'finding')} in ${b.file}; re-checking…`); await actions.reindex(); }
  catch (e) { toast(errText(e), 'error'); }
}

/** Use an index as the base graph. Loads the dismissed findings and counts the ones fixed since the last index. Loads the hidden findings and false positives. Resets the Tests view. */
function setIndex(index: CodeAtlasIndex, opts?: { keepView?: boolean }): void {
  if (!index || index.format !== INDEX_FORMAT) { toast(`Not a Code Atlas index (expected format ${INDEX_FORMAT})`, 'error'); return; }
  const keep = opts && opts.keepView ? { container: state.container, selected: state.selected } : null;
  const prev = state.base;
  state.base = index;
  const r = index.meta && index.meta.root;
  const sameRoot = !!prev && !!prev.meta && prev.meta.root === r;
  state.root = r && (isAbsolute(r) || r.startsWith('workspace:')) ? r : null;
  tests.reset();
  if (state.root) { const root = state.root; void falsepos.refresh().then(() => { if (state.root === root) renderLevel(true); }).catch(() => undefined); }
  if (sameRoot && prev) countFixed(prev, index);
  state.container = '';
  state.selected = null;
  state.impact = null;
  $('#empty').hidden = true;
  ($('#btnReindex') as HTMLButtonElement).disabled = !state.repo;
  document.title = `Code Atlas — ${index.meta && index.meta.name ? index.meta.name : 'index'}`;
  recompute();
  dock.onIndexChanged();
  ai.onIndexChanged();
  if (workbench.currentView() === 'wiki') void wiki.renderView();
  if (workbench.currentView() === 'design') design.onIndexChanged();
  if (keep && state.model) {
    if (keep.container && state.model.get(keep.container)) state.container = keep.container;
    if (keep.selected && state.model.get(keep.selected)) state.selected = keep.selected;
    renderLevel(false);
    if (state.selected) sidebar.showNode(state.selected); else sidebar.clear();
  } else sidebar.clear();
}

/** Decompress and parse a stored index part (gzip JSON bytes from the main process); null when there is none. */
async function decodePart<T>(bytes: Uint8Array | null): Promise<T | null> {
  if (!bytes || !bytes.length) return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text()) as T;
}

let loadSeq = 0;
/** The findings and design report still loading for the shown graph (resolves when attached). */
let extraLoading: Promise<void> = Promise.resolve();
/** Below `minNodes` nodes the whole stored index is loaded at once (lazy loading would only add steps); tests lower it. */
const lazyCfg = { minNodes: 3000 };

/** The shown repository's stored index while it loads per folder: its outline, the chunks loaded so far, the ones being loaded. */
let lazy: { repo: string; seq: number; outline: CodeAtlasIndex; keys: string[]; loaded: Map<string, IndexChunk>; pending: Map<number, Promise<void>> } | null = null;

/** Load symbol chunks (by position in the outline's list) that are not loaded or loading yet. */
async function loadChunks(L: NonNullable<typeof lazy>, which: number[]): Promise<void> {
  const refs = L.outline.meta.chunks || [];
  await Promise.all(which.map((i) => {
    if (L.loaded.has(refs[i].key)) return Promise.resolve();
    let p = L.pending.get(i);
    if (!p) {
      p = (async () => { const c = await decodePart<IndexChunk>(await window.atlas.indexPart(L.repo, `chunk:${i}`)); if (c) L.loaded.set(refs[i].key, c); })();
      L.pending.set(i, p);
    }
    return p;
  }));
}

/** The chunk positions holding these node ids (the folder or file being looked at). */
function chunksFor(L: NonNullable<typeof lazy>, ids: (string | null | undefined)[]): number[] {
  const refs = L.outline.meta.chunks || [];
  const out = new Set<number>();
  for (const id of ids) {
    if (!id) continue;
    const file = fileOf({ id });
    // A folder: every chunk inside it; a file or symbol: its own chunk.
    refs.forEach((r, i) => { if (r.key === chunkOf(file, L.keys) || (r.key && (r.key === file || r.key.startsWith(file + '/')))) out.add(i); });
  }
  return [...out];
}

/** Drilling into a folder or file whose symbols are not loaded yet: load its chunk now and show it. */
async function ensureLoaded(id: string): Promise<void> {
  const L = lazy;
  if (!L || state.repo !== L.repo) return;
  const need = chunksFor(L, [id]).filter((i) => !L.loaded.has((L.outline.meta.chunks || [])[i].key));
  if (!need.length) return;
  progress.show('Loading this folder…');
  await loadChunks(L, need);
  progress.hide();
  if (lazy !== L || !state.base || state.base.meta.root !== L.outline.meta.root || !state.base.meta.outline) return;
  setIndex(withPrevious(mergeChunks(L.outline, L.loaded)), { keepView: true });
}

/** Keep the shown findings and design report on a newer graph of the same repository until its own arrive. Keeps the previous health report while reloading. */
function withPrevious(idx: CodeAtlasIndex): CodeAtlasIndex {
  const prev = state.base;
  if (prev && !prev.meta.partial && prev.meta.root === idx.meta.root && !(idx.findings || []).length && !idx.design) { idx.findings = prev.findings; idx.design = prev.design; idx.health = prev.health; }
  return idx;
}

/**
 * Load a repository's stored index lazily, per folder: the outline (folders, files and their relations) is drawn at
 * once; the symbols of the folder being looked at load next, then the other folders, then findings and the design
 * report. Drilling into a folder that is not loaded yet loads it first. A small index is loaded in one go.
 * Returns false when nothing is stored.
 * Attaches the stored health report.
 */
async function loadStored(repo: string, keepView: boolean): Promise<boolean> {
  const seq = ++loadSeq;
  const top = await decodePart<CodeAtlasIndex>(await window.atlas.indexPart(repo, 'outline'));
  if (!top || seq !== loadSeq || state.repo !== repo) return false;
  top.meta = top.meta || {};
  top.meta.root = top.meta.root || repo;
  /** Has a newer load or another repository taken over? */
  const stale = () => seq !== loadSeq || state.repo !== repo;
  /** Attach the findings and design report to a full graph and show it. Includes the health report. */
  const finish = async (full: CodeAtlasIndex, keep: boolean) => {
    const extra = full.meta.split ? await decodePart<{ findings?: CodeAtlasIndex['findings']; design?: CodeAtlasIndex['design']; health?: CodeAtlasIndex['health'] }>(await window.atlas.indexPart(repo, 'extra')) : null;
    if (stale()) return;
    setIndex(extra ? { ...full, findings: extra.findings || [], design: extra.design, health: extra.health, meta: { ...full.meta, split: undefined } } : withPrevious(full), { keepView: keep });
  };
  if (!top.meta.outline) {
    // Stored by an older version: one graph part.
    setIndex(withPrevious(top), { keepView });
    extraLoading = finish(top, true).catch(() => undefined);
    return true;
  }
  const refs = top.meta.chunks || [];
  const L = { repo, seq, outline: top, keys: refs.map((r) => r.key).sort((a, b) => b.length - a.length || a.localeCompare(b)), loaded: new Map<string, IndexChunk>(), pending: new Map<number, Promise<void>>() };
  lazy = L;
  const all = refs.map((_r, i) => i);
  if ((top.meta.counts ? top.meta.counts.nodes : 0) < lazyCfg.minNodes) {
    await loadChunks(L, all);
    if (stale()) return false;
    const full = mergeChunks(top, L.loaded);
    setIndex(withPrevious(full), { keepView });
    extraLoading = finish(full, true).catch(() => undefined);
    return true;
  }
  setIndex(withPrevious(mergeChunks(top, L.loaded)), { keepView });
  extraLoading = (async () => {
    const first = chunksFor(L, [state.selected, state.container]);
    if (first.length) {
      await loadChunks(L, first);
      if (stale()) return;
      setIndex(withPrevious(mergeChunks(top, L.loaded)), { keepView: true });
    }
    await loadChunks(L, all);
    if (stale()) return;
    await finish(mergeChunks(top, L.loaded), true);
  })().catch(() => undefined);
  return true;
}

/**
 * Open a repository and bring its index up to date without making the user wait: the stored index shows at once
 * (graph first, findings after); a first open shows the folders and files, then the graph, while indexing finishes.
 A first open offers the setup flow. Keeps the AI context files up to date when the setting is on. */
async function openRepo(repo: string, opts?: { incremental?: boolean; sync?: boolean }): Promise<void> {
  if (!repo) return;
  const keepView = state.repo === repo;
  state.repo = repo;
  state.workspace = null;
  progress.show(`Opening ${repo}…`);
  ($('#btnReindex') as HTMLButtonElement).disabled = true;
  const off = window.atlas.onProgress((p) => progress.show(p.message));
  let shownFull = keepView && !!state.base && !state.base.meta.partial;
  let shownFiles = shownFull;
  // Early views while indexing (only when nothing better is on screen).
  const offPartial = window.atlas.onIndexPartial((p) => {
    if (p.repo !== repo || state.repo !== repo || shownFull) return;
    if (p.stage === 'files' && shownFiles) return;
    shownFiles = true;
    setIndex(p.index, { keepView: p.stage === 'graph' });
    progress.show(p.stage === 'files' ? 'Showing folders and files — reading symbols and links…' : 'Showing the graph — checking rules and design…');
  });
  try {
    if (!shownFull && await loadStored(repo, false)) { shownFull = shownFiles = true; progress.show('Showing the stored index — checking for changes…'); }
    const res = await window.atlas.indexRepo(repo, { incremental: !!(opts && opts.incremental), sync: !!(opts && opts.sync) });
    if (res.changed || !shownFull || (state.base && state.base.meta.partial)) await loadStored(repo, true);
    await extraLoading; // the graph is already drawn and usable; findings and design attach meanwhile
    if (state.base && res.meta && res.meta.timings) { state.base.meta.timings = res.meta.timings; renderIndexLine(); }
    const c = res.meta && res.meta.counts;
    toast(res.changed ? (c ? `Indexed ${c.files} files · ${c.symbols} symbols` : 'Indexed') : 'Index is up to date');
  } catch (e) {
    toast((e as Error).message || String(e), 'error');
  } finally {
    off();
    offPartial();
    progress.hide();
    ($('#btnReindex') as HTMLButtonElement).disabled = !state.repo;
  }
  // a repository opened for the first time: offer the optional setup flow (docs, wiki, rules, tests)
  if (state.repo === repo && state.base && !(opts && (opts.incremental || opts.sync))) { setup.maybeOffer(); void keepAiContext(); }
}

/** Keep the AI context files (the Code Atlas section of AGENTS.md and the instruction files that exist) and the wiki brief (added when missing) up to date, when the setting is on. */
async function keepAiContext(): Promise<void> {
  const root = state.root;
  if (!root || String(root).startsWith('workspace:') || !state.settings || state.settings.aiContextAuto === false) return;
  try {
    // the wiki brief (openwiki/INSTRUCTIONS.md) is always there: added when missing, never over an existing one
    if (state.settings.wikiBrief !== 'plain') { const b = await window.atlas.wikiBrief(root); if (!b.exists) await window.atlas.wikiBriefWrite(root, 'create'); }
    const st = await window.atlas.aiContextStatus(root);
    if (!st.some((f) => f.state === 'missing' || f.state === 'outdated' || (f.file === 'AGENTS.md' && f.state === 'no-file'))) return;
    const r = (await window.atlas.aiContextWrite(root)).filter((x) => x.action !== 'unchanged');
    if (r.length) toast(i18n.t('Updated {files} (Code Atlas section)', { files: r.map((x) => x.file).join(', ') }));
  } catch { /* not writable */ }
}

/** Open a workspace graph. */
async function openWorkspace(name: string, sync?: boolean): Promise<void> {
  progress.show(`Opening workspace ${name}…`);
  const off = window.atlas.onProgress((p) => progress.show(p.message));
  try {
    const index = await window.atlas.openWorkspace(name, { sync });
    state.repo = null;
    setIndex(index);
    state.workspace = name;
    ai.onIndexChanged();
    renderIndexLine();
    toast(`Workspace ${name}: ${plural((index.meta.workspace && index.meta.workspace.projects || []).length, 'repo')}`);
  } catch (e) {
    toast((e as Error).message, 'error');
  } finally {
    off();
    progress.hide();
  }
}

/** Open the wiki's link command. */
const linkWorkspace = () => wiki.run('link');

/** Choose a folder and open it. */
async function chooseAndOpenRepo(): Promise<void> {
  const repo = await window.atlas.chooseRepo();
  if (repo) { state.base = null; void openRepo(repo); }
}

/** Load an index file chosen by the user. */
async function loadIndexFile(): Promise<void> {
  const res = await window.atlas.openIndexFile();
  if (!res) return;
  state.repo = null;
  state.workspace = null;
  setIndex(res.index);
}

/** Validate and add a proposal, and verify it against the standards when Settings ▸ Standards says so. */
function addProposal(data: unknown, source: string): LoadedProposal | null {
  const v = validate(data);
  if (v.errors.length && !(data && typeof data === 'object' && Array.isArray((data as { changes?: unknown }).changes))) {
    toast(`${source}: ${v.errors[0]}`, 'error');
    return null;
  }
  const p: LoadedProposal = normalize(data);
  p._validation = v;
  p._source = source;
  const i = state.proposals.findIndex((x) => x.id === p.id);
  if (i >= 0) state.proposals[i] = p; else state.proposals.push(p);
  verifyview.results.delete(p.id);
  // Settings ▸ Standards ▸ Proposals: verify on load (and accept what passes, when set).
  if (state.settings.proposalCheck !== 'off' && state.root) setTimeout(() => { void verifyview.verifyProposal(p, { quiet: true }).then((r) => { if (r && r.approved) toast(`"${short(p.title, 40)}": auto-approved ${plural(r.approved, 'change')} that meet your standards`); }); }, 0);
  return p;
}

/** Refresh the proposal picker, the Unload / Apply buttons and the Proposals view's title bar (count, actions). */
function refreshProposalSelect(): void {
  const sel = $('#proposalSelect') as HTMLSelectElement;
  sel.textContent = '';
  sel.appendChild(h('option', { value: '' }, state.proposals.length ? 'No proposal (code only)' : 'No proposal'));
  for (const p of state.proposals) sel.appendChild(h('option', { value: p.id, title: p.title }, short(p.title, 48)));
  if (state.proposals.length > 1) sel.appendChild(h('option', { value: '__all__' }, `All proposals (${state.proposals.length})`));
  sel.value = state.activeId;
  ($('#btnUnloadProposal') as HTMLButtonElement).hidden = !state.activeId || state.activeId === '__all__';
  ($('#btnApplyProposal') as HTMLButtonElement).disabled = !activeProposals().length;
  workbench.setViewBadge('proposals', state.proposals.length ? String(state.proposals.length) : '');
  workbench.refreshHeader();
}

/** Remove a loaded proposal (and everything it drew on the graph). */
function unloadProposal(id: string): void {
  state.proposals = state.proposals.filter((p) => p.id !== id);
  for (const k of Object.keys(state.review)) if (k.startsWith(id + '/')) delete state.review[k];
  if (state.activeId === id || (state.activeId === '__all__' && state.proposals.length < 2)) state.activeId = state.activeId === '__all__' && state.proposals.length ? state.proposals[0].id : '';
  refreshProposalSelect();
  recompute(true);
}

/** Make a proposal the active one and start its review at change 1 (while the Flow view is shown, only load it: the Plan stage's Review starts the walk). */
function activate(p: LoadedProposal): void {
  state.activeId = p.id;
  state.reviewKey = null;
  refreshProposalSelect();
  recompute(true);
  // loading starts the review at change 1 — except while the Flow view is shown: its Plan stage shows the proposal and Review starts the walk
  if (document.body.classList.contains('flow-on')) { sidebar.renderChanges(); renderReviewBar(); } else stepTo(0);
}

/** Load proposal files chosen by the user. */
async function loadProposals(): Promise<void> {
  let last: LoadedProposal | null = null;
  for (const f of await window.atlas.openProposalFiles()) {
    if (f.error) { toast(`${f.path}: ${f.error}`, 'error'); continue; }
    last = addProposal(f.data, f.path) || last;
  }
  if (!last) return;
  activate(last);
  const v = last._validation!;
  toast(`Loaded "${last.title}" — ${plural(last.changes.length, 'change')}${v.errors.length ? ` · ${v.errors.length} error(s)` : ''}${state.base ? '' : ' · open a repository to see it on the graph'}`);
}

/** Export the merged graph. */
async function exportMerged(): Promise<void> {
  if (!state.base || !state.overlay) return;
  const data = { ...state.overlay.index, review: state.review, warnings: state.overlay.warnings };
  const name = `${(state.base.meta && state.base.meta.name) || 'codeatlas'}-${state.activeId || 'index'}-merged.json`;
  const p = await window.atlas.saveJSON(name, data);
  if (p) toast(`Saved ${p}`);
}

/** Save a proposal with its review decisions. */
async function saveReviewedProposal(p: LoadedProposal): Promise<void> {
  const { _validation, _source, ...copy } = JSON.parse(JSON.stringify(p)) as LoadedProposal;
  for (const c of copy.changes) {
    const rv = state.review[`${p.id}/${c.id}`];
    if (rv) c.review = rv; else delete c.review;
  }
  if (copy.changes.length && copy.changes.every((c) => c.review === 'accepted')) copy.status = 'approved';
  const out = await window.atlas.saveJSON(`${p.id}.reviewed.json`, copy);
  if (out) toast(`Saved ${out}`);
}

// ------------------------------------------------------------ drag & drop

function setupDrop(): void {
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    void (async () => {
      let last: LoadedProposal | null = null;
      for (const file of Array.from(e.dataTransfer ? e.dataTransfer.files : [])) {
        if (!/\.json$/i.test(file.name)) continue;
        try {
          const data = JSON.parse(await file.text()) as { format?: string };
          if (data.format === INDEX_FORMAT) { state.repo = null; setIndex(data as CodeAtlasIndex); }
          else last = addProposal(data, file.name) || last;
        } catch (err) { toast(`${file.name}: ${(err as Error).message}`, 'error'); }
      }
      if (last) activate(last);
    })();
  });
}

// ------------------------------------------------------------ settings & theme

/** After the appearance changed (theme, accent, scheme, density, language): restyle the graph, the editor and the views. */
function afterAppearance(): void {
  graph.restyle();
  dock.retheme();
  if (state.model) renderLevel(true);
}

/** Fix every finding the Findings filters show (docs excluded), after confirmation. */
function fixShown(): void {
  const list = filterFindings((state.base && state.base.findings) || [], state.filters).filter((f) => f.category !== 'docs');
  if (!list.length) { toast('No findings to fix with the current filters'); return; }
  if (!window.confirm(`Ask the assistant to fix ${list.length} finding${list.length === 1 ? '' : 's'}${list.length > 40 ? ' (40 at a time)' : ''}? Edits can be reviewed and reverted.`)) return;
  ai.fixFindings(list, '');
}

/** Toggle light and dark themes (saved in the appearance). */
async function toggleTheme(): Promise<void> {
  const next = appearance.isDark() ? 'light' : 'dark';
  await appearance.update({ theme: next });
  state.settings = await window.atlas.getState().then((x) => x.settings);
}

/** Pick one of several values from a short list (a small choice dialog). */
async function pickAppearance(kind: 'theme' | 'accent' | 'density' | 'language'): Promise<void> {
  const a = appearance.get();
  const opts = kind === 'theme' ? [['light', i18n.t('Light')], ['dark', i18n.t('Dark')], ['system', i18n.t('System')]]
    : kind === 'density' ? [['comfortable', i18n.t('Comfortable')], ['compact', i18n.t('Compact')]]
      : kind === 'accent' ? ACCENTS.map((x) => [x.id, i18n.t(x.name)])
        : [['system', i18n.t('System')], ...i18n.LANGUAGES.map((l) => [l.code, l.native])];
  const title = kind === 'theme' ? i18n.t('Theme') : kind === 'density' ? i18n.t('Density') : kind === 'accent' ? i18n.t('Accent colour') : i18n.t('Display language');
  const cur = kind === 'theme' ? a.theme : kind === 'density' ? a.density : kind === 'accent' ? a.accent : a.language;
  const v = await commands.pick(title, opts.map(([value, label]) => ({ value, label, on: value === cur })));
  if (v == null) return;
  await appearance.update({ [kind]: v } as never);
}

/** Names of the settings form fields (including the Standards tab). Includes the index-ignore patterns. Includes the coverage and SARIF report paths. Includes the default depth of open graph boxes, the link limit and the views' scope. Includes the wiki brief and the wiki / behaviour docs sync. Includes AI context auto, how changes are made and Flow on chat. */
type SettingField = 'graphDepth' | 'graphLinkBudget' | 'viewScope' | 'rulesDir' | 'docsRules' | 'hideDotfiles' | 'hideGitIgnored' | 'hideOtherIgnored' | 'otherIgnoreFiles' | 'indexIgnore' | 'coverageFile' | 'sarifFiles' | 'docsSync' | 'wikiBrief' | 'wikiSync' | 'aiContextAuto' | 'proposalFlow' | 'flowOnChat' | 'docsAddMode' | 'standardsAfterAi' | 'proposalCheck' | 'testCommand' | 'editorCommand' | 'impactDepth' | 'workspaceMode' | 'autoSync' | 'terminalShell' | 'aiEngine' | 'aiProvider' | 'aiModel' | 'aiBaseUrl';

/** Open-source components, listed in Settings ▸ About (licenses). */
const CREDITS: [string, string, string][] = [
  ['ast-grep', 'MIT', 'structural code parsing and search'],
  ['Essentials rule set (CodeRabbit)', 'Apache-2.0', 'the security rule pack (CWE / OWASP Top 10:2025 tagged)'],
  ['Flare (AlgoNoRhythm)', 'MIT', 'the ideas of the Canvas, Wheel and Districts views and their lenses'],
  ['show-me (HumanLayer)', 'MIT', 'the idea of the compact change views: code shapes and tree diffs instead of prose'],
  ['OpenWiki', 'MIT', 'documentation wiki and workspaces'],
  ['pi coding agent', 'MIT', 'AI assistant runtime'],
  ['Cytoscape.js + dagre', 'MIT', 'graph drawing and layout'],
  ['xterm.js', 'MIT', 'terminal'],
  ['node-pty', 'MIT', 'pseudo-terminals'],
  ['Monaco Editor', 'MIT', 'code viewer'],
  ['Electron', 'MIT', 'desktop shell'],
];

const SETTINGS_TABS = ['appearance', 'indexing', 'standards', 'docs', 'ai', 'editor', 'about'];

/** Open the settings dialog, on a tab (indexing, standards, docs, AI, editor, about). Includes Shown but not indexed and Auto documentation rules. Loads and saves the coverage and SARIF report paths. Saving applies the default depth of open boxes, the link limit and the views' scope to the graph. Renders the Appearance tab (first). Loads and saves the wiki brief and wiki sync settings. Loads and saves AI context auto, how changes are made and Flow on chat. */
async function openSettings(tab?: string): Promise<void> {
  const dlg = $('#settingsDialog') as HTMLDialogElement;
  const form = dlg.querySelector('form')!;
  const field = (k: SettingField) => form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement;
  const s = state.settings as AppSettings;
  const st = await window.atlas.getState();

  // tabs
  const show = (t: string) => {
    const id = SETTINGS_TABS.includes(t) ? t : 'indexing';
    for (const b of dlg.querySelectorAll<HTMLElement>('.set-tabs button')) { b.classList.toggle('on', b.dataset.tab === id); b.setAttribute('aria-selected', String(b.dataset.tab === id)); }
    for (const p of dlg.querySelectorAll<HTMLElement>('.set-pane')) p.hidden = p.dataset.pane !== id;
    layoutStore.save({ settingsTab: id });
  };
  for (const b of dlg.querySelectorAll<HTMLElement>('.set-tabs button')) b.onclick = () => show(b.dataset.tab || 'indexing');
  appearance.renderPane($('#appearancePane'));
  show(typeof tab === 'string' ? tab : layoutStore.get().settingsTab || 'indexing');

  // AI provider list
  const prov = field('aiProvider') as HTMLSelectElement;
  prov.textContent = '';
  prov.appendChild(h('option', { value: '' }, 'Use the configuration already on this computer'));
  for (const p of st.providers) prov.appendChild(h('option', { value: p.id }, p.label));
  for (const k of ['rulesDir', 'docsRules', 'docsSync', 'wikiBrief', 'wikiSync', 'proposalFlow', 'docsAddMode', 'standardsAfterAi', 'proposalCheck', 'testCommand', 'editorCommand', 'impactDepth', 'graphDepth', 'graphLinkBudget', 'viewScope', 'workspaceMode', 'terminalShell', 'otherIgnoreFiles', 'indexIgnore', 'coverageFile', 'sarifFiles', 'aiEngine', 'aiProvider', 'aiModel', 'aiBaseUrl'] as SettingField[]) field(k).value = s[k] == null ? '' : String(s[k]);
  for (const k of ['hideDotfiles', 'hideGitIgnored', 'hideOtherIgnored'] as const) (field(k) as HTMLInputElement).checked = !!s[k];
  (field('aiContextAuto') as HTMLInputElement).checked = s.aiContextAuto !== false;
  (field('flowOnChat') as HTMLInputElement).checked = s.flowOnChat !== false;
  (field('autoSync') as HTMLInputElement).checked = !!s.autoSync;
  const tokenInput = form.elements.namedItem('aiToken') as HTMLInputElement;
  tokenInput.value = '';
  let clearToken = false;
  const tokenState = () => {
    const p = st.providers.find((x) => x.id === prov.value);
    $('#aiTokenState').textContent = !st.secureStorage ? 'Secure storage is unavailable here, so a token cannot be saved. Use the configuration already on this computer instead.'
      : clearToken ? 'The token will be removed when you save.'
        : st.aiTokenSet ? `A token is saved (encrypted). Leave this empty to keep it.${p && p.keyEnv ? ` Sent only to the AI tools, as ${p.keyEnv}.` : ''}`
          : p && p.keyEnv ? `Sent only to the AI tools, as ${p.keyEnv}.` : p && p.note ? `No token needed: ${p.note}.` : '';
    ($('#aiTokenClear') as HTMLButtonElement).hidden = !st.aiTokenSet || clearToken;
  };
  prov.onchange = tokenState;
  // Engine: a local CLI with its own login, or the built-in agent with a provider and token.
  const eng = field('aiEngine') as HTMLSelectElement;
  if (!eng.value) eng.value = 'pi';
  let engines: Awaited<ReturnType<typeof window.atlas.aiEngines>> = [];
  const engineState = () => {
    for (const r of dlg.querySelectorAll<HTMLElement>('.api-only')) r.hidden = eng.value !== 'pi';
    const info = engines.find((x) => x.id === eng.value);
    const box = $('#aiEngineState');
    box.textContent = !info ? '' : eng.value === 'pi' ? info.detail : `${info.installed ? '✓ ' + info.detail : '✗ ' + info.detail} ${info.login}`;
    box.classList.toggle('warn', !!info && !info.installed);
  };
  /** Suggest the models the chosen engine listed the last time it ran. */
  const modelHints = async () => { const dl = document.getElementById('aiModelList'); if (!dl) return; dl.textContent = ''; try { for (const m of await window.atlas.aiKnownModels(eng.value)) dl.appendChild(h('option', { value: m.id }, m.label)); } catch { /* none yet */ } };
  eng.addEventListener('change', () => { engineState(); void modelHints(); });
  void modelHints();
  engineState();
  void window.atlas.aiEngines().then((list) => {
    engines = list;
    for (const o of eng.options) { const i = list.find((x) => x.id === o.value); if (i && o.value !== 'pi' && o.value !== 'pi-cli') o.dataset.desc = `${i.installed ? 'Installed' : 'Not installed'} — ${o.dataset.desc || ''}`.replace(/ — $/, ''); }
    engineState();
  }).catch(() => undefined);
  ($('#aiTokenClear') as HTMLButtonElement).onclick = (e) => { e.preventDefault(); clearToken = true; tokenState(); };
  tokenState();

  // About
  const about = $('#aboutBox');
  about.textContent = '';
  about.appendChild(h('dl',
    h('dt', 'Version'), h('dd', `Code Atlas ${st.version}`),
    h('dt', 'Languages'), h('dd', `${st.about.languages.length} supported${st.about.unavailable ? ` (${st.about.unavailable} unavailable on this system)` : ''}`),
    h('dt', 'Index cache'), h('dd.mono', st.about.cacheDir),
    h('dt', 'Settings folder'), h('dd.mono', st.about.dataDir),
    h('dt', 'Platform'), h('dd', st.platform)));
  about.appendChild(h('h4', 'Open-source components'));
  about.appendChild(h('table', ...CREDITS.map(([n, l, w]) => h('tr', h('td', n), h('td.muted', w), h('td.muted', l)))));

  dlg.returnValue = '';
  dlg.showModal();
  dlg.onclose = () => {
    if (dlg.returnValue !== 'save') return;
    void (async () => {
      state.settings = await window.atlas.setSettings({
        rulesDir: field('rulesDir').value.trim(),
        docsRules: field('docsRules').value as AppSettings['docsRules'],
        docsSync: field('docsSync').value as AppSettings['docsSync'],
        wikiBrief: (field('wikiBrief').value || 'behaviour') as AppSettings['wikiBrief'],
        wikiSync: (field('wikiSync').value || 'notify') as AppSettings['wikiSync'],
        docsAddMode: field('docsAddMode').value as AppSettings['docsAddMode'],
        standardsAfterAi: (field('standardsAfterAi').value || 'ask') as AppSettings['standardsAfterAi'],
        proposalCheck: (field('proposalCheck').value || 'verify') as AppSettings['proposalCheck'],
        hideDotfiles: (field('hideDotfiles') as HTMLInputElement).checked,
        aiContextAuto: (field('aiContextAuto') as HTMLInputElement).checked,
        flowOnChat: (field('flowOnChat') as HTMLInputElement).checked,
        proposalFlow: (field('proposalFlow').value || 'plan-first') as AppSettings['proposalFlow'],
        hideGitIgnored: (field('hideGitIgnored') as HTMLInputElement).checked,
        hideOtherIgnored: (field('hideOtherIgnored') as HTMLInputElement).checked,
        otherIgnoreFiles: field('otherIgnoreFiles').value.trim(),
        indexIgnore: field('indexIgnore').value.trim(),
        coverageFile: field('coverageFile').value.trim(),
        sarifFiles: field('sarifFiles').value.trim(),
        testCommand: field('testCommand').value.trim(),
        editorCommand: field('editorCommand').value.trim(),
        impactDepth: Math.max(1, Math.min(8, parseInt(field('impactDepth').value, 10) || 3)),
        graphDepth: Math.max(0, Math.min(3, parseInt(field('graphDepth').value, 10) || 0)),
        graphLinkBudget: Math.max(0, Math.min(5000, parseInt(field('graphLinkBudget').value, 10) || 0)),
        viewScope: field('viewScope').value === 'full' ? 'full' : 'level',
        workspaceMode: field('workspaceMode').value as AppSettings['workspaceMode'],
        autoSync: (field('autoSync') as HTMLInputElement).checked,
        aiEngine: (field('aiEngine').value || 'pi') as AppSettings['aiEngine'],
        aiProvider: field('aiProvider').value,
        aiModel: field('aiModel').value.trim(),
        aiBaseUrl: field('aiBaseUrl').value.trim(),
        terminalShell: field('terminalShell').value.trim(),
      });
      state.impactDepth = state.settings.impactDepth || 3;
      setInnerDepth(state.settings.graphDepth ?? 1);
      patterns.refreshAsk();
      ai.onSettingsChanged();
      try {
        if (tokenInput.value.trim()) await window.atlas.setAiToken(tokenInput.value.trim());
        else if (clearToken) await window.atlas.setAiToken('');
      } catch (err) { toast((err as Error).message, 'error'); }
      tokenInput.value = '';
      toast('Settings saved — re-index to apply indexing options');
    })();
  };
}

/** Show the help dialog. */
function showHelp(): void {
  $('#helpExample').textContent = JSON.stringify({
    format: 'codeatlas.proposal/v1', id: 'add-free-shipping', title: 'Free shipping over $50', status: 'draft',
    plan: { summary: 'Waive shipping when the cart total exceeds $50.', motivation: '…', approach: '…', steps: [{ id: 's1', title: 'Add threshold helper', changes: ['c1', 'c2'] }], risks: ['…'], testing: ['…'] },
    changes: [
      { id: 'c1', op: 'add_node', step: 's1', node: { id: 'web/lib/pricing.ts::qualifiesForFreeShipping', kind: 'function', signature: 'export function qualifiesForFreeShipping(total: number): boolean' }, rationale: 'pure helper, unit tested' },
      { id: 'c2', op: 'add_edge', edge: { from: 'web/lib/pricing.ts::quote', to: 'web/lib/pricing.ts::qualifiesForFreeShipping', relation: 'calls' }, rationale: 'quote() decides shipping' },
    ],
  }, null, 2);
  ($('#helpDialog') as HTMLDialogElement).showModal();
}

/** Render the empty state with recent repositories and workspaces. */
function renderEmptyState(recent: string[], workspaces: { name: string; repos: string[] }[]): void {
  for (const box of [$('#recentList'), $('#sideRecent')]) {
    box.textContent = '';
    if (workspaces.length) {
      box.appendChild(h('h3', 'Workspaces'));
      for (const w of workspaces) box.appendChild(h('a', { title: w.repos.join('\n'), onclick: () => { void openWorkspace(w.name); } }, `${w.name} · ${plural(w.repos.length, 'repo')}`));
    }
    if (recent.length) {
      box.appendChild(h('h3', 'Recent'));
      for (const r of recent) box.appendChild(h('a', { title: r, onclick: () => { state.base = null; void openRepo(r); } }, r.split(/[\\/]/).slice(-2).join('/')));
    }
    if (!recent.length && !workspaces.length) box.appendChild(h('p.muted.small', 'Nothing yet — open a repository.'));
  }
}

// ------------------------------------------------------------ commands & keybindings

function goUp(): void { if (state.container && state.model) openContainer(state.model.get(state.container)!.parent || ''); }

/** Change a setting and show a note. */
async function setSetting(patch: Partial<AppSettings>, note: string): Promise<void> {
  state.settings = await window.atlas.setSettings(patch);
  toast(note);
}

/** Register every command of the palette (graph, findings and rules, design, docs, file and git commands, Propose / Agent, Apply and Verify Proposal, standards check, views, settings). Includes the center views (View: Graph / Canvas / Wheel / Districts, Mod+Shift+1…4), lenses (Mod+Shift+K), the scope toggle and Show / Hide Name-Only Links. Docs Rules: Auto as well. Includes Expand / Collapse Selected Box (Mod+Alt+E), Collapse All Boxes and Reset Boxes to the Default Depth. Includes Discover Rules and Limits (Mod+Alt+R). Includes Baseline Current Findings and Toggle Show Baselined. Includes Show Files (Mod+Shift+E), the project menu and Toggle Editor Panel. Includes Go Back / Forward, Clear Impact, Show Tests and Describe Test Cases. Includes Set Up Repository and Write Tests with AI. Includes Run Tests with AI, Discover Tests, Suggest Test Scenarios and Describe a Test. Includes the Appearance commands (theme, accent, density, colour scheme) and Change Display Language. Includes the behaviour docs, wiki brief and AI context commands. Includes Load Proposal and View: Flow. Includes Show Proposal Intent (no code). */
function registerCommands(): void {
  const has = () => !!state.model;
  const repo = () => !!state.repo;
  const C = (id: string, category: string, title: string, run: () => unknown, keys?: string, extra?: Partial<commands.Command>): commands.Command => ({ id, category, title, run, keys, ...extra });
  const layouts: [string, string][] = [['auto', 'Auto'], ['layered', 'Layered'], ['grid', 'Grid'], ['concentric', 'Concentric'], ['circle', 'Circle']];
  commands.register([
    C('palette', 'View', 'Show All Commands', () => commands.openPalette(), 'Mod+Shift+P', { keywords: 'command palette' }),
    C('shortcuts', 'Preferences', 'Keyboard Shortcuts', () => commands.openShortcuts(async (k) => { state.settings = await window.atlas.setSettings({ keybindings: k }); }), 'Mod+Alt+K', { keywords: 'keybindings keys' }),
    C('settings', 'Preferences', 'Open Settings', () => openSettings(), 'Mod+,'),
    C('toggleTheme', 'Preferences', 'Toggle Light / Dark Theme', toggleTheme, 'Mod+Shift+L'),
    C('appearance.theme', 'Preferences', 'Appearance: Theme (Light / Dark / System)…', () => pickAppearance('theme'), undefined, { keywords: 'dark light system mode colour color' }),
    C('appearance.accent', 'Preferences', 'Appearance: Accent Colour…', () => pickAppearance('accent'), undefined, { keywords: 'theme color colour graphite blue teal green orange rose indigo' }),
    C('appearance.density', 'Preferences', 'Appearance: Density…', () => pickAppearance('density'), undefined, { keywords: 'compact comfortable spacing rows' }),
    C('appearance.scheme', 'Preferences', 'Appearance: Import Colour Scheme…', () => appearance.importScheme(), undefined, { keywords: 'theme colours colors graph kinds relations proposal upload json' }),
    C('appearance.open', 'Preferences', 'Appearance Settings', () => openSettings('appearance'), undefined, { keywords: 'theme colour color accent density language' }),
    C('language', 'Preferences', 'Change Display Language…', () => pickAppearance('language'), undefined, { keywords: 'language locale translate i18n español 中文 हिन्दी العربية français português русский 日本語 deutsch 한국어 indonesia türkçe' }),
    C('search', 'Go', 'Go to Symbol, File or Route…', () => search.focus(), 'Mod+P, Mod+K, /', { keywords: 'search find quick open' }),
    C('up', 'Go', 'Up One Level', goUp, 'Backspace', { when: has }),
    C('home', 'Go', 'Top Level (Home)', () => openContainer(''), 'Alt+Home', { when: has }),
    C('fit', 'Graph', 'Fit Graph to Window', () => graph.fit(), 'Mod+0', { when: has }),
    C('view.reset', 'Graph', 'Reset Graph View', resetView, 'Mod+Alt+0', { when: has, keywords: 'fit zoom clear home' }),
    C('search.describe', 'Go', 'Find Code by Description…', () => patterns.focusAsk(), 'Mod+Alt+F', { keywords: 'search english describe natural language ask query rule pattern' }),
    C('design.show', 'Design', 'Show Design View', () => workbench.showView('design'), 'Mod+Alt+G', { keywords: 'architecture health cycles layers coupling patterns smells' }),
    ...(['off', 'instability', 'layers', 'cycles', 'hotspots', 'patterns'] as design.Overlay[]).map((o) => C(`design.overlay.${o}`, 'Design', `Design Overlay: ${o === 'off' ? 'Off' : o === 'instability' ? 'Coupling (instability)' : o[0].toUpperCase() + o.slice(1)}`, () => { design.setOverlay(o); if (o !== 'off') toast(`Design overlay: ${o}`); }, undefined, { when: has })),
    C('design.explain', 'Design', 'Explain Design of Selection', () => ai.explainDesign(state.selected || state.container || null), undefined, { when: has, keywords: 'architecture explain ai' }),
    C('design.refactor', 'Design', 'Suggest Refactoring for Selection', () => ai.suggestRefactoring(state.selected || state.container || null), undefined, { when: has, keywords: 'refactor improve design ai proposal' }),
    C('design.adr', 'Design', 'Draft ADR for Selection', () => ai.draftAdr(state.selected || state.container || null), undefined, { when: has, keywords: 'architecture decision record ai' }),
    C('design.config', 'Design', 'Suggest design.yml from the Structure…', () => { workbench.showView('design'); void design.createConfig(); }, undefined, { when: has, keywords: 'layers architecture rules create' }),
    C('design.showConfig', 'Design', 'Show Design Config (design.yml)', () => { workbench.showView('design'); design.showSub('config'); }, undefined, { when: has, keywords: 'layers thresholds limits defaults project design.yml' }),
    C('design.generate', 'Design', 'Generate design.yml with AI…', () => { workbench.showView('design'); void design.generateDesign(); }, undefined, { when: has, keywords: 'layers architecture ai describe' }),
    C('file.save', 'File', 'Save File', () => { void dock.saveFile(); }, 'Mod+S', { when: () => !!state.root, keywords: 'save write editor' }),
    C('file.saveAll', 'File', 'Save All Files', () => { void dock.saveAll(); }, 'Mod+Alt+S', { when: () => !!state.root, keywords: 'save all editor' }),
    C('file.revert', 'File', 'Revert File (discard unsaved changes)', () => { void dock.revertFile(); }, undefined, { when: () => !!state.root, keywords: 'discard undo editor' }),
    C('file.readOnly', 'File', 'Toggle Read-only Editor', () => { const b = document.getElementById('fileReadOnly'); if (b) b.click(); }, undefined, { when: () => !!state.root }),
    C('findings.fixTogether', 'Findings', 'Fix Selected Findings Together', () => findings.fixTogether(), 'Mod+Alt+X', { when: has, keywords: 'fix findings ai selection together batch' }),
    C('findings.fixOneByOne', 'Findings', 'Fix Selected Findings One by One', () => findings.fixOneByOne(), 'Mod+Alt+Shift+X', { when: has, keywords: 'fix findings ai queue sequence one' }),
    C('findings.selectAll', 'Findings', 'Select All Shown Findings', () => { workbench.showView('findings'); findings.selectAllShown(); }, undefined, { when: has, keywords: 'select findings' }),
    C('findings.clearSelection', 'Findings', 'Clear Findings Selection', () => findings.clearSelection(), undefined, { when: has }),
    C('findings.stopQueue', 'Findings', 'Stop Fix Queue', () => ai.stopQueue(), undefined, { when: () => ai.queueRunning() }),
    C('rules.show', 'Findings', 'Show Project Rules', () => { workbench.showView('findings'); findings.showSub('rules'); }, 'Mod+Alt+Y', { when: has, keywords: 'rules default project override disable structural yaml' }),
    C('rules.discover', 'Findings', 'Discover Rules and Limits…', () => { workbench.showView('findings'); findings.showSub('rules'); rulesView.showSuggested(); }, 'Mod+Alt+R', { when: has, keywords: 'suggest calibrate thresholds conventions standards cwe owasp iso health limits' }),
    C('findings.baseline', 'Findings', 'Baseline Current Findings (Show Only New Ones)', () => { void baselineAll(); }, undefined, { when: has, keywords: 'baseline new code only clean as you code legacy hide existing' }),
    C('findings.showBaselined', 'Findings', 'Toggle Show Baselined and Dismissed Findings', () => { state.filters.showBaselined = !state.filters.showBaselined; renderLevel(true); toast(state.filters.showBaselined ? 'Showing baselined and dismissed findings' : 'Hiding baselined and dismissed findings'); }, undefined, { when: has, keywords: 'baseline dismissed not useful hidden' }),
    C('rules.new', 'Findings', 'New Project Rule…', () => { workbench.showView('findings'); findings.showSub('rules'); void rulesView.edit(null); }, undefined, { when: has, keywords: 'rule create yaml' }),
    C('findings.fixShown', 'Findings', 'Fix Shown Findings with AI…', () => fixShown(), undefined, { when: has, keywords: 'fix findings ai rules design smells' }),
    C('findings.fixSelection', 'Findings', 'Fix Findings of Selection with AI', () => { const id = state.selected || state.container || ''; const list = ((state.base && state.base.findings) || []).filter((f) => f.category !== 'docs' && (!id || f.node === id || (f.node || '').startsWith(id + '/') || (f.node || '').startsWith(id + '::'))); if (!list.length) { toast('No findings to fix here'); return; } ai.fixFindings(filterFindings(list, state.filters), id); }, undefined, { when: has, keywords: 'fix findings ai' }),
    C('docs.add', 'Documentation', 'Document Selected Symbol', () => { if (state.selected) ai.addDocs(state.selected); else toast('Select a symbol, file or folder first'); }, 'Mod+Alt+D', { when: has, keywords: 'docs documentation docstring add write' }),
    C('docs.missing', 'Documentation', 'Document Missing Under Selection', () => { const id = state.selected || state.container || ''; const docs = ((state.base && state.base.findings) || []).filter((f) => f.category === 'docs' && (!id || (f.node || '').startsWith(id))); if (!docs.length) { toast('Nothing undocumented here'); return; } ai.documentMissing(id, docs); }, undefined, { when: has, keywords: 'docs documentation missing' }),
    C('docs.all', 'Documentation', 'Document Everything Missing…', () => { void ai.documentEverything(); }, undefined, { when: has, keywords: 'docs documentation all folders files symbols' }),
    C('docs.behaviour', 'Documentation', 'Write Behaviour Docs with AI', () => { workbench.showView('wiki'); wiki.showSub('wiki'); void ai.writeBehaviourDocs(); }, undefined, { when: repo, keywords: 'business logic terms domains c4 diagram ears requirements app flows use cases cockburn wiki' }),
    C('docs.behaviourShow', 'Documentation', 'Show Behaviour Docs', () => { workbench.showView('wiki'); wiki.showSub('wiki'); }, undefined, { when: repo, keywords: 'business terms c4 ears app flows checklist' }),
    C('docs.brief', 'Documentation', 'Create Wiki Brief (INSTRUCTIONS.md)', () => { workbench.showView('wiki'); void wiki.createBrief(); }, undefined, { when: repo, keywords: 'wiki instructions brief scope' }),
    C('docs.aiContext', 'Documentation', 'Update AI Context Files (AGENTS.md)', () => { void wiki.writeAiContext(); }, undefined, { when: repo, keywords: 'agents claude gemini copilot instructions ai setup context' }),
    C('docs.check', 'Documentation', 'Check Docs for Uncommitted Changes', () => { void ai.checkUncommitted(); }, undefined, { when: has, keywords: 'docs drift stale changes' }),
    C('standards.check', 'Findings', 'Check Uncommitted Changes Against Standards', () => { void ai.checkStandardsNow(); }, 'Mod+Alt+C', { when: has, keywords: 'standards rules lint design verify changes' }),
    C('hover.toggle', 'Graph', 'Toggle Hover Cards', () => { hover.setEnabled(!hover.enabled()); toast(`Hover cards ${hover.enabled() ? 'on' : 'off'}`); }),
    ...layouts.map(([v, t]) => C(`layout.${v}`, 'Graph', `Layout: ${t}`, () => { state.layout = v; ($('#layout') as HTMLSelectElement).value = v; renderLevel(false); }, undefined, { when: has })),
    C('graph.tests', 'Graph', 'Toggle Show Tests', () => { const cb = $('#showTests') as HTMLInputElement; cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); }, 'Mod+Alt+T', { when: has }),
    C('graph.box', 'Graph', 'Expand / Collapse Selected Box', () => { if (state.selected) toggleBox(state.selected); else toast('Select a box first'); }, 'Mod+Alt+E', { when: has, keywords: 'open close expand collapse inner contents children inline' }),
    C('graph.collapseAll', 'Graph', 'Collapse All Boxes', () => { setInnerDepth(0); }, undefined, { when: has, keywords: 'close boxes inner contents' }),
    C('graph.boxesDefault', 'Graph', 'Reset Boxes to the Default Depth', () => { setInnerDepth(state.settings.graphDepth ?? 1); }, undefined, { when: has, keywords: 'open boxes inner contents default depth' }),
    ...views.VIEWS.map(([v, t], i) => C(`center.${v}`, 'View', `View: ${t}`, () => views.setView(v), `Mod+Shift+${i + 1}`, { when: has, keywords: 'view canvas wheel districts treemap graph files dependencies' })),
    C('setup.open', 'Project', 'Set Up Repository… (docs, wiki, rules, tests)', () => setup.open(), undefined, { when: has, keywords: 'setup onboarding configure repository docs wiki rules tests coverage' }),
    C('tests.write', 'Tests', 'Write Tests with AI (untested code)', () => ai.writeTests([], 'the project', { setup: !!state.base && !state.base.nodes.some((n) => n.test && n.kind === 'file') }), undefined, { when: has, keywords: 'tests write add coverage business logic' }),
    C('tests.run', 'Tests', 'Run Tests with AI (what my changes affect)', () => tests.runWithAi('changes'), undefined, { when: has, keywords: 'run tests ai affected changes failures' }),
    C('tests.runAll', 'Tests', 'Run All Tests with AI', () => tests.runWithAi('all'), undefined, { when: has, keywords: 'run tests all ai' }),
    C('tests.discover', 'Tests', 'Discover Tests (suggested scenarios)', () => tests.showSuggested(), undefined, { when: has, keywords: 'discover suggest test cases scenarios missing requirements' }),
    C('tests.suggestAi', 'Tests', 'Suggest Test Scenarios with AI', () => { tests.showSuggested(); void tests.suggestAi(); }, undefined, { when: has, keywords: 'suggest test scenarios ai' }),
    C('tests.describe', 'Tests', 'Describe a Test to Write…', () => { tests.showSuggested(); setTimeout(() => (document.getElementById('testsDescribe') as HTMLTextAreaElement | null)?.focus(), 400); }, undefined, { when: has, keywords: 'describe test write plain words' }),
    C('view.tests', 'View', 'Show Tests', () => workbench.showView('tests'), undefined, { keywords: 'tests coverage quality test cases layers modules' }),
    C('tests.document', 'Tests', 'Describe Test Cases with AI', () => { workbench.showView('tests'); document.querySelector<HTMLElement>('.t-doc-all')?.click(); }, undefined, { when: has, keywords: 'tests docs describe document' }),
    C('nav.back', 'Graph', 'Go Back', () => goNav(-1), 'Mod+Alt+ArrowLeft', { when: has, keywords: 'back previous history navigate' }),
    C('nav.forward', 'Graph', 'Go Forward', () => goNav(1), 'Mod+Alt+ArrowRight', { when: has, keywords: 'forward next history navigate' }),
    C('graph.clearHeat', 'Graph', 'Clear Impact and Highlights', () => clearHeat(), undefined, { when: has, keywords: 'impact heat highlight clear' }),
    C('center.next', 'View', 'View: Next View', () => views.nextView(), undefined, { when: has, keywords: 'switch view canvas wheel districts graph' }),
    C('center.lens', 'View', 'Lens: Choose…', () => { const sel = document.getElementById('lensSelect') as HTMLSelectElement | null; if (sel) { sel.focus(); sel.showPicker?.(); } }, 'Mod+Shift+K', { when: has, keywords: 'lens colour hotspots activity churn risk coverage instability cycles findings docs' }),
    ...lens.LENSES.map(([v, t]) => C(`center.lens.${v}`, 'View', `Lens: ${t}`, () => views.setLens(v), undefined, { when: has, keywords: 'lens colour recolour' })),
    C('graph.nameOnly', 'Graph', 'Show / Hide Name-Only Links Over the Limit', () => { showNameOnly = !showNameOnly; renderLevel(true); toast(showNameOnly ? 'Name-only links shown' : `Name-only links hidden when a level has more than ${state.settings.graphLinkBudget ?? 150} links`); }, undefined, { when: has, keywords: 'ambiguous name only links hairball limit budget' }),
    C('center.scope', 'View', 'View: Toggle Scope (Level by Level / Full Repository)', () => { void setScope(state.settings.viewScope === 'full' ? 'level' : 'full'); }, undefined, { when: has, keywords: 'scope full repository level breadcrumb all files' }),
    C('graph.links', 'Graph', 'Toggle Strongest / All Links', () => { const sel = $('#linksMode') as HTMLSelectElement; sel.value = sel.value === 'all' ? 'strongest' : 'all'; sel.dispatchEvent(new Event('change')); }, 'Mod+Alt+L', { when: has }),
    C('impact', 'Graph', 'Impact Analysis of Selected Node', () => state.selected && sidebar.runImpact([state.selected], state.model!.get(state.selected)!.name), 'Mod+Alt+I', { when: () => !!state.selected }),
    C('openRepo', 'Project', 'Open Repository or Folder…', chooseAndOpenRepo, 'Mod+O'),
    C('reindex', 'Project', 'Re-index', () => state.repo && openRepo(state.repo, { incremental: true }), 'Mod+R', { when: repo }),
    C('sync', 'Project', 'Sync Index (rebuild if changed)', () => state.repo && openRepo(state.repo, { sync: true }), 'Mod+Shift+S', { when: repo }),
    C('loadIndex', 'Project', 'Load Index File…', loadIndexFile),
    C('loadProposal', 'Proposals', 'Load Proposal…', loadProposals, 'Mod+Alt+O'),
    C('unloadProposal', 'Proposals', 'Unload Active Proposal', () => state.activeId && unloadProposal(state.activeId), undefined, { when: () => !!state.activeId && state.activeId !== '__all__' }),
    C('togglePlan', 'Proposals', 'Toggle Plan Document', () => plan.toggle(), 'Mod+Alt+P'),
    C('proposal.intent', 'Proposals', 'Show Proposal Intent (no code)', () => { const p = activeProposals()[0]; if (p) { dock.select('ai'); ai.showIntent(p); } }, undefined, { when: () => activeProposals().length > 0, keywords: 'schema intent symbol file action impact state proposal-only' }),
    C('review.next', 'Review', 'Next Change', () => stepBy(1), 'Alt+ArrowRight, ]', { when: () => reviewList().length > 0, keywords: 'proposal step forward' }),
    C('review.prev', 'Review', 'Previous Change', () => stepBy(-1), 'Alt+ArrowLeft, [', { when: () => reviewList().length > 0, keywords: 'proposal step back' }),
    C('review.first', 'Review', 'First Change', () => stepTo(0), 'Alt+Shift+ArrowLeft', { when: () => reviewList().length > 0 }),
    C('review.last', 'Review', 'Last Change', () => stepTo(reviewList().length - 1), 'Alt+Shift+ArrowRight', { when: () => reviewList().length > 0 }),
    C('review.accept', 'Review', 'Accept Change and Go to Next', () => decide('accepted'), 'A', { when: () => reviewList().length > 0 }),
    C('review.reject', 'Review', 'Reject Change and Go to Next', () => decide('rejected'), 'X', { when: () => reviewList().length > 0 }),
    C('review.exit', 'Review', 'Exit Review Mode', exitReview, undefined, { when: () => state.reviewIndex >= 0 }),
    C('exportMerged', 'Proposals', 'Export Merged View (JSON)…', exportMerged, 'Mod+E', { when: has }),
    C('view.explorer', 'View', 'Show Files (explorer)', () => workbench.showView('explorer'), 'Mod+Shift+E', { keywords: 'explorer files tree browse' }),
    C('project.menu', 'Project', 'Project: Open Project Menu', () => toggleProjectMenu(true), undefined, { keywords: 'project recent workspaces repository switch' }),
    C('view.graph', 'View', 'Show Graph Filters', () => workbench.toggleView('graph'), 'Mod+Alt+2'),
    C('view.findings', 'View', 'Show Findings', () => workbench.toggleView('findings'), 'Mod+Alt+3'),
    C('view.proposals', 'View', 'Show Proposals', () => workbench.toggleView('proposals'), 'Mod+Alt+4'),
    ...(['files', 'patterns', 'ai', 'inspector'] as const).flatMap((t) => (['center', 'bottom', 'right'] as const).map((a) => C(`move.${t}.${a}`, 'View', `Move ${{ files: 'Files', patterns: 'Code Search', ai: 'AI', inspector: 'Inspector' }[t]} to ${{ center: 'Center', bottom: 'Bottom Panel', right: 'Right Panel' }[a]}`, () => { if (a === 'bottom') dock.toggle(true); else if (a === 'right') workbench.showRight(true); dock.moveTab(t, a); }, undefined, { keywords: 'panel area place layout' }))),
    C('view.wiki', 'View', 'Show Docs Wiki', () => workbench.toggleView('wiki'), 'Mod+Alt+5'),
    C('view.scm', 'View', 'Show Source Control', () => workbench.toggleView('scm'), 'Mod+Alt+6', { keywords: 'git changes commit stage' }),
    C('git.commit', 'Git', 'Git: Commit', () => { workbench.showView('scm'); void scm.commit(); }, undefined, { when: repo, keywords: 'commit save changes' }),
    C('git.stage', 'Git', 'Git: Stage File', () => { void scm.stageCurrent(); }, undefined, { when: repo, keywords: 'add stage' }),
    C('git.unstage', 'Git', 'Git: Unstage File', () => { void scm.unstageCurrent(); }, undefined, { when: repo }),
    C('git.discard', 'Git', 'Git: Discard File Changes', () => { void scm.discardCurrent(); }, undefined, { when: repo, keywords: 'revert restore checkout' }),
    C('git.switch', 'Git', 'Git: Switch Branch…', () => { void scm.switchBranch(); }, undefined, { when: repo, keywords: 'checkout branch' }),
    C('git.branch', 'Git', 'Git: Create Branch…', () => { void scm.createBranch(); }, undefined, { when: repo, keywords: 'new branch' }),
    C('git.pull', 'Git', 'Git: Pull', () => { void scm.pull(); }, undefined, { when: repo }),
    C('git.push', 'Git', 'Git: Push', () => { void scm.push(); }, undefined, { when: repo }),
    C('git.fetch', 'Git', 'Git: Fetch', () => { void scm.fetch(); }, undefined, { when: repo }),
    C('git.history', 'Git', 'Git: File History', () => { const p = dock.viewer.current(); if (p && p.path) void scm.fileHistory(p.path); else toast('Open a file first'); }, undefined, { when: repo, keywords: 'log blame commits' }),
    C('git.diff', 'Git', 'Git: Diff File with HEAD', () => { const p = dock.viewer.current(); if (p && p.path) void scm.diff(p.path); else toast('Open a file first'); }, undefined, { when: repo, keywords: 'compare changes' }),
    C('toggleSide', 'View', 'Toggle Side Bar', () => workbench.toggleSide(), 'Mod+B'),
    C('toggleBottom', 'View', 'Toggle Bottom Panel', () => dock.toggle(), 'Mod+J'),
    C('toggleRight', 'View', 'Toggle Right Panel', () => workbench.showRight(!workbench.rightOpen()), 'Mod+Alt+B'),
    C('resetLayout', 'View', 'Reset Layout', () => { workbench.reset(); toast('Layout reset'); }),
    C('toggleFiles', 'View', 'Toggle Editor Panel', () => dock.toggleTab('files'), undefined, { keywords: 'editor file viewer panel' }),
    C('toggleInspector', 'View', 'Toggle Inspector', () => dock.toggleTab('inspector'), 'Mod+I'),
    C('togglePatterns', 'View', 'Toggle Code Search', () => dock.toggleTab('patterns'), 'Mod+Shift+F'),
    C('toggleAI', 'View', 'Toggle AI Agent', () => dock.toggleTab('ai'), 'Mod+Shift+A'),
    C('toggleTerminal', 'Terminal', 'Toggle Terminal', () => $('#btnTerminal').click(), 'Mod+`'),
    C('newTerminal', 'Terminal', 'New Terminal', () => dock.openTerminal(), 'Mod+Shift+`'),
    C('wikiInit', 'Wiki', 'Generate Wiki', () => wiki.run('init')),
    C('wikiUpdate', 'Wiki', 'Update Wiki', () => wiki.run('update'), 'Mod+Alt+U'),
    C('wikiChat', 'Wiki', 'Ask the Wiki', () => wiki.run('chat')),
    C('wikiVisualize', 'Wiki', 'Browse Wiki as a Site', () => wiki.run('visualize')),
    C('linkWorkspace', 'Wiki', 'Link Repositories…', linkWorkspace),
    C('ai.plan', 'AI', 'AI: Propose Mode (reviewable proposal with code)', () => { dock.select('ai'); ($('#aiModePlan') as HTMLElement).click(); }, undefined, { keywords: 'plan read-only proposal' }),
    C('ai.auto', 'AI', 'AI: Agent Mode (edits files)', () => { dock.select('ai'); ($('#aiModeAuto') as HTMLElement).click(); }, undefined, { keywords: 'auto edit write' }),
    C('proposal.load', 'Proposals', 'Load Proposal…', () => { void loadProposals(); }, undefined, { keywords: 'open import proposal json' }),
    C('proposal.verify', 'Proposals', 'Verify Proposal Against Standards (rules, design.yml)', () => { const p = actions.activeProposals()[0]; if (!p) { toast('Load or create a proposal first'); return; } void verifyview.verifyProposal(p).then((r) => { if (r && !r.running && !r.errors.length) toast(r.findings.length ? `${plural(r.findings.length, 'finding')} against your standards` : 'The proposal meets your standards'); }); }, 'Mod+Alt+V', { keywords: 'check verify standards rules design lint approve' }),
    C('proposal.apply', 'Proposals', 'Apply Proposal (its code, no AI)…', () => { const p = actions.activeProposals()[0]; if (!p) { toast('Load or create a proposal first'); return; } void applyview.applyProposal(p); }, 'Mod+Alt+Enter', { keywords: 'apply diff patch proposal code' }),
    C('ai.stop', 'AI', 'Agent: Stop', () => window.atlas.aiStop()),
    C('help', 'Help', 'Proposal Format', showHelp),
    // Settings straight from the palette
    C('set.hidden', 'Settings', 'Toggle Hide Dotfiles', () => setSetting({ hideDotfiles: !state.settings.hideDotfiles }, `Dotfiles ${state.settings.hideDotfiles ? 'shown' : 'hidden'} — re-index to apply`), undefined, { keywords: 'dotfiles hidden files show' }),
    C('set.gitignored', 'Settings', 'Toggle Hide Git-Ignored Files', () => setSetting({ hideGitIgnored: !state.settings.hideGitIgnored }, `Git-ignored files ${state.settings.hideGitIgnored ? 'shown' : 'hidden'} — re-index to apply`), undefined, { keywords: 'gitignore ignored files show hide node_modules' }),
    C('set.otherignored', 'Settings', 'Toggle Hide Files in Other Ignore Files', () => setSetting({ hideOtherIgnored: !state.settings.hideOtherIgnored }, `Files in other ignore files ${state.settings.hideOtherIgnored ? 'shown' : 'hidden'} — re-index to apply`), undefined, { keywords: 'ignore dockerignore files hide' }),
    C('set.autosync', 'Settings', 'Toggle Auto Sync on File Changes', () => setSetting({ autoSync: !state.settings.autoSync }, `Auto sync ${!state.settings.autoSync ? 'on' : 'off'} — re-open the repository to apply`)),
    ...(['auto', 'on', 'public', 'off'] as const).map((m) => C(`set.docs.${m}`, 'Settings', `Docs Rules: ${m === 'auto' ? 'auto (public API only in large repositories)' : m === 'on' ? 'every symbol' : m === 'public' ? 'public API only' : 'off'}`, () => setSetting({ docsRules: m }, `Docs rules: ${m} — re-index to apply`))),
    ...(['auto', 'multi', 'single'] as const).map((m) => C(`set.ws.${m}`, 'Settings', `Folders of Projects: ${m === 'auto' ? 'auto-detect' : m === 'multi' ? 'always separate' : 'one project'}`, () => setSetting({ workspaceMode: m }, `Workspace mode: ${m} — re-index to apply`))),
    C('set.ai', 'Settings', 'AI Assistant: Engine, Provider and Token…', () => openSettings('ai'), undefined, { keywords: 'openai anthropic key api token model engine claude gemini opencode cli' }),
  ]);
}

// ------------------------------------------------------------ boot

const on2 = (sel: string, fn: () => unknown) => { ($(sel) as HTMLElement).onclick = () => { void fn(); }; };

/** Start the app: load settings, build the UI (the views get the Flow renderer; findings, source control, the apply dialog, the Proposals view's icons and title actions, the proposal verification hook and the other views) and open the last repository. An auto-sync update reloads the stored parts lazily. Sets the default depth of open boxes from Settings and wires the boxes' expand / collapse button and the view bar (Canvas, Wheel, Districts, lens). Starts the ⓘ tooltips (glossary.ts). Wires the project button in the top bar and the Files view. Starts the Tests view and its Inspector section. Wires the setup flow. Double-click in the views drills into a file or class. Applies the appearance and the display language before the views render. The setup flow can write the behaviour docs and the AI context files. The Flow view follows AI chats (unless left during one). The chat's loop strip can open the Flow view at a stage (even with the auto-open setting off). */
async function boot(): Promise<void> {
  Object.assign(actions, {
    activeProposals, reveal, openContainer, focusChange, reviewStep: (d: number) => stepBy(d), reviewDecide: (v: ReviewDecision) => decide(v), reviewTo: (p: LoadedProposal, c: ProposalChange) => { const i = reviewList().findIndex((s) => s.p.id === p.id && s.c.id === c.id); stepTo(i < 0 ? 0 : i); }, setReview, showImpact, saveReviewedProposal, renderLevel, highlight, reindex, openSettings,
    addProposal: (data: unknown, src: string) => { const p = addProposal(data, src); if (p) activate(p); return p; },
    applyProposal: (p: LoadedProposal) => applyview.applyProposal(p),
  });

  enhanceAll();
  initTips();
  graph.init($('#cy'), {
    onSelect: (id) => select(id),
    onOpen: (id) => { if (state.model && state.model.hasChildren(id)) openContainer(id); else select(id); },
    onEdge: (link) => { if (link) sidebar.showLink(link); },
    onToggle: (id) => toggleBox(id),
    onHover: (t, a) => hover.schedule(a, () => (t.node ? hover.nodeCard(t.node) : t.link ? hover.edgeCard(t.link) : null)),
    onHoverEnd: () => hover.hide(),
  });
  views.setFlowRenderer((host) => flow.render(host));
  views.init({
    select: (id) => select(id),
    open: (id) => { const n = state.model && state.model.get(id); if (!n) return; if (state.model!.hasChildren(id) && state.settings.viewScope !== 'full') { openContainer(id); return; } /* level by level: drill in, like the Graph */ if (n.path) void dock.openFile(n.path, n.kind === 'file' ? undefined : n.line, n.kind === 'file' ? undefined : n.endLine); },
    openFolder: (dir) => { const id = state.model && [...state.model.nodes.values()].find((n) => (n.kind === 'dir' || n.kind === 'package') && n.path === dir)?.id; if (id) openContainer(id); },
    changed: () => renderLevel(true),
  });
  search.init(() => state.model, (id) => reveal(id));
  dock.init();
  void patterns.init();
  findings.init();
  let reindexTimer: ReturnType<typeof setTimeout> | null = null;
  dock.fileHooks.saved = () => { if (reindexTimer) clearTimeout(reindexTimer); reindexTimer = setTimeout(() => { if (state.repo) void openRepo(state.repo, { incremental: true }); }, 500); };
  scm.init();
  scm.setShowView(() => workbench.showView('scm'));
  ai.init({ reopenWorkspace: (name) => openWorkspace(name) });
  enhanceAll(document.getElementById('aiPane') || document);
  wiki.init({ openWorkspace, onWorkspacesChanged: (list) => renderEmptyState(state.settings.recentRepos || [], list) });

  // Legend: peek on hover, click to pin.
  {
    const wrap = $('#legendWrap'), btn = $('#cvLegend'), pop = $('#legendPop');
    let pinned = false, hover = false;
    const sync = () => { pop.hidden = !(pinned || hover); btn.classList.toggle('pinned', pinned); btn.setAttribute('aria-expanded', String(pinned || hover)); };
    wrap.addEventListener('mouseenter', () => { hover = true; sync(); });
    wrap.addEventListener('mouseleave', () => { hover = false; sync(); });
    btn.addEventListener('click', () => { pinned = !pinned; sync(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pinned && !pop.hidden) { pinned = false; sync(); } });
  }
  $('#projBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleProjectMenu(); });
  document.addEventListener('mousedown', (e) => { if (!$('#projMenu').hidden && !(e.target as Element).closest('#projSwitch')) toggleProjectMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#projMenu').hidden) toggleProjectMenu(false); });
  $('#projMenu').addEventListener('click', (e) => { if ((e.target as Element).closest('button, a')) setTimeout(() => toggleProjectMenu(false), 0); });
  workbench.onView('explorer', () => { void dock.ensureExplorer(); });
  tests.init();
  sidebar.testsHook.section = tests.inspectorSection;
  Object.assign(setup.hooks, {
    documentEverything: () => { void ai.documentEverything(); },
    wikiRun: (a: 'init' | 'update') => { workbench.showView('wiki'); void wiki.run(a); },
    writeBehaviour: () => { workbench.showView('wiki'); wiki.showSub('wiki'); void ai.writeBehaviourDocs(); },
    writeAiContext: () => { void wiki.writeAiContext(); },
    showRulesSuggested: () => { workbench.showView('findings'); findings.showSub('rules'); rulesView.showSuggested(); },
    askRules: (focus: string) => discover.askRules(focus, () => rulesView.render()),
    writeTests: (s: boolean) => ai.writeTests([], 'the project', { setup: s }),
    tests: async () => { const r = await tests.load(); return r ? { cases: r.totals.cases, files: r.totals.testFiles, tested: r.totals.testedFiles, sources: r.totals.sourceFiles, coverage: r.totals.coverage } : null; },
  });
  $('#btnSetup').addEventListener('click', () => setup.open());
  renderProjectButton();
  on2('#cvFit', () => (views.current() === 'graph' ? graph.fit() : views.fit()));
  on2('#cvReset', resetView);
  on2('#cvZoomIn', () => (views.current() === 'graph' ? graph.zoomBy(1.25) : views.zoomBy(1.25)));
  on2('#cvZoomOut', () => (views.current() === 'graph' ? graph.zoomBy(0.8) : views.zoomBy(0.8)));
  const on = (sel: string, fn: () => unknown) => { ($(sel) as HTMLElement).onclick = () => { void fn(); }; };
  on('#btnOpenRepo', chooseAndOpenRepo);
  on('#fixShown', fixShown);
  on('#emptyOpen', chooseAndOpenRepo);
  on('#btnReindex', () => state.repo && openRepo(state.repo, { incremental: true }));
  on('#btnLoadIndex', loadIndexFile);
  on('#emptyLoad', loadIndexFile);
  on('#btnLoadProposal', loadProposals);
  on('#btnUnloadProposal', () => state.activeId && unloadProposal(state.activeId));
  on('#btnPlan', () => plan.toggle());
  on('#btnTheme', toggleTheme);
  on('#btnSettings', openSettings);
  on('#btnExport', exportMerged);
  on('#btnApplyProposal', () => { const p = activeProposals()[0]; if (p) void applyview.applyProposal(p); });
  $('#btnUnloadProposal').appendChild(icon('x'));
  $('#btnApplyProposal').prepend(icon('play'));
  $('#btnLoadProposal').prepend(icon('plus'));
  $('#btnExport').prepend(icon('save'));
  verifyview.hooks.changed = () => recompute(true);
  workbench.setViewActions('proposals', () => [
    { icon: 'plus', title: 'Load proposal… (Ctrl/Cmd+P)', run: () => { void loadProposals(); } },
    { icon: 'book', title: plan.isOpen() ? 'Hide the plan document' : 'Show the plan document', run: () => { plan.toggle(); workbench.refreshHeader(); }, on: plan.isOpen(), disabled: !activeProposals().length },
    { icon: 'play', title: 'Apply accepted changes… (no AI)', run: () => { const p = activeProposals()[0]; if (p) void applyview.applyProposal(p); }, disabled: !activeProposals().length },
  ]);
  ($('#layout') as HTMLSelectElement).onchange = (e) => { state.layout = (e.target as HTMLSelectElement).value; renderLevel(false); };
  ($('#linksMode') as HTMLSelectElement).onchange = (e) => { state.linksMode = (e.target as HTMLSelectElement).value as 'strongest' | 'all'; renderLevel(true); };
  ($('#showTests') as HTMLInputElement).onchange = (e) => { state.filters.showTests = (e.target as HTMLInputElement).checked; renderLevel(false); };
  ($('#proposalSelect') as HTMLSelectElement).onchange = (e) => { state.activeId = (e.target as HTMLSelectElement).value; state.reviewKey = null; recompute(true); if (state.activeId) stepTo(0); };

  document.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if ((a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || document.querySelector('dialog[open]')) return;
    if (a && a.closest('#dock, #right .area-body')) return; // keys belong to the terminal / file viewer
    if (e.key === 'Escape') {
      if (plan.isOpen()) { plan.toggle(false); return; }
      if (state.selected) { select(null); return; }
      if (state.impact || state.highlight) { clearHeat(); return; }
      goUp();
      e.preventDefault();
    }
  });

  registerCommands();
  commands.init();
  window.atlas.onMenu(({ action, arg }: MenuEvent) => {
    // Menu items with arguments; everything else is a command id.
    if (action === 'openRecent') { state.base = null; if (arg) void openRepo(arg); return; }
    if (action === 'openWorkspace') { if (arg) void openWorkspace(arg); return; }
    commands.run(action);
  });

  // Auto-sync pushed a fresh index for the open repository.
  window.atlas.onIndexUpdated((e) => {
    if (e.repo !== state.repo) return;
    void loadStored(e.repo, true).then(() => toast(`Re-indexed after file changes (${e.reason})`));
  });

  setupDrop();

  const s = await window.atlas.getState();
  state.settings = s.settings;
  patterns.refreshAsk();
  layoutStore.load(s.settings.layout);
  workbench.init();
  workbench.onView('wiki', () => { void wiki.renderView(); });
  workbench.onView('design', () => { design.renderView(); });
  workbench.onView('scm', () => { void scm.refresh(); });
  state.impactDepth = s.settings.impactDepth || 3;
  state.innerDepth = s.settings.graphDepth ?? 1;
  appearance.setOnChange(afterAppearance);
  // Flow view follows AI chats, unless turned off in Settings or the user left it during this chat
  let flowLeft = false, flowAuto = false;
  window.addEventListener('atlas:flow-show', (e) => {
    const d = (e as CustomEvent<{ stage?: string; fresh?: boolean; force?: boolean }>).detail || {};
    if (d.fresh) { flowLeft = false; flow.resetChanges(); }
    if (!state.model) return;
    // force: the user asked for it (the chat's loop strip); otherwise only when the setting is on and the user did not leave Flow
    if (d.force) { views.setView('flow'); if (d.stage) flow.show(d.stage); return; }
    if ((state.settings && state.settings.flowOnChat === false) || flowLeft) return;
    if (views.current() !== 'flow') { flowAuto = true; views.setView('flow'); }
    if (d.stage) flow.focus(d.stage);
  });
  window.addEventListener('atlas:view', (e) => { const v = (e as CustomEvent<{ view: string; prev: string }>).detail; if (flowAuto && v.prev === 'flow' && v.view !== 'flow') { flowLeft = true; flowAuto = false; } });
  await appearance.init(s.settings.appearance, s.settings.theme);
  i18n.watch();
  $('#binaryInfo').textContent = s.engine;
  renderEmptyState(s.settings.recentRepos || [], s.workspaces);
  if (s.sampleRepo) {
    const b = $('#emptySample');
    b.hidden = false;
    b.onclick = () => { void openRepo(s.sampleRepo!); };
  }
  if (s.startRepo) void openRepo(s.startRepo);
}

// Exposed for end-to-end tests.
window.CA = {
  app: {
    state, reveal, openContainer, /** Open or close a box in place (tests). */ toggleBox, openRepo, setIndex, lazyCfg, loadStored, /** What is loaded per folder (tests). */ lazyState: () => (lazy ? { chunks: (lazy.outline.meta.chunks || []).length, loaded: lazy.loaded.size } : null),
    addProposal: (data: unknown, src: string) => { const p = addProposal(data, src); if (p) activate(p); return p && p.id; },
  },
  /** The graph (for tests). */
  graph: { /** The Cytoscape instance. */ get cy() { return graph.instance(); } },
  /** The views and lenses (for tests). */
  views: { setView: views.setView, current: views.current, setLens: views.setLens, lens: lens.current, setScope: (s: 'level' | 'full') => setScope(s), data: () => { const d = views.data(); return { files: d.files.length, links: d.links.length }; } },
  dock: { viewer: dock.viewer, openFile: dock.openFile, openTerminal: dock.openTerminal, moveTab: dock.moveTab, select: dock.select, compare: dock.compare, diffSideBySide: dock.diffSideBySide },
  commands: { run: commands.run, all: () => commands.all().map((c) => ({ id: c.id, title: c.title, keys: commands.keysOf(c) })) },
  wiki: { run: wiki.run },
  patterns: { refreshAsk: patterns.refreshAsk },
  workbench: { showView: workbench.showView },
  /** Appearance and language (tests). */
  appearance: { get: appearance.get, update: appearance.update, importScheme: appearance.importScheme, lang: i18n.lang },
  scm: { status: scm._test.status, refresh: scm.refresh },
  findings: { selected: findings._test.selected, selectAllShown: findings.selectAllShown, clearSelection: findings.clearSelection },
};

if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', () => { void boot(); });
else void boot();
