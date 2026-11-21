/* Code Atlas renderer — application state and wiring. */
(function () {
  'use strict';
  const CA = (window.CA = window.CA || {});
  const { $, h } = CA;
  const P = CodeAtlas.proposal;
  const M = CodeAtlas.model;
  const A = CodeAtlas.aggregate;

  const state = {
    base: null,            // codeatlas.index/v1 as loaded
    proposals: [],         // normalized proposals
    activeId: '',          // '' none, '__all__' all, else proposal id
    review: {},            // `${proposalId}/${changeId}` → accepted | rejected
    overlay: null,         // proposal.apply() result
    model: null,           // createModel(overlay.index)
    container: '',         // current drill-down level ('' = top)
    selected: null,
    filters: { hiddenKinds: new Set(), hiddenRelations: new Set(), hiddenConfidences: new Set(), showTests: false },
    linksMode: 'strongest',
    layout: 'auto',
    root: null,            // repository root on disk (enables source / tests / editor)
    repo: null,            // folder the user opened
    impact: null,          // last impact result
    impactDepth: 3,
    impactAmbiguous: true,
    settings: {},
  };

  const app = {
    state,
    activeProposals() {
      if (!state.activeId) return [];
      if (state.activeId === '__all__') return state.proposals;
      return state.proposals.filter((p) => p.id === state.activeId);
    },
    reveal, openContainer, focusChange, setReview, showImpact, saveReviewedProposal,
  };
  CA.app = app;

  // ------------------------------------------------------------ core render cycle

  function recompute(opts) {
    if (!state.base) return;
    const active = app.activeProposals();
    state.overlay = active.length
      ? P.apply(state.base, active, { review: state.review })
      : { index: state.base, warnings: [], anchors: [], touched: new Map() };
    state.model = M.createModel(state.overlay.index);
    if (state.container && !state.model.get(state.container)) state.container = '';
    if (state.selected && !state.model.get(state.selected)) state.selected = null;
    CA.filters.render(state, () => renderLevel(true));
    renderLevel(opts && opts.keepViewport);
    CA.sidebar.renderChanges();
    if (state.selected) CA.sidebar.showNode(state.selected);
    if (CA.plan.isOpen()) CA.plan.render();
    renderIndexLine();
  }

  function renderLevel(keepViewport) {
    const model = state.model;
    if (!model) return;
    const level = A.computeLevel(model, state.container, {
      hiddenKinds: state.filters.hiddenKinds,
      hiddenRelations: state.filters.hiddenRelations,
      hiddenConfidences: state.filters.hiddenConfidences,
      showTests: state.filters.showTests,
      strongestOnly: state.linksMode === 'strongest',
    });
    // Mark cross-project links so they draw dotted.
    for (const l of level.links) if (l.relation === 'http_calls' || l.relation === 'messages' || l.relation === 'depends_on') l.cross = true;
    const badges = A.changeBadges(model, level.nodes.map((n) => n.id), state.overlay.anchors);
    CA.graph.render(level, model, { badges, layout: state.layout, strongestOnly: state.linksMode === 'strongest', keepViewport });
    applyHeat();
    if (state.selected && CA.graph.has(state.selected)) CA.graph.select(state.selected);
    const where = state.container ? `in ${model.get(state.container).name}` : 'top level';
    $('#statsLine').textContent = `${model.nodes.size} nodes total · ${level.nodes.length} shown (${where}) · ${level.links.length} of ${level.totalLinks} links`;
    renderCrumbs();
    CA.filters.render(state, () => renderLevel(true));
  }

  function renderCrumbs() {
    const c = $('#crumbs');
    c.textContent = '';
    const model = state.model;
    c.appendChild(h('a', { onclick: () => openContainer('') }, '⌂ Home'));
    if (!state.container) return;
    const chain = model.ancestors(state.container).concat([state.container]);
    chain.forEach((id, i) => {
      c.appendChild(h('span.sep', '/'));
      const n = model.get(id);
      c.appendChild(i === chain.length - 1 ? h('span.current', n.name) : h('a', { onclick: () => openContainer(id) }, n.name));
    });
  }

  function renderIndexLine() {
    const m = state.base && state.base.meta;
    const el = $('#indexLine');
    el.textContent = '';
    if (!m) return;
    const c = m.counts || {};
    const g = m.graph || {};
    const rev = m.rev ? `${m.rev}${m.dirty ? '+dirty' : ''}` : (m.workspace && m.workspace.mode === 'multi' ? `${m.workspace.projects.length} projects` : 'no git');
    const refs = g.referencesSeen ? `${g.referencesLinked}/${g.referencesSeen} refs resolved` : `${c.edges || 0} links`;
    const docs = c.documentable ? ` · docs ${c.documented}/${c.documentable}` : '';
    const links = m.links && (m.links.http || m.links.messages || m.links.packages)
      ? ` · cross-project ${m.links.http} http / ${m.links.messages} topic / ${m.links.packages + m.links.imports} pkg${m.links.httpAmbiguous + m.links.messagesAmbiguous ? ` (${m.links.httpAmbiguous + m.links.messagesAmbiguous} ambiguous)` : ''}` : '';
    el.append('Index @ ', h('b', rev), ` · ${c.nodes || 0} nodes · ${refs}${docs}${links} · ${m.astIndexVersion ? m.astIndexVersion.replace('ast-index ', 'ast-index ') : 'ast-index'}`);
    el.title = `${m.root || ''}\n${m.projectLabel || ''}\nGenerated ${m.generatedAt || ''}${m.workspace ? '\n' + (m.workspace.reason || '') : ''}`;
  }

  // ------------------------------------------------------------ navigation

  function openContainer(id) {
    state.container = id || '';
    state.selected = null;
    renderLevel(false);
    if (id) CA.sidebar.showNode(id); else $('#inspector').innerHTML = '<p class="muted">Click a node to inspect it.</p>';
  }

  function select(id) {
    state.selected = id;
    CA.graph.select(id);
    if (id) CA.sidebar.showNode(id);
    else $('#inspector').innerHTML = '<p class="muted">Click a node to inspect it.</p>';
  }

  function reveal(id) {
    const model = state.model;
    if (!model) return;
    let n = model.get(id);
    if (!n) { CA.toast(`"${id}" is not in the graph`, 'error'); return; }
    // Make sure filters do not hide it.
    if (state.filters.hiddenKinds.has(n.kind)) state.filters.hiddenKinds.delete(n.kind);
    if (n.test && !state.filters.showTests) { state.filters.showTests = true; $('#showTests').checked = true; }
    const parent = n.parent && model.get(n.parent) ? n.parent : '';
    const changed = parent !== state.container;
    state.container = parent;
    state.selected = id;
    renderLevel(!changed);
    CA.graph.select(id);
    CA.graph.center(id);
    CA.sidebar.showNode(id);
  }

  function focusChange(p, c) {
    const id = c.target || (c.node && c.node.id) || (c.edge && c.edge.from);
    if (id && state.model.get(id)) reveal(id);
    CA.sidebar.showChange(p, c);
  }

  function setReview(key, value) {
    if (value) state.review[key] = value; else delete state.review[key];
    recompute({ keepViewport: true });
  }

  // ------------------------------------------------------------ impact heat

  function showImpact(result) {
    state.impact = result;
    applyHeat();
  }

  function applyHeat() {
    const r = state.impact;
    if (!r || !state.model) { CA.graph.setHeat(null); return; }
    const vis = new Map();
    for (const [id, d] of r.heat) {
      const a = state.model.ancestorUnder(id, state.container);
      if (!a) continue;
      vis.set(a, Math.min(vis.has(a) ? vis.get(a) : 99, d));
    }
    CA.graph.setHeat(vis);
  }

  // ------------------------------------------------------------ loading

  const progress = {
    show(msg) { $('#progress').hidden = false; $('#progressText').textContent = msg; },
    hide() { $('#progress').hidden = true; },
  };

  function setIndex(index, opts) {
    if (!index || index.format !== M.INDEX_FORMAT) { CA.toast('Not a Code Atlas index (expected format ' + M.INDEX_FORMAT + ')', 'error'); return; }
    state.base = index;
    state.root = (opts && opts.root) || (index.meta && index.meta.root && /^([A-Za-z]:)?[\\/]/.test(index.meta.root) ? index.meta.root : null);
    state.container = '';
    state.selected = null;
    state.impact = null;
    $('#empty').hidden = true;
    $('#btnReindex').disabled = !state.repo;
    document.title = `Code Atlas — ${index.meta && index.meta.name ? index.meta.name : 'index'}`;
    recompute();
    $('#inspector').innerHTML = '<p class="muted">Click a node to inspect it.</p>';
  }

  async function openRepo(repo, incremental) {
    if (!repo) return;
    state.repo = repo;
    progress.show(`Indexing ${repo}…`);
    $('#btnReindex').disabled = true;
    const off = window.atlas.onProgress((p) => progress.show(p.message));
    try {
      if (!state.base) {
        const cached = await window.atlas.loadCachedIndex(repo);
        if (cached) { setIndex(cached); progress.show('Showing cached index — re-indexing…'); }
      }
      const index = await window.atlas.indexRepo(repo, { incremental: !!incremental });
      const keep = state.container;
      const sel = state.selected;
      setIndex(index);
      if (keep && state.model.get(keep)) { state.container = keep; state.selected = sel && state.model.get(sel) ? sel : null; renderLevel(false); if (state.selected) CA.sidebar.showNode(state.selected); }
      CA.toast(`Indexed ${index.meta.counts.files} files · ${index.meta.counts.symbols} symbols`);
    } catch (e) {
      CA.toast(e.message || String(e), 'error');
    } finally {
      off();
      progress.hide();
      $('#btnReindex').disabled = !state.repo;
    }
  }

  async function chooseAndOpenRepo() {
    const repo = await window.atlas.chooseRepo();
    if (repo) { state.base = null; openRepo(repo); }
  }

  async function loadIndexFile() {
    const res = await window.atlas.openIndexFile();
    if (!res) return;
    state.repo = null;
    setIndex(res.index);
  }

  function addProposal(data, source) {
    const v = P.validate(data);
    if (v.errors.length && !(data && Array.isArray(data.changes))) {
      CA.toast(`${source || 'Proposal'}: ${v.errors[0]}`, 'error');
      return null;
    }
    const p = P.normalize(data);
    p._validation = v;
    p._source = source;
    const i = state.proposals.findIndex((x) => x.id === p.id);
    if (i >= 0) state.proposals[i] = p; else state.proposals.push(p);
    return p;
  }

  function refreshProposalSelect() {
    const sel = $('#proposalSelect');
    sel.textContent = '';
    sel.appendChild(h('option', { value: '' }, state.proposals.length ? 'No proposal (code only)' : 'No proposal'));
    for (const p of state.proposals) sel.appendChild(h('option', { value: p.id, title: p.title }, CA.short(p.title, 48)));
    if (state.proposals.length > 1) sel.appendChild(h('option', { value: '__all__' }, `All proposals (${state.proposals.length})`));
    sel.value = state.activeId;
  }

  async function loadProposals() {
    const files = await window.atlas.openProposalFiles();
    let last = null;
    for (const f of files) {
      if (f.error) { CA.toast(`${f.path}: ${f.error}`, 'error'); continue; }
      last = addProposal(f.data, f.path) || last;
    }
    if (last) {
      state.activeId = last.id;
      refreshProposalSelect();
      recompute({ keepViewport: true });
      const v = last._validation;
      CA.toast(`Loaded "${last.title}" — ${CA.plural(last.changes.length, 'change')}${v.errors.length ? ` · ${v.errors.length} error(s)` : ''}`);
      if (!state.base) CA.toast('Proposal loaded — open a repository or index to see it on the graph');
    }
  }

  async function exportMerged() {
    if (!state.base) return;
    const data = Object.assign({}, state.overlay.index, {
      review: state.review,
      warnings: state.overlay.warnings,
    });
    const name = `${(state.base.meta && state.base.meta.name) || 'codeatlas'}-${state.activeId || 'index'}-merged.json`;
    const p = await window.atlas.saveJSON(name, data);
    if (p) CA.toast(`Saved ${p}`);
  }

  async function saveReviewedProposal(p) {
    const copy = JSON.parse(JSON.stringify(p));
    delete copy._validation; delete copy._source;
    for (const c of copy.changes) {
      const rv = state.review[`${p.id}/${c.id}`];
      if (rv) c.review = rv; else delete c.review;
    }
    const decided = copy.changes.filter((c) => c.review).length;
    if (decided === copy.changes.length && copy.changes.length) copy.status = copy.changes.every((c) => c.review === 'accepted') ? 'approved' : copy.status;
    const out = await window.atlas.saveJSON(`${p.id}.reviewed.json`, copy);
    if (out) CA.toast(`Saved ${out}`);
  }

  // ------------------------------------------------------------ drag & drop

  function setupDrop() {
    window.addEventListener('dragover', (e) => { e.preventDefault(); });
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      let lastProposal = null;
      for (const file of e.dataTransfer.files) {
        if (!/\.json$/i.test(file.name)) continue;
        try {
          const data = JSON.parse(await file.text());
          if (data.format === M.INDEX_FORMAT) { state.repo = null; setIndex(data); }
          else lastProposal = addProposal(data, file.name) || lastProposal;
        } catch (err) { CA.toast(`${file.name}: ${err.message}`, 'error'); }
      }
      if (lastProposal) { state.activeId = lastProposal.id; refreshProposalSelect(); recompute({ keepViewport: true }); }
    });
  }

  // ------------------------------------------------------------ settings & theme

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
    CA.graph.restyle();
    if (state.model) renderLevel(true);
  }

  async function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    state.settings = await window.atlas.setSettings({ theme: next });
  }

  async function openSettings() {
    const dlg = $('#settingsDialog');
    const form = dlg.querySelector('form');
    for (const k of ['astIndexPath', 'testCommand', 'editorCommand', 'impactDepth']) form.elements[k].value = state.settings[k] == null ? '' : state.settings[k];
    const s = await window.atlas.getState();
    $('#settingsBinary').textContent = `ast-index in use: ${s.astIndexBinary}`;
    dlg.returnValue = '';
    dlg.showModal();
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'save') return;
      const patch = {};
      for (const k of ['astIndexPath', 'testCommand', 'editorCommand']) patch[k] = form.elements[k].value.trim();
      patch.impactDepth = Math.max(1, Math.min(8, parseInt(form.elements.impactDepth.value, 10) || 3));
      state.settings = await window.atlas.setSettings(patch);
      state.impactDepth = state.settings.impactDepth;
      CA.toast('Settings saved');
    };
  }

  function showHelp() {
    $('#helpExample').textContent = JSON.stringify({
      format: 'codeatlas.proposal/v1', id: 'add-free-shipping', title: 'Free shipping over $50', status: 'draft',
      plan: { summary: 'Waive shipping when the cart total exceeds $50.', motivation: '…', approach: '…', steps: [{ id: 's1', title: 'Add threshold helper', changes: ['c1', 'c2'] }], risks: ['…'], testing: ['…'] },
      changes: [
        { id: 'c1', op: 'add_node', step: 's1', node: { id: 'web/lib/pricing.ts::qualifiesForFreeShipping', kind: 'function', signature: 'export function qualifiesForFreeShipping(total: number): boolean' }, rationale: 'pure helper, unit tested' },
        { id: 'c2', op: 'add_edge', edge: { from: 'web/lib/pricing.ts::quote', to: 'web/lib/pricing.ts::qualifiesForFreeShipping', relation: 'calls' }, rationale: 'quote() decides shipping' },
      ],
    }, null, 2);
    $('#helpDialog').showModal();
  }

  // ------------------------------------------------------------ boot

  async function boot() {
    CA.graph.init($('#cy'), {
      onSelect: (id) => select(id),
      onOpen: (id) => { if (state.model.hasChildren(id)) openContainer(id); else select(id); },
      onEdge: (link) => { if (link) CA.sidebar.showLink(link); },
    });
    CA.search.init(() => state.model, (id) => reveal(id));

    $('#btnOpenRepo').onclick = chooseAndOpenRepo;
    $('#emptyOpen').onclick = chooseAndOpenRepo;
    $('#btnReindex').onclick = () => openRepo(state.repo, true);
    $('#btnLoadIndex').onclick = loadIndexFile;
    $('#emptyLoad').onclick = loadIndexFile;
    $('#btnLoadProposal').onclick = loadProposals;
    $('#btnPlan').onclick = () => CA.plan.toggle();
    $('#btnTheme').onclick = toggleTheme;
    $('#btnSettings').onclick = openSettings;
    $('#btnExport').onclick = exportMerged;
    $('#layout').onchange = (e) => { state.layout = e.target.value; renderLevel(false); };
    $('#linksMode').onchange = (e) => { state.linksMode = e.target.value; renderLevel(true); };
    $('#showTests').onchange = (e) => { state.filters.showTests = e.target.checked; renderLevel(false); };
    $('#proposalSelect').onchange = (e) => { state.activeId = e.target.value; recompute({ keepViewport: true }); };

    document.addEventListener('keydown', (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' || e.key === 'Backspace') {
        if (CA.plan.isOpen() && e.key === 'Escape') { CA.plan.toggle(false); return; }
        if (state.selected && e.key === 'Escape') { select(null); return; }
        if (state.container && state.model) openContainer(state.model.get(state.container).parent || '');
        e.preventDefault();
      }
    });

    window.atlas.onMenu(({ action, arg }) => {
      const map = {
        openRepo: chooseAndOpenRepo,
        openRecent: () => { state.base = null; openRepo(arg); },
        reindex: () => state.repo && openRepo(state.repo, true),
        loadIndex: loadIndexFile,
        loadProposal: loadProposals,
        exportMerged,
        settings: openSettings,
        toggleTheme,
        togglePlan: () => CA.plan.toggle(),
        up: () => state.container && openContainer(state.model.get(state.container).parent || ''),
        fit: () => CA.graph.fit(),
        help: showHelp,
      };
      if (map[action]) map[action]();
    });

    setupDrop();

    const s = await window.atlas.getState();
    state.settings = s.settings || {};
    state.impactDepth = state.settings.impactDepth || 3;
    applyTheme(state.settings.theme);
    $('#binaryInfo').textContent = `ast-index: ${s.astIndexBinary}`;
    const recent = $('#recentList');
    if ((state.settings.recentRepos || []).length) {
      recent.appendChild(h('h3', 'Recent'));
      for (const r of state.settings.recentRepos) recent.appendChild(h('a', { title: r, onclick: () => openRepo(r) }, r));
    }
    if (s.sampleRepo) {
      const b = $('#emptySample');
      b.hidden = false;
      b.onclick = () => openRepo(s.sampleRepo);
    }
    if (s.startRepo) openRepo(s.startRepo);
  }

  // Expose a few internals for end-to-end tests.
  app.addProposal = (data, src) => { const p = addProposal(data, src); if (p) { state.activeId = p.id; refreshProposalSelect(); recompute({ keepViewport: true }); } return p && p.id; };
  app.setIndex = setIndex;
  app.openRepo = openRepo;

  window.addEventListener('DOMContentLoaded', boot);
})();
