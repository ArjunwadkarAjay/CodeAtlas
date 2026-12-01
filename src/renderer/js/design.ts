/*
 * Code Atlas renderer — Design view: architecture health from the index.
 *
 *   score       0-100 with a grade and what costs points (cycles, layers, hotspots, smells)
 *   overlays    colour the graph by instability, layer, cycles, hotspots or patterns
 *   sections    dependency cycles, layer violations, hotspots, coupling per folder
 *               (Ca, Ce, I, A, D), design patterns with their participants, smells
 *   Inspector   the design facts of the selected node (designInfo)
 *   Config      the effective codeatlas/design.yml (defaults + project), edit, suggest, generate with AI
 *
 * Everything is computed in the main process (src/shared/design.ts) and stored in
 * the index; this module only presents it.
 */
import { $, h, plural, toast, askText, editText, errText } from './util.js';
import * as workbench from './workbench.js';
import * as commands from './commands.js';
import { icon, type IconName } from './icons.js';
import { info, TIPS } from './glossary.js';
import { state, actions, aiReady } from './context.js';
import type { DesignConfigIpc } from '../../shared/ipc.js';
import * as graph from './graphview.js';
import { openFile } from './dock.js';
import { suggestConfig, type DesignReport, type PatternHit } from '../../shared/design.js';
import type { CodeMetrics, HealthReport } from '../../shared/types.js';

/** Graph colourings of the Design view. */
export type Overlay = 'off' | 'instability' | 'layers' | 'cycles' | 'hotspots' | 'patterns';
let overlay: Overlay = 'off';
let ai: { explain(id: string | null): void; refactor(id: string | null): void; adr(id: string | null): void } | null = null;

/** The design report of the open index. */
const report = (): DesignReport | undefined => state.base?.design;
/** Last path segment of an id. */
const short = (id: string) => id.split('/').pop() || id;
/** Short label for a node id. */
const label = (id: string) => { const n = state.model?.get(id); return n ? (n.kind === 'file' || !n.path ? short(id) : `${n.name}`) : short(id); };
const LAYER_COLORS = ['#2563eb', '#16a34a', '#d97706', '#0891b2', '#64748b', '#dc2626', '#65a30d', '#c2410c'];
/** Green (0) → amber → red (1). */
const ramp = (v: number) => `hsl(${Math.round(130 - 130 * Math.max(0, Math.min(1, v)))}, 70%, 45%)`;

/** Sub-tabs of the Design view. Includes the Health tab. */
type Sub = 'overview' | 'health' | 'structure' | 'code' | 'config';
const SUBS: [Sub, string][] = [['overview', 'Overview'], ['health', 'Health'], ['structure', 'Structure'], ['code', 'Size'], ['config', 'Config']];
let sub: Sub = 'overview';
/** Switch the Design view's sub-tab. */
export function showSub(s2: Sub): void { sub = s2; renderView(); }
let cfgData: DesignConfigIpc | null = null;
let cfgProject = '';
const TH_LABEL: Record<string, [string, string]> = {
  functionLines: ['Function length (lines)', 'design-long-function'], params: ['Parameters per function', 'design-many-params'],
  classMembers: ['Members per class', 'design-large-class'], fileSymbols: ['Functions and types per file', 'design-large-file'], fanOut: ['Files a file depends on', 'design-high-fan-out'],
  cyclomatic: ['Cyclomatic complexity', 'health-complexity'], cognitive: ['Cognitive complexity', 'health-cognitive'], crap: ['CRAP score', 'health-crap'], maintainability: ['Lowest Maintainability Index', 'health-maintainability'],
};

/** Hook the AI actions (set by the AI module) and register the view's title-bar actions (explain, refactor, ADR, config). */
export function setAi(a: typeof ai): void {
  ai = a;
  const target = () => state.selected || state.container || null;
  workbench.setViewActions('design', () => [
    { icon: 'sparkle', title: 'Explain the design of the selection (or the repository) with AI', run: () => ai && ai.explain(target()) },
    { icon: 'wand', title: 'Suggest refactorings with AI (a reviewable proposal)', run: () => ai && ai.refactor(target()) },
    { icon: 'book', title: 'Draft an architecture decision record with AI', run: () => ai && ai.adr(target()) },
    { icon: 'settings', title: 'Design config (design.yml)', on: sub === 'config', run: () => showSub(sub === 'config' ? 'overview' : 'config') },
  ]);
}

/** Set the graph overlay. */
export function setOverlay(o: Overlay): void {
  overlay = o;
  applyOverlay();
  const seg = document.getElementById('designOverlay');
  if (seg) for (const b of seg.querySelectorAll<HTMLElement>('button')) b.classList.toggle('on', b.dataset.ov === o);
  renderOverlayKey();
}
/** The current overlay. */
export const currentOverlay = () => overlay;

/** Colour the visible boxes for the current overlay (called after every graph render). Colours the innermost drawn box. Patterns use teal. */
export function applyOverlay(): void {
  const r = report(), model = state.model;
  if (!r || !model || overlay === 'off') { graph.setOverlay(null); return; }
  // value per node id, rolled up to the box visible at this level (max wins)
  const vals = new Map<string, number>();
  /** Keep the highest value for the drawn box that holds a node. */
  const put = (id: string, v: number) => { const a = graph.boxOf(model, id); if (a) vals.set(a, Math.max(vals.get(a) ?? -1, v)); };
  const colors = new Map<string, string>();
  if (overlay === 'instability') {
    for (const u of r.units) put(u.id, u.instability);
    for (const [f, c] of Object.entries(r.fileCoupling)) if (c.ca + c.ce) put(f, c.ce / (c.ca + c.ce));
    for (const [id, v] of vals) colors.set(id, ramp(v));
  } else if (overlay === 'layers') {
    const idx = new Map(r.config.layers.map((l, i) => [l, i]));
    for (const [id, l] of Object.entries(r.layerOf)) put(id, idx.get(l) ?? 0);
    for (const [id, v] of vals) colors.set(id, LAYER_COLORS[v % LAYER_COLORS.length]);
  } else if (overlay === 'cycles') {
    for (const c of r.cycles) for (const id of c.nodes) put(id, 1);
    for (const v of r.violations) put(v.from, 1);
    for (const id of vals.keys()) colors.set(id, '#dc2626');
  } else if (overlay === 'hotspots') {
    const count = new Map<string, number>();
    for (const hs of r.hotspots) if (hs.metric !== 'fanIn') { const a = graph.boxOf(model, hs.id); if (a) count.set(a, (count.get(a) || 0) + 1); }
    const max = Math.max(1, ...count.values());
    for (const [id, n] of count) colors.set(id, ramp(0.35 + 0.65 * (n / max)));
  } else if (overlay === 'patterns') {
    for (const p of r.patterns) for (const x of p.participants) put(x.id, 1);
    for (const id of vals.keys()) colors.set(id, '#0d9488');
  }
  graph.setOverlay(colors);
}

/** Render the colour key of the current overlay (neutral layer colours; patterns in teal). */
function renderOverlayKey(): void {
  const key = document.getElementById('designKey');
  const r = report();
  if (!key) return;
  key.textContent = '';
  const sw = (c: string, t: string) => h('span.dk', h('span.dk-sw', { style: { background: c } }), t);
  if (overlay === 'instability') key.append(sw(ramp(0), 'stable (others depend on it)'), sw(ramp(0.5), 'mixed'), sw(ramp(1), 'unstable (depends on others)'));
  else if (overlay === 'layers') {
    if (!r || !r.config.layers.length) key.append(h('span.muted', 'No layers defined — create codeatlas/design.yml.'));
    else key.append(...r.config.layers.map((l, i) => sw(LAYER_COLORS[i % LAYER_COLORS.length], l)));
  } else if (overlay === 'cycles') key.append(sw('#dc2626', 'in a dependency cycle or breaking a layer rule'));
  else if (overlay === 'hotspots') key.append(sw(ramp(0.4), 'some'), sw(ramp(1), 'many long / large / highly coupled symbols'));
  else if (overlay === 'patterns') key.append(sw('#0d9488', 'takes part in a design pattern'));
}

/** Highlight a set of nodes and show the first one. */
function focusIds(ids: string[]): void {
  const live = ids.filter((id) => state.model?.get(id));
  if (!live.length) { toast('Not in the graph (filtered or hidden)', 'error'); return; }
  actions.highlight(new Set(live));
  actions.reveal(live[0]);
}

/** The code-health score card: grade, score and each part's loss (click opens the Health tab when `link`). Each part has a tooltip saying what it measures and how to read it. */
function healthCard(hr: HealthReport, link: boolean): HTMLElement {
  return h('div.dscore' + (link ? '.dlink' : ''), { title: link ? 'Open the code-health details' : '', onclick: link ? () => { sub = 'health'; renderView(); } : null },
    h('div.dgrade.g-' + hr.grade, h('b', hr.grade), h('span', String(hr.score))),
    h('div.dbreak',
      h('div.dtitle', 'Code health', info('code-health'), h('span.muted', ` · ${plural(hr.functions, 'function')}`)),
      ...hr.parts.map((p) => h('div.dpen', { 'data-tip': `${p.label}: ${p.value}\n${p.note}\n${Math.round(p.lost * 10) / 10} of at most ${p.max} points lost.` },
        h('span.dpen-k', p.label), h('span.dpen-bar', h('span', { style: { width: `${Math.min(100, (100 * p.lost) / p.max)}%` } })), h('span.dpen-v', p.lost ? `−${p.lost}` : '0')))));
}

/** A function's display name and where it is. */
const fnLabel = (id: string) => { const n = state.model && state.model.get(id); return n ? `${n.name}` : id.split('::').pop() || id; };
/** Show a node: select it in the graph and open its code. */
const go = (id: string) => { const n = state.model && state.model.get(id); actions.reveal(id); if (n && n.path) void openFile(n.path, n.line, n.endLine); };

/**
 * The health and design scores seen through ISO/IEC 25010:2023 maintainability: each sub-characteristic with the parts
 * that measure it and how much of their points are kept. Same numbers as the scores, another grouping.
 * Testability shows as not measured without a coverage report.
 Each row has an ⓘ. */
function iso25010(hr: HealthReport, r: DesignReport): HTMLElement {
  /** A health part by id. */
  const part = (id: string) => hr.parts.find((p) => p.id === id);
  /** The share of points kept. */
  const kept = (lost: number, max: number) => (max ? Math.max(0, 1 - lost / max) : 1);
  /** A health part as label, points lost and maximum. */
  const hp = (id: string): [string, number, number] | null => { const p = part(id); return p ? [p.label, p.lost, p.max] : null; };
  const rows: [string, string, ([string, number, number] | null)[]][] = [
    ['Analysability', 'How easily a defect or the effect of a change can be found', [hp('complexity'), hp('maintainability')]],
    ['Modifiability', 'How safely code can be changed without new defects', [hp('hotspots'), ['Hotspots (size)', r.breakdown.hotspots, 20]]],
    ['Testability', 'How easily tests can be set up and run against it', [hp('coverage')]],
    ['Modularity', 'How well changes stay inside one part', [['Cycles', r.breakdown.cycles, 35], ['Layers', r.breakdown.layers, 30]]],
    ['Reusability', 'How readily parts can be used elsewhere', [hp('duplication'), ['Design smells', r.breakdown.smells, 15]]],
  ];
  return h('div.dsec.iso25010', h('div.sec-label', 'ISO/IEC 25010 maintainability', info('iso25010')),
    h('p.small.muted', 'The same measures grouped by the five maintainability sub-characteristics of ISO/IEC 25010:2023. The bar is the share of points kept.'),
    h('ul.disc-limits', ...rows.map(([name, desc, parts]) => {
      const ps = parts.filter((x): x is [string, number, number] => !!x);
      const lost = ps.reduce((t, x) => t + x[1], 0), max = ps.reduce((t, x) => t + x[2], 0);
      const k = kept(lost, max);
      // without a coverage report testability is not measured, not perfect
      const unmeasured = name === 'Testability' && !hr.coverage && !(hr.top.crap || []).length;
      return h('li.disc-limit', { 'data-iso': name.toLowerCase(), title: desc },
        h('div.disc-lhead', h('span', name, info(name.toLowerCase())), h('span.disc-lval', unmeasured ? '—' : `${Math.round(k * 100)}%`)),
        ...(unmeasured ? [] : [h('div.hbar-b', h('span', { style: { width: `${Math.round(k * 100)}%` } }))]),
        h('div.small.muted', desc),
        h('div.small', unmeasured ? 'Not measured: no coverage report (Settings ▸ Indexing ▸ Coverage report).' : ps.map((x) => `${x[0]} −${Math.round(x[1] * 10) / 10}`).join(' · ')));
    })));
}

/** A small table of functions with metric columns. */
function fnTable(ids: string[], cols: [string, (m: CodeMetrics) => string, ((m: CodeMetrics) => boolean)?][]): HTMLElement {
  return h('table.dtable.htable', h('tr', h('th', 'function'), ...cols.map(([t]) => h('th', t))),
    ...ids.map((id) => { const m = state.model && state.model.get(id)?.metrics; return m ? h('tr', { onclick: () => go(id), title: id }, h('td.mono', fnLabel(id)), ...cols.map(([, f, bad]) => h('td' + (bad && bad(m) ? '.bad' : ''), f(m)))) : null; }));
}

/**
 * The Health tab: the code-health score and the evidence behind each part — coverage and CRAP, complexity,
 * estimated growth, maintainability, duplication, git hotspots and coupling, and class metrics.
 * Includes the ISO/IEC 25010 view.
 Each part has an ⓘ. */
function renderHealth(host: HTMLElement): void {
  const hr = state.base && state.base.health;
  const th = report()!.config.thresholds;
  if (!hr) { host.appendChild(h('div.empty-state', icon('info'), h('span', 'Re-index to measure code health (Ctrl/Cmd+R).'))); return; }
  host.appendChild(healthCard(hr, false));
  for (const p of hr.parts) host.appendChild(h('div.hpart', h('b', p.label), info('part-' + p.id), h('span.small', ` ${p.value}`), h('div.small.muted', p.note)));
  host.appendChild(iso25010(hr, report()!));
  // Coverage and CRAP.
  const c = hr.coverage;
  host.appendChild(section('Risky to change (CRAP)', c ? c.crapOver : '—', !!c && c.crapOver > 0,
    c ? h('p.small.muted', `${c.format} report ${c.file} · ${c.ageDays ? `${c.ageDays} day${c.ageDays === 1 ? '' : 's'} old` : 'today'}${c.stale ? ' · older than some files it covers (re-run tests for current numbers)' : ''} · ${c.lineCov}% of reported lines covered · ${c.measured} functions measured.`)
      : h('div.empty-state', icon('info'), h('span', 'No coverage report. Run your tests with coverage (e.g. ', h('code', 'vitest --coverage'), ', ', h('code', 'pytest --cov --cov-report=json'), ', ', h('code', 'go test -coverprofile=coverage.out'), ') — CRAP needs it. Settings ▸ Indexing ▸ Coverage report.')),
    h('p.small.muted', `CRAP = complexity² · (1 − coverage)³ + complexity. Over ${th.crap} means complex and under-tested: the riskiest code to change.`),
    hr.top.crap.length ? fnTable(hr.top.crap.slice(0, 15).map((x) => x.id), [['CC', (m) => String(m.cc)], ['cov', (m) => (m.cov == null ? '—' : `${m.cov}%`)], ['CRAP', (m) => String(m.crap ?? '—'), (m) => (m.crap || 0) > th.crap]]) : null));
  // Complexity.
  const cx = hr.complexity;
  host.appendChild(section('Hard to understand', cx.overCog, cx.overCog > 0,
    h('p.small.muted', `Cognitive complexity (SonarSource) counts breaks in linear flow, more when nested; limit ${th.cognitive}. Cyclomatic complexity (McCabe) counts paths, i.e. tests needed; limit ${th.cyclomatic}. Average ${cx.avgCog} cognitive · ${cx.avgCc} cyclomatic (90th percentile ${cx.p90Cc}).`),
    fnTable(hr.top.cognitive.slice(0, 15).map((x) => x.id), [['cognitive', (m) => String(m.cog), (m) => m.cog > th.cognitive], ['CC', (m) => String(m.cc), (m) => m.cc > th.cyclomatic], ['nest', (m) => String(m.nest)], ['lines', (m) => String(m.loc)]])));
  // Estimated growth.
  const orderOf = (k: string) => (/2ⁿ/.test(k) ? 9 : /\^/.test(k) ? 8 : /³/.test(k) ? 7 : /² log/.test(k) ? 6 : /²/.test(k) ? 5 : /n log/.test(k) ? 3 : /n/.test(k) ? 2 : 1);
  const dist = Object.entries(hr.bigO).sort((a, b) => orderOf(a[0]) - orderOf(b[0]));
  const maxN = Math.max(1, ...dist.map(([, n]) => n));
  host.appendChild(section('Estimated growth (Big-O)', (hr.top.bigO.filter((x) => x.value >= 25).length), false,
    h('p.small.muted', 'Estimated from loop nesting, sorting inside loops and recursion — a guide to where input size hurts, not a proof (real bound analysis needs symbolic execution, e.g. SPEED).'),
    h('div.hbars', ...dist.map(([k, n]) => h('div.hbar', h('span.hbar-k.mono', k), h('span.hbar-b', h('span', { style: { width: `${(100 * n) / maxN}%` } })), h('span.hbar-v', String(n))))),
    h('ul.dlist', ...hr.top.bigO.filter((x) => x.value >= 20).slice(0, 15).map((x) => { const m = state.model && state.model.get(x.id)?.metrics; return h('li', { onclick: () => go(x.id) }, h('span.dchip' + (x.value >= 25 ? '.bad' : ''), x.label || ''), ' ', h('span.mono', fnLabel(x.id)), m && m.bigOWhy ? h('span.muted.small', ` · ${m.bigOWhy}`) : null); }))));
  // Maintainability.
  const mi = hr.maintainability;
  host.appendChild(section('Maintainability Index', mi.low, mi.low > 0,
    h('p.small.muted', `0–100 from Halstead volume, cyclomatic complexity and lines (Visual Studio scale: 20+ good, 10–19 moderate, under 10 low). Average ${mi.avg} · ${mi.good} good · ${mi.moderate} moderate · ${mi.low} low. It averages size measures, so read it with the complexity lists.`),
    fnTable(hr.top.mi.slice(0, 12).map((x) => x.id), [['MI', (m) => String(m.mi), (m) => m.mi < th.maintainability], ['volume', (m) => String(m.hv)], ['effort', (m) => String(m.he)], ['bugs', (m) => String(m.hb)]])));
  // Duplication.
  const d = hr.duplication;
  host.appendChild(section('Duplication', `${d.share}%`, d.share > 3,
    h('p.small.muted', `${d.dupLines} lines in copies of 40+ tokens (names may differ). A fix in one copy is easily missed in the other.`),
    d.clones.length ? h('ul.dlist', ...d.clones.slice(0, 20).map((cl) => h('li', { onclick: () => { void openFile(cl.a.file, cl.a.from, cl.a.to); }, title: `${cl.a.file}:${cl.a.from}-${cl.a.to}\n${cl.b.file}:${cl.b.from}-${cl.b.to}` },
      h('span.badge.n', `${cl.lines} lines`), ' ', h('span.mono', `${short(cl.a.file)}:${cl.a.from}`), ' ↔ ', h('span.mono', `${short(cl.b.file)}:${cl.b.from}`)))) : h('p.muted.small', 'No copies found.')));
  // Git: hotspots, coupling, knowledge.
  const g = hr.history;
  host.appendChild(section('Change risk (git)', g ? g.hotspots.length : '—', !!g && g.hotspots.length > 0,
    !g ? h('p.muted.small', 'Not a git repository: churn, hotspots and coupling need history.') : h('div',
      h('p.small.muted', `Last ${g.months} months: ${plural(g.commits, 'commit')} by ${plural(g.authors, 'author')}. Hotspots are complex files that change often — where defects and effort concentrate (Tornhill). Truck factor ${g.truckFactor}: that many people leaving would orphan most files${g.truckAuthors.length ? ` (${g.truckAuthors.map((a) => a.split('@')[0]).join(', ')})` : ''}. ${g.soloFiles} files changed by one person only.`),
      g.hotspots.length ? h('table.dtable.htable', h('tr', h('th', 'file'), h('th', 'commits'), h('th', 'complexity'), h('th', 'score')),
        ...g.hotspots.slice(0, 12).map((x) => h('tr', { onclick: () => { actions.reveal(x.file); void openFile(x.file); }, title: x.file }, h('td.mono', short(x.file)), h('td', String(x.commits)), h('td', String(x.cc)), h('td' + (x.score >= 0.5 ? '.bad' : ''), String(x.score))))) : null,
      g.coupling.length ? h('div', h('div.dlabel', 'Change together'), h('ul.dlist', ...g.coupling.slice(0, 12).map((x) => h('li', { onclick: () => focusIds([x.a, x.b]), title: x.dependent ? 'One depends on the other' : 'No dependency between them: hidden coupling' },
        h('span.dchip' + (x.dependent ? '' : '.bad'), `${Math.round(x.degree * 100)}%`), ' ', h('span.mono', `${short(x.a)} ↔ ${short(x.b)}`), h('span.muted.small', ` · ${x.shared} commits${x.dependent ? '' : ' · no dependency'}`))))) : null)));
  // Classes.
  host.appendChild(section('Classes (CK metrics)', hr.classes.length, false,
    h('p.small.muted', 'Chidamber & Kemerer: WMC sum of method complexity · DIT inheritance depth · NOC subclasses · CBO classes coupled to · RFC methods it can trigger. High WMC, CBO and RFC predict defects most consistently.'),
    hr.classes.length ? h('table.dtable.htable', h('tr', h('th', 'class'), h('th', 'WMC'), h('th', 'DIT'), h('th', 'NOC'), h('th', 'CBO'), h('th', 'RFC')),
      ...hr.classes.slice(0, 20).map((k) => h('tr', { onclick: () => go(k.id), title: k.id }, h('td.mono', fnLabel(k.id)), h('td' + (k.wmc > 50 ? '.bad' : ''), String(k.wmc)), h('td', String(k.dit)), h('td', String(k.noc)), h('td' + (k.cbo > 14 ? '.bad' : ''), String(k.cbo)), h('td', String(k.rfc))))) : h('p.muted.small', 'No classes with methods.')));
}

/** A collapsible section with a count. */
const section = (title: string, count: number | string, open: boolean, ...body: (HTMLElement | null)[]) =>
  h('details.dsec', { open: open ? true : null }, h('summary', title, h('span.count', String(count))), ...body);

/** Render the Design view in the side bar: an explanation (behind ?), sub-tabs (Overview, Structure, Hotspots, Config) and the chosen one; the Overview has the health card, stat rows (one grouped list) and the overlays as chips; a likely pattern gets a spaced "likely" tag. Shows the health card on the Overview and the Health tab. Scores, statistics and ISO rows carry ⓘ tips. */
export function renderView(): void {
  const host = document.getElementById('designView');
  if (!host) return;
  host.textContent = '';
  const r = report();
  if (!r) { host.appendChild(h('div.empty-state', icon('info'), h('span', state.base ? 'Re-index to analyse the design (Ctrl/Cmd+R).' : 'Open a repository to see its design.'))); return; }
  host.appendChild(h('p.view-intro.small', 'How the code is structured: dependency direction, cycles, layers, size and coupling, and the design patterns in use — all computed from the index, no AI needed. Your rules (layers, limits) live in ', h('code', 'codeatlas/design.yml'), ' (Config).'));
  host.appendChild(h('div.subtabs#designTabs', { role: 'tablist' }, ...SUBS.map(([k, t]) => h('button', { class: k === sub ? 'on' : '', 'data-sub': k, role: 'tab', onclick: () => { sub = k; renderView(); } }, t))));
  if (sub === 'config') { renderConfig(host, r); return; }
  if (sub === 'health') { renderHealth(host); return; }
  for (const e of r.config.errors) host.appendChild(h('div.warn.small', e));

  if (sub === 'overview') {
    // ---- score: grade, and what each kind of problem costs (bar = points of its cap)
    const b = r.breakdown;
    const CAP: Record<string, number> = { cycles: 35, layers: 30, hotspots: 20, smells: 15 };
    host.appendChild(h('div.dscore',
      h('div.dgrade.g-' + r.grade, h('b', r.grade), h('span', String(r.score))),
      h('div.dbreak',
        h('div.dtitle', 'Architecture health', info('arch-health'), h('span.muted', r.config.source ? ` · ${r.config.source}` : ' · default rules')),
        ...(Object.entries(b) as [string, number][]).map(([k, v]) => h('div.dpen', { 'data-tip': `${TIPS['part-' + k] ? TIPS['part-' + k].join('\n') : k}\n${v} of at most ${CAP[k]} points lost.` },
          h('span.dpen-k', k[0].toUpperCase() + k.slice(1)), h('span.dpen-bar', h('span', { style: { width: `${Math.min(100, (100 * v) / CAP[k])}%` } })), h('span.dpen-v', v ? `−${v}` : '0'))))));
    const hr = state.base && state.base.health;
    if (hr) host.appendChild(healthCard(hr, true));
    if (!r.config.source) host.appendChild(h('div.dnote', icon('layers'), h('div', h('div', h('b', 'No design rules yet.'), ' Define layers and limits for this repository.'),
      h('div.dnote-actions', h('button.tiny', { onclick: () => { void createConfig(); } }, 'Suggest from structure'), h('button.tiny', { onclick: () => { void generateDesign(); } }, icon('sparkle'), 'Generate with AI')))));
    /** One clickable statistic row that opens the sub-tab with the details. With an ⓘ for the statistic. */
    const stat = (ic: IconName, label: string, value: string, go: Sub, bad: boolean, title: string) =>
      h('button.dstat' + (bad ? '.bad' : ''), { title, onclick: () => { sub = go; renderView(); } }, icon(ic), h('span.dstat-l', label, info(STAT_TIP[label] || '')), h('span.dstat-v', value), icon('chevron-right', 'go'));
    const STAT_TIP: Record<string, string> = { 'Dependency cycles': 'cycles', 'Layer violations': 'layer-violations', Hotspots: 'hotspots', 'Design patterns': 'patterns' };
    const hot = r.hotspots.filter((x) => x.metric !== 'fanIn').length;
    host.appendChild(h('div.dstats',
      stat('cycle', 'Dependency cycles', String(r.cycles.length), 'structure', r.cycles.length > 0, 'Files or folders that depend on each other'),
      stat('layers', 'Layer violations', r.config.layers.length ? String(r.violations.length) : '—', r.config.layers.length ? 'structure' : 'config', r.violations.length > 0, r.config.layers.length ? 'Dependencies the layer rules do not allow' : 'No layers defined: set them in Config'),
      stat('flame', 'Hotspots', String(hot), 'code', hot > 0, `Over the limits: ${r.config.thresholds.functionLines} lines, ${r.config.thresholds.params} params, ${r.config.thresholds.classMembers} members`),
      stat('target', 'Design patterns', String(r.patterns.length), 'code', false, 'Recognised from structure, with their participants')));
    if (r.config.description) host.appendChild(h('div.small.ddesc', h('b', 'Intended architecture: '), r.config.description));
    // ---- overlay
    const ovs: [Overlay, string, string][] = [['off', 'Off', 'No design colouring'], ['instability', 'Coupling', 'Instability I = Ce / (Ca + Ce)'], ['layers', 'Layers', 'Layer of each folder and file'], ['cycles', 'Cycles', 'Dependency cycles and layer violations'], ['hotspots', 'Hotspots', 'Long, large or highly coupled code'], ['patterns', 'Patterns', 'Participants of design patterns']];
    host.appendChild(h('div.dov', h('div.dlabel', 'Colour the graph by'),
      h('div.seg.seg-grid#designOverlay', ...ovs.map(([v, t, tip]) => h('button' + (v === overlay ? '.on' : ''), { 'data-ov': v, title: tip, onclick: () => setOverlay(v) }, t))),
      h('div.dkey#designKey')));
    renderOverlayKey();
    return;
  }
  if (sub === 'structure') {

  // ---- cycles
  const fc = r.cycles.filter((c) => c.level === 'file'), dc = r.cycles.filter((c) => c.level === 'folder');
  host.appendChild(section('Dependency cycles', r.cycles.length, r.cycles.length > 0,
    r.cycles.length ? h('ul.dlist', ...[...dc, ...fc].slice(0, 40).map((c) => h('li', { onclick: () => focusIds(c.nodes), title: c.nodes.join('\n') },
      h('span.badge.n', c.level), ` ${plural(c.nodes.length, c.level)}: `, h('span.mono', c.nodes.slice(0, 4).map(short).join(' → ') + (c.nodes.length > 4 ? ' → …' : ''))))) : h('p.muted.small', 'No cycles. Every folder and file can be understood and tested on its own.')));

  // ---- layers
  host.appendChild(section('Layer violations', r.violations.length, r.violations.length > 0,
    !r.config.layers.length ? h('p.muted.small', 'No layers defined yet.')
      : r.violations.length ? h('ul.dlist', ...r.violations.slice(0, 60).map((v) => h('li', { onclick: () => { focusIds([v.from, v.to]); void openFile(v.from, v.line); } },
        h('span.dchip.bad', `${v.fromLayer} → ${v.toLayer}`), ' ', h('span.mono', `${short(v.from)} → ${short(v.to)}`))))
        : h('p.muted.small', `Layers respected: ${r.config.layers.join(' → ')}.`),
    ...(r.config.layerDefs || []).filter((l) => l.description).map((l) => h('div.small', h('b', l.name), ` — ${l.description}`))));

  // ---- coupling
  const units = r.units.filter((u) => u.ca + u.ce > 0).sort((a, b2) => b2.distance - a.distance || b2.ca + b2.ce - (a.ca + a.ce));
  host.appendChild(section('Coupling by folder', units.length, false,
    h('p.muted.small', 'Ca: files outside depending on it · Ce: files outside it uses · I = Ce/(Ca+Ce) · A: abstract types share · D = |A + I − 1|, distance from the main sequence (lower is better).'),
    h('table.dtable', h('tr', h('th', 'folder'), h('th', 'Ca'), h('th', 'Ce'), h('th', 'I'), h('th', 'A'), h('th', 'D')),
      ...units.slice(0, 60).map((u) => h('tr', { onclick: () => focusIds([u.id]), title: u.id },
        h('td.mono', u.id), h('td', String(u.ca)), h('td', String(u.ce)), h('td', String(u.instability)), h('td', String(u.abstractness)), h('td' + (u.distance > 0.7 ? '.bad' : ''), String(u.distance)))))));
  return;
  }

  // ---- hotspots
  const names: Record<string, string> = { lines: 'Long functions', params: 'Long parameter lists', members: 'Large classes', symbols: 'Large files', fanOut: 'High fan-out', fanIn: 'Most depended on' };
  const by = new Map<string, typeof r.hotspots>();
  for (const x of r.hotspots) { if (!by.has(x.metric)) by.set(x.metric, []); by.get(x.metric)!.push(x); }
  host.appendChild(section('Hotspots', r.hotspots.filter((x) => x.metric !== 'fanIn').length, false,
    ...[...by.entries()].map(([m, list]) => h('div.dgroup', h('div.small.muted', `${names[m] || m} · ${list.length}${m !== 'fanIn' ? ` (limit ${list[0].limit})` : ''}`),
      h('ul.dlist', ...list.sort((a, b2) => b2.value - a.value).slice(0, 12).map((x) => h('li', { onclick: () => focusIds([x.id]), title: x.id }, h('span.badge.n', String(x.value)), ' ', h('span.mono', label(x.id)), h('span.where', ` ${short(x.id.split('::')[0])}`))))))));

  // ---- patterns
  const pats = new Map<string, PatternHit[]>();
  for (const p of r.patterns) { if (!pats.has(p.pattern)) pats.set(p.pattern, []); pats.get(p.pattern)!.push(p); }
  host.appendChild(section('Design patterns', r.patterns.length, r.patterns.length > 0 && r.patterns.length < 15,
    r.patterns.length ? h('div', ...[...pats.entries()].map(([name, list]) => h('div.dgroup', h('div.small', h('b', name), h('span.muted', ` · ${list.length}`)),
      h('ul.dlist', ...list.slice(0, 15).map((p) => h('li', { onclick: () => focusIds(p.participants.map((x) => x.id)), title: p.participants.map((x) => `${x.role}: ${x.id}`).join('\n') },
        h('span.mono', label(p.id)), h('span.muted.small', ` — ${p.evidence}`), p.confidence === 'medium' ? h('span.badge.ambiguous', { style: { marginLeft: '6px' } }, 'likely') : null))))))
      : h('p.muted.small', 'No common patterns recognised.')));

  // ---- smells
  const smells = new Map<string, number>();
  for (const f of state.base?.findings || []) if (f.category === 'design') smells.set(f.rule, (smells.get(f.rule) || 0) + 1);
  host.appendChild(section('Design findings', [...smells.values()].reduce((a, c) => a + c, 0), false,
    h('ul.dlist', ...[...smells.entries()].sort((a, b2) => b2[1] - a[1]).map(([rule, n]) => h('li', { onclick: () => { const f = (state.base?.findings || []).filter((x) => x.rule === rule && x.node).map((x) => x.node!); focusIds([...new Set(f)].slice(0, 200)); } },
      h('span.badge.n', String(n)), ' ', h('span.mono', rule)))),
    h('p.muted.small', 'They also show on boxes (⚑) and in Findings under the Design category.')));
}

/** Load the design.yml of the chosen project. */
async function loadConfig(): Promise<DesignConfigIpc | null> {
  if (!state.root) return null;
  try { cfgData = await window.atlas.designConfigGet(state.root, cfgProject || undefined); } catch (e) { toast(errText(e), 'error'); cfgData = null; }
  return cfgData;
}

/** Config sub-tab: the effective config as readable rows (each limit default or project, with its reason), layers, and the ways to change it. Shows targets next to limits and a Discover limits button. Lists forbidden dependencies. */
function renderConfig(host: HTMLElement, r: DesignReport): void {
  const box = h('div.dconfig#designConfig', h('div.muted.small', 'Loading…'));
  host.appendChild(box);
  void loadConfig().then((d) => {
    box.textContent = '';
    if (!d) return;
    const c = r.config;
    const own = new Set(c.projectThresholds || []);
    box.append(
      h('p.small', d.text == null
        ? h('span', h('b', 'No design.yml yet'), ' — the defaults below apply. Create one to define layers and tune the limits for this project.')
        : h('span', h('b', d.file), ' sets the values marked ', h('span.dsrc.project', 'project'), '; the rest are ', h('span.dsrc', 'default'), '.')),
      ...(d.errors.length ? [h('div.warn.small', ...d.errors.map((e) => h('div', e)))] : []),
      ...(d.projects.length > 1 ? [h('label.small', 'Project ', h('select#designProject', { onchange: (e: Event) => { cfgProject = (e.target as HTMLSelectElement).value; renderView(); } },
        ...d.projects.map((p) => h('option', { value: p.root, selected: p.root === d.project }, p.path === '.' ? '(repository)' : p.path))))] : []),
      h('div.dactions',
        h('button.tiny.primary#designEdit', { title: 'Edit codeatlas/design.yml (checked before it is saved)', onclick: () => { void editConfig(d.text != null ? d.text : d.defaults, d.text == null ? 'Start from the defaults; remove the comments you do not need.' : ''); } }, d.text == null ? 'Create design.yml…' : 'Edit design.yml…'),
        h('button.tiny#designSuggest', { title: 'Layers from the folder structure and coupling (no AI)', onclick: () => { void editConfig(suggestConfig(r), 'Suggested from the folder structure: order the layers top (depends on others) to bottom.'); } }, 'Suggest from structure'),
        h('button.tiny#designGenerate', { title: 'The assistant reads the code and writes layers with descriptions and tuned limits; you review it before saving', onclick: () => { void generateConfig(); } }, 'Generate with AI…'),
        h('button.tiny#designDiscover', { title: 'Limits calibrated on this codebase (its own numbers, with the common limits as targets), and rules that fit it; nothing changes until you adopt one', onclick: () => commands.run('rules.discover') }, 'Discover limits…')),
      h('div.sec-label', 'Intended architecture'),
      h('p.small', c.description ? c.description : h('span.muted', 'Not described (design.yml ▸ description).')),
      h('div.sec-label', `Layers · ${(c.layerDefs || []).length}`),
      (c.layerDefs || []).length
        ? h('ul.plain-list.layer-list', ...(c.layerDefs || []).map((l, i) => h('li', h('span.dot', { style: { background: LAYER_COLORS[i % LAYER_COLORS.length] } }),
          h('div', h('b', l.name), h('div.small.mono.muted', l.paths.join(', ')), l.description ? h('div.small', l.description) : null))))
        : h('p.muted.small', 'None (default). Without layers only cycles, size and coupling are checked.'),
      c.allow && c.allow.length ? h('div.small', h('b', 'Allowed dependencies: '), c.allow.map((a) => `${a.from} → ${a.to.join(', ')}`).join(' · ')) : h('div.small.muted', (c.layerDefs || []).length ? 'Each layer may use the layers listed after it.' : ''),
      ...((c.forbid || []).length ? [h('div.sec-label', `Forbidden dependencies · ${(c.forbid || []).length}`),
        h('ul.plain-list.small#designForbid', ...(c.forbid || []).map((f) => h('li', h('span.mono', `${f.from.join(', ')} ✕→ ${f.to.join(', ')}`), f.reason ? h('div.muted', f.reason) : null)))] : []),
      h('div.sec-label', 'Limits'),
      h('table.kv-table#designThresholds',
        ...Object.entries(c.thresholds).map(([k, v]) => {
          const why = (c.reasons && (c.reasons as Record<string, string>)[k]) || '';
          return h('tr', { 'data-key': k },
            h('td', h('div', (TH_LABEL[k] || [k])[0]), h('div.muted.small', why || h('span.mono', (TH_LABEL[k] || ['', ''])[1]))),
            h('td.kv-v', h('b', String(v)), h(own.has(k as never) ? 'span.dsrc.project' : 'span.dsrc', own.has(k as never) ? 'project' : 'default'),
              ...(c.targets && (c.targets as Record<string, number>)[k] != null ? [h('div.small.muted', { title: 'design.yml ▸ targets: where this limit should end up' }, `target ${(c.targets as Record<string, number>)[k]}`)] : [])));
        })),
      h('div.sec-label', 'Ignored paths'),
      h('p.small.mono', (c.ignore || []).length ? (c.ignore || []).join(', ') : h('span.muted', 'none')),
      h('details.small', h('summary', 'Default design.yml (what applies without one)'), h('pre.rule-yaml', d.defaults)));
  });
}

/** Edit (or create) the project's design.yml in the text dialog; saves after validation and re-indexes. Lists the health thresholds. */
async function editConfig(text: string, note: string): Promise<void> {
  if (!state.root) return;
  const d = cfgData || await loadConfig();
  if (!d) return;
  const saved = await editText(`${d.text == null ? 'Create' : 'Edit'} ${d.file}`, {
    value: text, ok: 'Save design.yml', label: note || `${d.file} in ${d.project}`,
    note: 'Keys: description, layers [{name, description, paths}], allow [{from, to}], thresholds (functionLines, params, classMembers, fileSymbols, fanOut, cyclomatic, cognitive, crap, maintainability), reasons, ignore. Checked before saving.',
    save: async (t) => { await window.atlas.designConfigWrite(state.root!, d.project, t); return null; },
  });
  if (saved == null) return;
  toast(`Saved ${d.file} — re-analysing…`);
  try { await actions.reindex(); } catch (e) { toast(errText(e), 'error'); }
  sub = 'config';
  renderView();
}

/** Draft design.yml with the AI engine, then review it in the editor. */
async function generateConfig(): Promise<void> {
  if (!state.root) return;
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); void actions.openSettings('ai'); return; }
  const d = cfgData || await loadConfig();
  if (!d) return;
  const req = await askText('Generate design.yml with AI', { label: 'Optional: what should it focus on? The assistant reads the code and writes layers with descriptions and limits with reasons. Nothing is saved until you review it.', placeholder: 'e.g. hexagonal: adapters, application, domain', ok: 'Generate' });
  if (req === null && !window.confirm('Generate without extra instructions?')) return;
  const btn = $('#designGenerate') as HTMLButtonElement | null;
  if (btn) { btn.disabled = true; btn.textContent = 'Generating…'; }
  try {
    const res = await window.atlas.designGenerate(state.root, d.project, req || undefined);
    await editConfig(res.yaml, `Draft from the assistant${res.explanation ? `: ${res.explanation.slice(0, 300)}` : ''}. Review it, then Save.`);
  } catch (e) { toast(errText(e), 'error'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Generate with AI…'; } }
}

/** Design facts of one node for the Inspector (null when there are none); "1 file depends on it" in the singular. Coupling letters (Ca, Ce, I, A, D) explain themselves on hover. */
export function designInfo(id: string): HTMLElement | null {
  const r = report();
  if (!r) return null;
  const rows: HTMLElement[] = [];
  const layer = r.layerOf[id] || r.layerOf[id.split('::')[0]];
  if (layer) rows.push(h('div.small', 'Layer ', h('b', layer)));
  const u = r.units.find((x) => x.id === id);
  /** One coupling measure with its explanation on hover. */
  const cm = (k: string, key: string, v: number) => h('span.cm', { 'data-tip': `${TIPS[key][0]}\n${TIPS[key][1]}` }, `${k} `, h('b', String(v)));
  if (u && u.ca + u.ce > 0) rows.push(h('div.small.cms', cm('Ca', 'ca', u.ca), cm('Ce', 'ce', u.ce), cm('I', 'instability', u.instability), cm('A', 'abstractness', u.abstractness), cm('D', 'distance', u.distance), info('', 'Hover a letter to see what it measures.\nCa / Ce: who depends on it / what it depends on. I: instability. A: abstractness. D: distance from the balance.'), u.distance > 0.7 && u.types > 0 ? h('span.dchip.bad', ' far from the main sequence') : null));
  else if (u) rows.push(h('div.small.muted', 'No dependencies in or out of this folder.'));
  const fcpl = r.fileCoupling[id];
  if (fcpl) rows.push(h('div.small', `${plural(fcpl.ca, 'file')} ${fcpl.ca === 1 ? 'depends' : 'depend'} on it · it depends on ${plural(fcpl.ce, 'file')}`));
  for (const c of r.cycles) if (c.nodes.includes(id)) rows.push(h('div.warn.small', { onclick: () => focusIds(c.nodes) }, `In a dependency cycle of ${plural(c.nodes.length, c.level)} — click to show`));
  for (const x of r.hotspots) if (x.id === id) rows.push(h('div.small', h('span.badge.n', String(x.value)), ` ${{ lines: 'lines', params: 'parameters', members: 'members', symbols: 'functions and types', fanOut: 'functions called', fanIn: 'callers' }[x.metric]} (limit ${x.limit})`));
  for (const p of r.patterns) {
    const role = p.participants.find((x) => x.id === id);
    if (role) rows.push(h('div.small', { onclick: () => focusIds(p.participants.map((x) => x.id)), title: p.participants.map((x) => `${x.role}: ${x.id}`).join('\n') },
      h('span.badge.pattern', p.pattern), ` ${role.role} — ${p.evidence}`));
  }
  if (!rows.length) return null;
  return h('div.sec', h('h4', 'Design'), ...rows);
}

/** One-line design summary for the hover card. */
export function designLine(id: string): string | null {
  const r = report();
  if (!r) return null;
  const bits: string[] = [];
  const pats = r.patterns.filter((p) => p.participants.some((x) => x.id === id)).map((p) => `${p.pattern} (${p.participants.find((x) => x.id === id)!.role})`);
  if (pats.length) bits.push(pats.slice(0, 2).join(', '));
  if (r.cycles.some((c) => c.nodes.includes(id))) bits.push('in a dependency cycle');
  const hs = r.hotspots.filter((x) => x.id === id && x.metric !== 'fanIn');
  if (hs.length) bits.push(hs.map((x) => `${x.value} ${x.metric === 'lines' ? 'lines' : x.metric}`).join(', '));
  if (r.layerOf[id]) bits.push(`layer ${r.layerOf[id]}`);
  return bits.length ? bits.join(' · ') : null;
}

/** Command: open the design.yml editor with a suggestion from the structure (nothing is written until Save). */
export async function createConfig(): Promise<void> {
  const r = report();
  if (!r || !state.root) { toast('Open a repository first', 'error'); return; }
  sub = 'config';
  renderView();
  await editConfig(suggestConfig(r), 'Suggested from the folder structure: order the layers top (depends on others) to bottom.');
}
/** Command: generate design.yml with AI. */
export async function generateDesign(): Promise<void> { sub = 'config'; renderView(); await generateConfig(); }

/** Show the Design view after the index changed. */
export function onIndexChanged(): void {
  if (!$('#designView')) return;
  renderView();
  applyOverlay();
}
