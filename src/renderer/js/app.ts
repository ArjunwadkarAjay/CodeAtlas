/* Code Atlas renderer — application state and wiring (entry module). */
import { $, h, short, plural, toast } from './util.js';
import * as graph from './graphview.js';
import * as filters from './filters.js';
import * as search from './search.js';
import * as sidebar from './sidebar.js';
import * as wiki from './wiki.js';
import * as ai from './ai.js';
import * as plan from './planview.js';
import * as dock from './dock.js';
import * as patterns from './patterns.js';
import { state, actions, type LoadedProposal } from './context.js';
import { createModel, INDEX_FORMAT } from '../../shared/model.js';
import { computeLevel, changeBadges, findingBadges, filterFindings } from '../../shared/aggregate.js';
import { apply as applyProposals, normalize, validate } from '../../shared/proposal.js';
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
  if (state.selected) sidebar.showNode(state.selected);
  if (plan.isOpen()) plan.render();
  renderIndexLine();
}

function renderLevel(keepViewport?: boolean): void {
  const model = state.model;
  if (!model || !state.overlay) return;
  const level = computeLevel(model, state.container, { ...state.filters, strongestOnly: state.linksMode === 'strongest' });
  for (const l of level.links) if (CROSS.has(l.relation)) l.cross = true;
  const badges = changeBadges(model, level.nodes.map((n) => n.id), state.overlay.anchors);
  const fb = state.filters.findingBadges && state.base && state.base.findings
    ? findingBadges(model, level.nodes.map((n) => n.id), filterFindings(state.base.findings, state.filters)) : undefined;
  graph.render(level, model, { badges, findings: fb, layout: state.layout, keepViewport });
  if (state.selected) sidebar.refreshFindings(state.selected);
  applyHeat();
  if (state.selected && graph.has(state.selected)) graph.select(state.selected);
  const where = state.container ? `in ${model.get(state.container)!.name}` : 'top level';
  $('#statsLine').textContent = `${model.nodes.size} nodes total · ${level.nodes.length} shown (${where}) · ${level.links.length} of ${level.totalLinks} links`;
  renderCrumbs();
  filters.render(state, () => renderLevel(true));
}

function renderCrumbs(): void {
  const c = $('#crumbs');
  c.textContent = '';
  const model = state.model!;
  c.appendChild(h('a', { onclick: () => openContainer('') }, '⌂ Home'));
  if (!state.container) return;
  const chain = model.ancestors(state.container).concat([state.container]);
  chain.forEach((id, i) => {
    c.appendChild(h('span.sep', '>'));
    const n = model.get(id)!;
    c.appendChild(i === chain.length - 1 ? h('span.current', n.name) : h('a', { onclick: () => openContainer(id) }, n.name));
  });
}

function renderIndexLine(): void {
  const el = $('#indexLine');
  el.textContent = '';
  const m = state.base && state.base.meta;
  if (!m) return;
  const c = m.counts;
  const g = m.graph;
  const ws = m.workspace;
  const rev = m.rev ? `${m.rev}${m.dirty ? '+dirty' : ''}` : ws && ws.mode === 'multi' ? `${(ws.projects || []).length} projects` : 'no git';
  const refs = g && g.referencesSeen ? `${g.referencesLinked}/${g.referencesSeen} refs resolved` : `${c ? c.edges : 0} links`;
  const docs = c && c.documentable ? ` · docs ${c.documented}/${c.documentable}` : '';
  const lk = m.links;
  const amb = lk ? lk.httpAmbiguous + lk.messagesAmbiguous : 0;
  const links = lk && (lk.http || lk.messages || lk.packages) ? ` · cross-project ${lk.http} http / ${lk.messages} topic / ${lk.packages + lk.imports} pkg${amb ? ` (${amb} ambiguous)` : ''}` : '';
  el.append(state.workspace ? `Workspace ${state.workspace} · ` : '', 'Index @ ', h('b', rev), ` · ${c ? c.nodes : 0} nodes · ${refs}${docs}${links} · ${m.engine ? `ast-grep · ${m.engine.reused} cached / ${m.engine.parsed} parsed` : 'ast-grep'}`);
  el.title = `${m.root || ''}\n${m.projectLabel || ''}\nGenerated ${m.generatedAt || ''}${ws && ws.reason ? '\n' + ws.reason : ''}`;
}

// ------------------------------------------------------------ navigation

function openContainer(id: string): void {
  state.container = id || '';
  state.selected = null;
  renderLevel(false);
  if (id) sidebar.showNode(id); else sidebar.clear();
}

function select(id: string | null): void {
  state.selected = id;
  graph.select(id);
  if (id) sidebar.showNode(id); else sidebar.clear();
}

function reveal(id: string): void {
  const model = state.model;
  if (!model) return;
  const n = model.get(id);
  if (!n) { toast(`"${id}" is not in the graph`, 'error'); return; }
  state.filters.hiddenKinds.delete(n.kind);
  if (n.test && !state.filters.showTests) { state.filters.showTests = true; ($('#showTests') as HTMLInputElement).checked = true; }
  const parent = n.parent && model.get(n.parent) ? n.parent : '';
  const changed = parent !== state.container;
  state.container = parent;
  state.selected = id;
  renderLevel(!changed);
  graph.select(id);
  graph.center(id);
  sidebar.showNode(id);
}

function focusChange(p: LoadedProposal, c: ProposalChange): void {
  const id = c.target || (c.node && c.node.id) || (c.edge && c.edge.from);
  if (id && state.model && state.model.get(id)) reveal(id);
  sidebar.showChange(p, c);
}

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


function showImpact(result: ImpactResult | null): void {
  state.impact = result;
  applyHeat();
}

function applyHeat(): void {
  const r = state.impact;
  const hl = state.highlight;
  if ((!r && !hl) || !state.model) { graph.setHeat(null); return; }
  const vis = new Map<string, number>();
  const put = (id: string, d: number) => {
    const a = state.model!.ancestorUnder(id, state.container);
    if (a) vis.set(a, Math.min(vis.has(a) ? vis.get(a)! : 99, d));
  };
  if (r) for (const [id, d] of r.heat) put(id, d);
  if (hl) for (const id of hl) put(id, 2);
  graph.setHeat(vis);
}

function highlight(ids: Set<string> | null): void {
  state.highlight = ids && ids.size ? ids : null;
  applyHeat();
}

async function reindex(): Promise<void> {
  if (state.repo) await openRepo(state.repo, { incremental: true });
  else if (state.workspace) await openWorkspace(state.workspace, true);
}

// ------------------------------------------------------------ loading

const progress = {
  show(msg: string) { $('#progress').hidden = false; $('#progressText').textContent = msg; },
  hide() { $('#progress').hidden = true; },
};

function isAbsolute(p: string | undefined): boolean { return !!p && /^([A-Za-z]:)?[\\/]/.test(p); }

function setIndex(index: CodeAtlasIndex, opts?: { keepView?: boolean }): void {
  if (!index || index.format !== INDEX_FORMAT) { toast(`Not a Code Atlas index (expected format ${INDEX_FORMAT})`, 'error'); return; }
  const keep = opts && opts.keepView ? { container: state.container, selected: state.selected } : null;
  state.base = index;
  const r = index.meta && index.meta.root;
  state.root = r && (isAbsolute(r) || r.startsWith('workspace:')) ? r : null;
  state.container = '';
  state.selected = null;
  state.impact = null;
  $('#empty').hidden = true;
  ($('#btnReindex') as HTMLButtonElement).disabled = !state.repo;
  document.title = `Code Atlas — ${index.meta && index.meta.name ? index.meta.name : 'index'}`;
  recompute();
  dock.onIndexChanged();
  ai.onIndexChanged();
  if (keep && state.model) {
    if (keep.container && state.model.get(keep.container)) state.container = keep.container;
    if (keep.selected && state.model.get(keep.selected)) state.selected = keep.selected;
    renderLevel(false);
    if (state.selected) sidebar.showNode(state.selected); else sidebar.clear();
  } else sidebar.clear();
}

async function openRepo(repo: string, opts?: { incremental?: boolean; sync?: boolean }): Promise<void> {
  if (!repo) return;
  const keepView = state.repo === repo;
  state.repo = repo;
  state.workspace = null;
  progress.show(`Indexing ${repo}…`);
  ($('#btnReindex') as HTMLButtonElement).disabled = true;
  const off = window.atlas.onProgress((p) => progress.show(p.message));
  try {
    if (!state.base || !keepView) {
      const cached = await window.atlas.loadCachedIndex(repo);
      if (cached) { setIndex(cached); progress.show('Showing cached index — re-indexing…'); }
    }
    const index = await window.atlas.indexRepo(repo, { incremental: !!(opts && opts.incremental), sync: !!(opts && opts.sync) });
    setIndex(index, { keepView: true });
    const c = index.meta.counts;
    toast(c ? `Indexed ${c.files} files · ${c.symbols} symbols` : 'Indexed');
  } catch (e) {
    toast((e as Error).message || String(e), 'error');
  } finally {
    off();
    progress.hide();
    ($('#btnReindex') as HTMLButtonElement).disabled = !state.repo;
  }
}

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

const linkWorkspace = () => wiki.run('link');

async function chooseAndOpenRepo(): Promise<void> {
  const repo = await window.atlas.chooseRepo();
  if (repo) { state.base = null; void openRepo(repo); }
}

async function loadIndexFile(): Promise<void> {
  const res = await window.atlas.openIndexFile();
  if (!res) return;
  state.repo = null;
  state.workspace = null;
  setIndex(res.index);
}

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
  return p;
}

function refreshProposalSelect(): void {
  const sel = $('#proposalSelect') as HTMLSelectElement;
  sel.textContent = '';
  sel.appendChild(h('option', { value: '' }, state.proposals.length ? 'No proposal (code only)' : 'No proposal'));
  for (const p of state.proposals) sel.appendChild(h('option', { value: p.id, title: p.title }, short(p.title, 48)));
  if (state.proposals.length > 1) sel.appendChild(h('option', { value: '__all__' }, `All proposals (${state.proposals.length})`));
  sel.value = state.activeId;
  ($('#btnUnloadProposal') as HTMLButtonElement).hidden = !state.activeId || state.activeId === '__all__';
}

/** Remove a loaded proposal (and everything it drew on the graph). */
function unloadProposal(id: string): void {
  state.proposals = state.proposals.filter((p) => p.id !== id);
  for (const k of Object.keys(state.review)) if (k.startsWith(id + '/')) delete state.review[k];
  if (state.activeId === id || (state.activeId === '__all__' && state.proposals.length < 2)) state.activeId = state.activeId === '__all__' && state.proposals.length ? state.proposals[0].id : '';
  refreshProposalSelect();
  recompute(true);
}

function activate(p: LoadedProposal): void {
  state.activeId = p.id;
  refreshProposalSelect();
  recompute(true);
}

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

async function exportMerged(): Promise<void> {
  if (!state.base || !state.overlay) return;
  const data = { ...state.overlay.index, review: state.review, warnings: state.overlay.warnings };
  const name = `${(state.base.meta && state.base.meta.name) || 'codeatlas'}-${state.activeId || 'index'}-merged.json`;
  const p = await window.atlas.saveJSON(name, data);
  if (p) toast(`Saved ${p}`);
}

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

function applyTheme(theme: string | undefined): void {
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
  graph.restyle();
  dock.retheme();
  if (state.model) renderLevel(true);
}

async function toggleTheme(): Promise<void> {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  state.settings = await window.atlas.setSettings({ theme: next });
}

type SettingField = 'rulesDir' | 'docsRules' | 'showHidden' | 'testCommand' | 'editorCommand' | 'impactDepth' | 'workspaceMode' | 'autoSync' | 'terminalShell' | 'aiProvider' | 'aiModel' | 'aiBaseUrl';

async function openSettings(): Promise<void> {
  const dlg = $('#settingsDialog') as HTMLDialogElement;
  const form = dlg.querySelector('form')!;
  const field = (k: SettingField) => form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement;
  const s = state.settings as AppSettings;
  const st = await window.atlas.getState();
  const prov = field('aiProvider') as HTMLSelectElement;
  prov.textContent = '';
  prov.appendChild(h('option', { value: '' }, 'OpenWiki\'s own configuration (~/.openwiki/.env)'));
  for (const p of st.providers) prov.appendChild(h('option', { value: p.id }, p.label));
  for (const k of ['rulesDir', 'docsRules', 'testCommand', 'editorCommand', 'impactDepth', 'workspaceMode', 'terminalShell', 'aiProvider', 'aiModel', 'aiBaseUrl'] as SettingField[]) field(k).value = s[k] == null ? '' : String(s[k]);
  (field('showHidden') as HTMLInputElement).checked = !!s.showHidden;
  const tokenInput = form.elements.namedItem('aiToken') as HTMLInputElement;
  tokenInput.value = '';
  let clearToken = false;
  const tokenState = () => {
    const p = st.providers.find((x) => x.id === prov.value);
    $('#aiTokenState').textContent = !st.secureStorage ? 'Secure storage unavailable — the token cannot be saved on this system.'
      : clearToken ? 'Token will be removed on save.'
        : st.aiTokenSet ? `A token is saved (encrypted). Leave empty to keep it.${p && p.keyEnv ? ` Passed to OpenWiki / pi as ${p.keyEnv}.` : ''}`
          : p && p.keyEnv ? `Passed to OpenWiki / pi as ${p.keyEnv}, only in the child process environment.` : p && p.note ? `No token: ${p.note}.` : '';
    ($('#aiTokenClear') as HTMLButtonElement).hidden = !st.aiTokenSet || clearToken;
  };
  prov.onchange = tokenState;
  ($('#aiTokenClear') as HTMLButtonElement).onclick = (e) => { e.preventDefault(); clearToken = true; tokenState(); };
  tokenState();
  (field('autoSync') as HTMLInputElement).checked = !!s.autoSync;
  $('#settingsBinary').textContent = `Engine: ${st.engine}`;
  dlg.returnValue = '';
  dlg.showModal();
  dlg.onclose = () => {
    if (dlg.returnValue !== 'save') return;
    void (async () => {
      state.settings = await window.atlas.setSettings({
        rulesDir: field('rulesDir').value.trim(),
        docsRules: field('docsRules').value as AppSettings['docsRules'],
        showHidden: (field('showHidden') as HTMLInputElement).checked,
        testCommand: field('testCommand').value.trim(),
        editorCommand: field('editorCommand').value.trim(),
        impactDepth: Math.max(1, Math.min(8, parseInt(field('impactDepth').value, 10) || 3)),
        workspaceMode: field('workspaceMode').value as AppSettings['workspaceMode'],
        autoSync: (field('autoSync') as HTMLInputElement).checked,
        aiProvider: field('aiProvider').value,
        aiModel: field('aiModel').value.trim(),
        aiBaseUrl: field('aiBaseUrl').value.trim(),
        terminalShell: field('terminalShell').value.trim(),
      });
      state.impactDepth = state.settings.impactDepth || 3;
      try {
        if (tokenInput.value.trim()) await window.atlas.setAiToken(tokenInput.value.trim());
        else if (clearToken) await window.atlas.setAiToken('');
      } catch (err) { toast((err as Error).message, 'error'); }
      tokenInput.value = '';
      toast('Settings saved — re-index to apply indexing options');
    })();
  };
}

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

function renderEmptyState(recent: string[], workspaces: { name: string; repos: string[] }[]): void {
  const box = $('#recentList');
  box.textContent = '';
  if (workspaces.length) {
    box.appendChild(h('h3', 'Workspaces'));
    for (const w of workspaces) box.appendChild(h('a', { title: w.repos.join('\n'), onclick: () => { void openWorkspace(w.name); } }, `${w.name} · ${plural(w.repos.length, 'repo')}`));
  }
  if (recent.length) {
    box.appendChild(h('h3', 'Recent'));
    for (const r of recent) box.appendChild(h('a', { title: r, onclick: () => { void openRepo(r); } }, r));
  }
}

// ------------------------------------------------------------ boot

async function boot(): Promise<void> {
  Object.assign(actions, {
    activeProposals, reveal, openContainer, focusChange, setReview, showImpact, saveReviewedProposal, renderLevel, highlight, reindex,
    addProposal: (data: unknown, src: string) => { const p = addProposal(data, src); if (p) activate(p); return p; },
  });

  graph.init($('#cy'), {
    onSelect: (id) => select(id),
    onOpen: (id) => { if (state.model && state.model.hasChildren(id)) openContainer(id); else select(id); },
    onEdge: (link) => { if (link) sidebar.showLink(link); },
  });
  search.init(() => state.model, (id) => reveal(id));
  dock.init();
  void patterns.init();
  ai.init({ reopenWorkspace: (name) => openWorkspace(name) });
  wiki.init({ openWorkspace, onWorkspacesChanged: (list) => { if (!state.base) renderEmptyState(state.settings.recentRepos || [], list); } });

  const on = (sel: string, fn: () => unknown) => { ($(sel) as HTMLElement).onclick = () => { void fn(); }; };
  on('#btnOpenRepo', chooseAndOpenRepo);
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
  ($('#layout') as HTMLSelectElement).onchange = (e) => { state.layout = (e.target as HTMLSelectElement).value; renderLevel(false); };
  ($('#linksMode') as HTMLSelectElement).onchange = (e) => { state.linksMode = (e.target as HTMLSelectElement).value as 'strongest' | 'all'; renderLevel(true); };
  ($('#showTests') as HTMLInputElement).onchange = (e) => { state.filters.showTests = (e.target as HTMLInputElement).checked; renderLevel(false); };
  ($('#proposalSelect') as HTMLSelectElement).onchange = (e) => { state.activeId = (e.target as HTMLSelectElement).value; recompute(true); };

  document.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if ((a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || document.querySelector('dialog[open]')) return;
    if (a && a.closest('#dock')) return; // keys belong to the terminal / file viewer
    if (e.key === 'Escape' || e.key === 'Backspace') {
      if (plan.isOpen() && e.key === 'Escape') { plan.toggle(false); return; }
      if (state.selected && e.key === 'Escape') { select(null); return; }
      if (state.container && state.model) openContainer(state.model.get(state.container)!.parent || '');
      e.preventDefault();
    }
  });

  window.atlas.onMenu(({ action, arg }: MenuEvent) => {
    const map: Record<string, () => unknown> = {
      openRepo: chooseAndOpenRepo,
      openRecent: () => { state.base = null; return arg && openRepo(arg); },
      reindex: () => state.repo && openRepo(state.repo, { incremental: true }),
      sync: () => state.repo && openRepo(state.repo, { sync: true }),
      openWorkspace: () => arg && openWorkspace(arg),
      linkWorkspace,
      loadIndex: loadIndexFile,
      loadProposal: loadProposals,
      exportMerged,
      settings: openSettings,
      toggleTheme,
      togglePlan: () => plan.toggle(),
      up: () => state.container && state.model && openContainer(state.model.get(state.container)!.parent || ''),
      fit: () => graph.fit(),
      help: showHelp,
      toggleTerminal: () => $('#btnTerminal').click(),
      toggleFiles: () => $('#btnFiles').click(),
      togglePatterns: () => $('#btnPatterns').click(),
      wikiInit: () => wiki.run('init'),
      wikiUpdate: () => wiki.run('update'),
      wikiChat: () => wiki.run('chat'),
      wikiVisualize: () => wiki.run('visualize'),
      wikiIntegrations: () => $('#btnWiki').click(),
    };
    const fn = map[action];
    if (fn) void fn();
  });

  // Auto-sync pushed a fresh index for the open repository.
  window.atlas.onIndexUpdated((e) => {
    if (e.repo !== state.repo) return;
    setIndex(e.index, { keepView: true });
    toast(`Re-indexed after file changes (${e.reason})`);
  });

  setupDrop();

  const s = await window.atlas.getState();
  state.settings = s.settings;
  state.impactDepth = s.settings.impactDepth || 3;
  applyTheme(s.settings.theme);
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
    state, reveal, openContainer, openRepo, setIndex,
    addProposal: (data: unknown, src: string) => { const p = addProposal(data, src); if (p) activate(p); return p && p.id; },
  },
  graph: { get cy() { return graph.instance(); } },
  dock: { openFile: dock.openFile, openTerminal: dock.openTerminal },
  wiki: { run: wiki.run },
};

if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', () => { void boot(); });
else void boot();
