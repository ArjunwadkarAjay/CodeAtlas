/* Code Atlas renderer — right sidebar: inspector, impact analysis, tests, proposed changes. */
(function () {
  'use strict';
  const CA = (window.CA = window.CA || {});
  const { h, esc } = CA;

  const app = () => CA.app;
  const CONTAINERISH = new Set(['repository', 'package', 'dir', 'module', 'namespace', 'file']);

  function kindTag(kind) {
    return h('span.kind-tag', h('span.dot', { style: { background: CA.palette.kind(kind) } }), String(kind).replace('_', ' '));
  }
  function confBadge(c) { return h('span.badge.' + (c || 'typed'), c || 'typed'); }
  function section(title, ...kids) { return h('div.sec', h('h4', title), ...kids); }

  function nodeLabel(model, id) {
    const n = model.get(id);
    if (!n) return id;
    if (n.kind === 'file' || n.kind === 'dir' || n.kind === 'repository' || n.kind === 'package') return n.id;
    const i = id.indexOf('::');
    return i >= 0 ? id.slice(i + 2) : n.name;
  }

  // ------------------------------------------------------------ relations

  /** Edges crossing the boundary of `id`'s subtree (or the node's own edges for leaves). */
  function relationsOf(model, id) {
    const n = model.get(id);
    const inside = new Set([id]);
    if (CONTAINERISH.has(n.kind) || model.hasChildren(id)) for (const d of model.descendants(id)) inside.add(d);
    const out = new Map(), inc = new Map();
    const push = (map, rel, other, e) => {
      if (!map.has(rel)) map.set(rel, new Map());
      const g = map.get(rel);
      const cur = g.get(other) || { id: other, count: 0, confidence: 'ambiguous', status: null, detail: null, via: [] };
      cur.count += e.count || 1;
      if (CodeAtlas.model.CONF_RANK[e.confidence] > CodeAtlas.model.CONF_RANK[cur.confidence]) cur.confidence = e.confidence;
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
    // Members (containment) for type-like nodes.
    if (!CONTAINERISH.has(n.kind)) {
      const kids = model.childrenOf(id);
      if (kids.length) {
        const g = new Map();
        for (const k of kids) g.set(k, { id: k, count: 1, confidence: 'typed', status: model.get(k).status || null, via: [] });
        out.set('member', g);
      }
    }
    return { out, inc };
  }

  const OUT_LABEL = {
    calls: 'Calls', renders: 'Renders', instantiates: 'Instantiates', injects: 'Injects', extends: 'Extends', implements: 'Implements',
    overrides: 'Overrides', uses_type: 'Uses types', reads: 'Reads', writes: 'Writes', throws: 'Throws', decorated_by: 'Decorated by',
    uses: 'Uses', imports: 'Imports', exports: 'Re-exports', depends_on: 'Depends on', http_calls: 'HTTP calls', messages: 'Publishes to',
    tested_by: 'Tested by', member: 'Members',
  };
  const IN_LABEL = {
    calls: 'Called by', renders: 'Rendered by', instantiates: 'Instantiated by', injects: 'Injected into', extends: 'Extended by',
    implements: 'Implemented by', overrides: 'Overridden by', uses_type: 'Type used by', reads: 'Read by', writes: 'Written by',
    throws: 'Thrown by', decorated_by: 'Decorates', uses: 'Used by', imports: 'Imported by', exports: 'Re-exported by',
    depends_on: 'Depended on by', http_calls: 'HTTP callers', messages: 'Consumes from', tested_by: 'Tests', member: 'Member of',
  };

  function relGroups(model, map, labels, title) {
    if (!map.size) return null;
    const wrap = h('div.sec', h('h4', title));
    const order = CodeAtlas.aggregate.REL_PRIORITY;
    const rels = [...map.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    for (const rel of rels) {
      const items = [...map.get(rel).values()].sort((a, b) => b.count - a.count);
      const g = h('div.rel-group',
        h('div.rel-head', h('span.swatch', { style: { background: CA.palette.rel(rel) } }), `${labels[rel] || rel}`, h('span.badge.n', String(items.length))));
      const ul = h('ul.rel-list');
      const LIMIT = 12;
      const draw = (all) => {
        ul.textContent = '';
        for (const it of all ? items : items.slice(0, LIMIT)) {
          const other = model.get(it.id);
          const li = h('li', { title: it.id + (it.detail ? `\n${it.detail}` : '') + (it.via.length ? `\nvia ${[...new Set(it.via)].slice(0, 5).join(', ')}` : ''), onclick: () => app().reveal(it.id) },
            other ? h('span.heat', { style: { background: CA.palette.kind(other.kind), borderRadius: '2px' } }) : null,
            h('span.nm', nodeLabel(model, it.id)),
            h('span.where', it.detail || (other && other.kind !== 'file' && other.path ? other.path : '')),
            it.count > 1 ? h('span.badge.n', '×' + it.count) : null,
            it.status ? h('span.status-tag.status-' + it.status, it.status) : confBadge(it.confidence));
          ul.appendChild(li);
        }
        if (!all && items.length > LIMIT) ul.appendChild(h('li', { onclick: () => draw(true) }, h('span.nm', `… ${items.length - LIMIT} more`)));
      };
      draw(false);
      g.appendChild(ul);
      wrap.appendChild(g);
    }
    return wrap;
  }

  // ------------------------------------------------------------ docs

  function docBlock(doc) {
    if (!doc) return null;
    const wrap = h('div.sec', h('h4', 'Documentation', doc.source ? h('span.muted', { title: 'where the docstring was found' }, '· ' + doc.source.replace(':', ' ')) : null));
    if (doc.summary) wrap.appendChild(h('div.doc-summary', doc.summary));
    const rest = (doc.description || '').slice((doc.summary || '').length).trim();
    if (rest) wrap.appendChild(h('div.doc-desc', rest));
    const rows = [];
    for (const p of doc.params || []) rows.push(['param ' + p.name, p.description]);
    for (const r of doc.returns || []) rows.push(['returns' + (r.name ? ' ' + r.name : ''), r.description]);
    for (const t of doc.throws || []) rows.push(['throws ' + t.name, t.description]);
    for (const t of doc.tags || []) rows.push(['@' + t.tag, t.description]);
    if (rows.length) wrap.appendChild(h('table.tags', rows.map(([a, b]) => h('tr', h('td', a), h('td', b || '')))));
    return wrap;
  }

  // ------------------------------------------------------------ proposal changes on a node

  function codeBlock(code) {
    if (!code) return null;
    const box = h('div.code-pair');
    if (code.diff) {
      box.appendChild(h('div.lbl', 'diff'));
      box.appendChild(h('pre.diff', { html: CA.diffHtml(code.diff) }));
    }
    if (code.before && !code.diff) { box.appendChild(h('div.lbl', 'before')); box.appendChild(h('pre', code.before)); }
    if (code.after && !code.diff) { box.appendChild(h('div.lbl', 'after')); box.appendChild(h('pre', code.after)); }
    return box.children.length ? box : null;
  }

  function changeDetail(st, key) {
    const [pid, cid] = key.split('/');
    const p = st.proposals.find((x) => x.id === pid);
    const c = p && p.changes.find((x) => x.id === cid);
    if (!c) return null;
    const step = p.plan && (p.plan.steps || []).find((s) => s.id === c.step || (s.changes || []).includes(c.id));
    const rv = st.review[key];
    return h('div.change.op-' + c.op + (rv ? '.' + rv : ''), { style: { cursor: 'default' } },
      h('div', h('span.op', c.op), ' ', h('span.muted.small', `${p.title} · ${c.id}`), rv ? h('span.status-tag.status-' + (rv === 'accepted' ? 'added' : 'removed'), rv) : null),
      step ? h('div.step-label', 'Step: ' + (step.title || step.id)) : null,
      c.rationale ? h('div.why', c.rationale) : null,
      c.patch ? h('pre.sig', JSON.stringify(c.patch, null, 2)) : null,
      codeBlock(c.code));
  }

  // ------------------------------------------------------------ inspector

  function showNode(id) {
    const st = app().state;
    const model = st.model;
    const n = model && model.get(id);
    const box = CA.$('#inspector');
    box.textContent = '';
    if (!n) { box.appendChild(h('p.muted', 'Click a node to inspect it.')); return; }

    box.appendChild(h('div', kindTag(n.kind), n.status ? h('span.status-tag.status-' + n.status, n.status) : null, n.test ? h('span.badge.n', { style: { marginLeft: '6px' } }, 'test') : null, n.moved ? h('span.badge.n', { style: { marginLeft: '6px' } }, 'moved') : null));
    box.appendChild(h('h2', n.name || n.id));
    box.appendChild(h('div.id', n.id));

    const kv = [];
    if (n.path && n.kind !== 'dir' && n.kind !== 'repository' && n.kind !== 'package') kv.push(['location', `${n.path}${n.line ? ':' + n.line + (n.endLine && n.endLine !== n.line ? '-' + n.endLine : '') : ''}`]);
    if (n.language) kv.push(['language', n.language]);
    if (n.packageName) kv.push(['package', n.packageName]);
    if (n.manifest) kv.push(['manifest', n.manifest]);
    if (n.rev) kv.push(['revision', `${n.rev}${n.dirty ? '+dirty' : ''}${n.branch ? ' (' + n.branch + ')' : ''}`]);
    if (n.qualifiedName) kv.push(['qualified', n.qualifiedName]);
    if (n.externalBases) kv.push(['bases', n.externalBases.map((b) => `${b.relation} ${b.name}`).join(', ')]);
    if (n.routes) kv.push(['routes', n.routes.map((r) => `${r.method || 'ANY'} ${r.path}`).join(', ')]);
    const kids = model.childrenOf(id);
    if (kids.length) {
      const counts = {};
      for (const k of kids) { const kk = model.get(k).kind; counts[kk] = (counts[kk] || 0) + 1; }
      kv.push(['contains', Object.entries(counts).map(([k, c]) => `${c} ${k}`).join(', ')]);
    }
    if (kv.length) box.appendChild(h('dl.kv', kv.flatMap(([k, v]) => [h('dt', k), h('dd', v)])));

    if (n.signature) box.appendChild(section('Signature', h('pre.sig', n.signature)));
    if (n.before && n.before.signature && n.before.signature !== n.signature) box.appendChild(section('Signature before', h('pre.sig', n.before.signature)));
    const docEl = docBlock(n.doc);
    if (docEl) box.appendChild(docEl);
    else if (n.kind !== 'dir' && n.kind !== 'repository' && n.kind !== 'package') box.appendChild(section('Documentation', h('div.muted.small', 'No docstring found.')));

    if (n.ambiguousLinks && n.ambiguousLinks.length) {
      box.appendChild(section('Ambiguous links (not drawn)',
        ...n.ambiguousLinks.slice(0, 8).map((a) => h('div.warn', `${a.relation.replace('_', ' ')} ${a.detail}: `, ...a.candidates.map((c, i) => [i ? ', ' : '', h('button.link', { onclick: () => app().reveal(c) }, nodeLabel(model, c))])))));
    }

    if (n.changes && n.changes.length) {
      const sec = h('div.sec', h('h4', 'Proposed changes'));
      for (const key of [...new Set(n.changes)]) { const d = changeDetail(st, key); if (d) sec.appendChild(d); }
      box.appendChild(sec);
    }

    const actions = h('div.actions',
      model.hasChildren(id) ? h('button', { onclick: () => app().openContainer(id) }, 'Open ▸') : null,
      h('button.primary', { onclick: () => runImpact([id], n.name) }, 'Impact analysis'),
      n.path && n.status !== 'added' && st.root ? h('button', { onclick: () => showSource(n) }, 'Show source') : null,
      n.path && n.status !== 'added' && st.root ? h('button', { onclick: () => window.atlas.openInEditor(st.root, n.path, n.line || 1).catch((e) => CA.toast(e.message, 'error')) }, 'Open in editor') : null);
    box.appendChild(actions);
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

  async function showSource(n) {
    const st = app().state;
    const el = CA.$('#sourceBox');
    el.textContent = 'Loading…';
    try {
      const isFile = n.kind === 'file';
      const from = isFile ? 1 : Math.max(1, (n.line || 1) - 3);
      const to = isFile ? 400 : (n.endLine || n.line || 1) + 1;
      const res = await window.atlas.readSource(st.root, n.path, { from, to });
      if (res.text == null) { el.textContent = 'File too large to preview.'; return; }
      const pre = h('pre.source');
      res.text.split('\n').forEach((l, k) => { pre.appendChild(h('span.ln', String(res.from + k))); pre.appendChild(document.createTextNode(l + '\n')); });
      el.textContent = '';
      el.appendChild(section(`Source · ${n.path}:${res.from}-${res.to}${res.to < res.total ? ' of ' + res.total : ''}`, pre));
    } catch (e) {
      el.textContent = '';
      el.appendChild(h('div.err', e.message));
    }
  }

  function showLink(link) {
    const st = app().state;
    const model = st.model;
    const box = CA.$('#inspector');
    box.textContent = '';
    box.appendChild(h('div', h('span.kind-tag', h('span.dot', { style: { background: CA.palette.rel(link.relation) } }), 'link · ' + link.relation.replace('_', ' '))));
    box.appendChild(h('h2', `${model.get(link.from).name} → ${model.get(link.to).name}`));
    box.appendChild(h('div.id', `${link.edges} underlying link${link.edges === 1 ? '' : 's'}, ${link.count} reference${link.count === 1 ? '' : 's'}`));
    const under = model.edges.filter((e) => e.relation === link.relation &&
      model.ancestorUnder(e.from, st.container) === link.from && model.ancestorUnder(e.to, st.container) === link.to);
    const ul = h('ul.rel-list');
    for (const e of under.slice(0, 200)) {
      ul.appendChild(h('li', { onclick: () => app().reveal(e.from), title: `${e.from} → ${e.to}` },
        h('span.nm', `${nodeLabel(model, e.from)} → ${nodeLabel(model, e.to)}`),
        h('span.where', e.detail || ''),
        e.count > 1 ? h('span.badge.n', '×' + e.count) : null,
        e.status ? h('span.status-tag.status-' + e.status, e.status) : confBadge(e.confidence)));
    }
    box.appendChild(section('Underlying links', ul));
  }

  // ------------------------------------------------------------ impact

  async function runImpact(seedIds, label, opts) {
    const st = app().state;
    const model = st.model;
    const o = opts || {};
    const target = o.target || CA.$('#impactBox');
    if (!target) return;
    const depth = st.impactDepth || 3;
    const result = CodeAtlas.impact.compute(model, seedIds, { depth, includeAmbiguous: st.impactAmbiguous !== false });
    result.seedRoots = seedIds.slice();
    // Ask ast-index for its own blast radius of single symbols and merge.
    if (seedIds.length === 1 && st.root && window.atlas) {
      const n = model.get(seedIds[0]);
      if (n && !CONTAINERISH.has(n.kind) && n.status !== 'added') {
        try {
          const rel = n.path || '';
          const items = await window.atlas.astImpact(st.root, n.name, { depth, inFile: rel.split('/').slice(-2).join('/'), includeAmbiguous: st.impactAmbiguous !== false });
          result.astIndexAdded = CodeAtlas.impact.mergeAstIndex(model, result, items);
        } catch (_) { /* ast-index impact is optional */ }
      }
    }
    app().showImpact(result);
    renderImpact(target, result, label);
  }

  function renderImpact(target, result, label) {
    const st = app().state;
    const model = st.model;
    target.textContent = '';
    const head = h('div.sec', h('h4', 'Impact analysis', h('span.risk.' + result.risk.level, `${result.risk.level} risk`)));
    const controls = h('div.row',
      h('label.check', 'depth ', h('select', { onchange: (e) => { st.impactDepth = +e.target.value; runImpact(result.seedRoots, label, { target }); } },
        [1, 2, 3, 4, 5, 6].map((d) => h('option', { value: d, selected: d === result.depth ? true : null }, String(d))))),
      h('label.check', h('input', { type: 'checkbox', checked: st.impactAmbiguous !== false ? true : null, onchange: (e) => { st.impactAmbiguous = e.target.checked; runImpact(result.seedRoots, label, { target }); } }), 'follow ambiguous'),
      h('button.tiny', { onclick: () => { app().showImpact(null); target.textContent = ''; } }, 'Clear'));
    head.appendChild(controls);
    const prodFiles = result.files.filter((f) => f.depth > 0 && !f.test);
    head.appendChild(h('div.small', `${CA.plural(result.impacted.length, 'symbol')} in ${CA.plural(prodFiles.length, 'file')} depend on ${label || 'this'} (≤ ${result.depth} hops) · ${CA.plural(result.tests.length, 'test file')}` +
      (result.ambiguousHops ? ` · ${result.ambiguousHops} via ambiguous links` : '') + (result.astIndexAdded ? ` · +${result.astIndexAdded} from ast-index` : '')));
    target.appendChild(head);

    for (const lvl of result.levels) {
      const ul = h('ul.rel-list');
      for (const r of lvl.nodes.slice(0, 40)) {
        const n = model.get(r.id);
        ul.appendChild(h('li', { onclick: () => app().reveal(r.id), title: r.via ? `via ${r.via} (${r.relation})` : r.viaName ? `via ${r.viaName} (ast-index)` : '' },
          h('span.heat.heat-' + Math.min(3, lvl.depth)),
          h('span.nm', nodeLabel(model, r.id)),
          h('span.where', n && n.path && n.kind !== 'file' ? n.path : ''),
          r.astIndex ? h('span.badge.n', 'ast-index') : null,
          r.relation ? h('span.badge.n', r.relation.replace('_', ' ')) : null,
          r.confidence === 'ambiguous' ? confBadge('ambiguous') : null));
      }
      if (lvl.nodes.length > 40) ul.appendChild(h('li', h('span.nm.muted', `… ${lvl.nodes.length - 40} more`)));
      target.appendChild(section(`Depth ${lvl.depth} · ${lvl.nodes.length}`, ul));
    }

    if (result.tests.length) {
      const ul = h('ul.rel-list');
      for (const t of result.tests) {
        ul.appendChild(h('li', { onclick: () => app().reveal(t.path) },
          h('span.heat', { style: { background: CA.palette.kind('test') } }),
          h('span.nm', t.path), h('span.where', t.tests.slice(0, 4).join(', ') + (t.tests.length > 4 ? '…' : ''))));
      }
      const testsSec = section('Affected tests', ul);
      if (st.root && window.atlas) {
        const out = h('div#testRun');
        const btn = h('button.primary', { onclick: () => runTests(result.tests, out, btn) }, 'Run affected tests');
        const planBtn = h('button', { onclick: async () => {
          const jobs = await window.atlas.planTests(st.root, result.tests.map((t) => ({ path: t.path, tests: t.tests })));
          out.textContent = '';
          for (const j of jobs) out.appendChild(h('div.job', h('span.st', '•'), h('span', `[${j.cwd}] ${j.display}`)));
        } }, 'Show commands');
        testsSec.appendChild(h('div.actions', btn, planBtn));
        testsSec.appendChild(out);
      }
      target.appendChild(testsSec);
    } else {
      target.appendChild(section('Affected tests', h('div.muted.small', 'No tests reference the impacted code. Consider adding one.')));
    }
  }

  let currentRun = null;
  async function runTests(tests, out, btn) {
    const st = app().state;
    if (currentRun) { await window.atlas.cancelTests(currentRun); return; }
    out.textContent = '';
    const jobsBox = h('div');
    const log = h('pre.test-output');
    out.appendChild(jobsBox);
    out.appendChild(log);
    btn.textContent = 'Cancel';
    const jobEls = [];
    const off = window.atlas.onTestEvent((ev) => {
      if (ev.runId !== currentRun) return;
      if (ev.type === 'start') {
        log.appendChild(document.createTextNode(`$ (${ev.cwd}) ${ev.display}\n`));
        if (jobEls[ev.job]) jobEls[ev.job].querySelector('.st').textContent = '…';
      } else if (ev.type === 'output') {
        log.appendChild(document.createTextNode(ev.chunk));
        log.scrollTop = log.scrollHeight;
      } else if (ev.type === 'jobDone') {
        const el = jobEls[ev.job];
        if (el) { el.classList.add(ev.exitCode === 0 ? 'pass' : 'fail'); el.querySelector('.st').textContent = ev.exitCode === 0 ? '✓' : '✗'; }
        log.appendChild(document.createTextNode(`\n[exit ${ev.exitCode}] ${(ev.durationMs / 1000).toFixed(1)}s\n\n`));
      } else if (ev.type === 'done') {
        off();
        currentRun = null;
        btn.textContent = 'Run affected tests';
        const failed = ev.results.filter((r) => r.exitCode !== 0).length;
        CA.toast(failed ? `${failed} test job(s) failed` : 'All affected tests passed', failed ? 'error' : 'info');
      }
    });
    try {
      const res = await window.atlas.runTests(st.root, tests.map((t) => ({ path: t.path, tests: t.tests })));
      currentRun = res.runId;
      res.jobs.forEach((j, i) => {
        const el = h('div.job', h('span.st', '·'), h('span', `[${j.cwd}] ${j.display}`));
        jobEls[i] = el;
        jobsBox.appendChild(el);
      });
    } catch (e) {
      off();
      btn.textContent = 'Run affected tests';
      out.appendChild(h('div.err', e.message));
    }
  }

  // ------------------------------------------------------------ proposed changes list

  function renderChanges() {
    const st = app().state;
    const list = CA.$('#changeList');
    list.textContent = '';
    const active = app().activeProposals();
    const total = active.reduce((a, p) => a + p.changes.length, 0);
    CA.$('#changeCount').textContent = String(total);
    CA.$('#btnExport').disabled = !st.base;
    if (!active.length) {
      list.appendChild(h('p.muted.small', st.proposals.length ? 'Select a proposal above.' : 'Load a proposal to review its changes.'));
      return;
    }
    const unresolved = new Set((st.overlay && st.overlay.warnings || []).filter((w) => w.change).map((w) => w.proposal + '/' + w.change));
    for (const p of active) {
      const steps = (p.plan && p.plan.steps) || [];
      const stepOf = (c) => steps.find((s) => s.id === c.step || (s.changes || []).includes(c.id));
      let lastStep = null;
      if (active.length > 1) list.appendChild(h('div.step-label', p.title));
      for (const c of p.changes) {
        const s = stepOf(c);
        if (s && s !== lastStep) { list.appendChild(h('div.step-label', (s.title || s.id))); lastStep = s; }
        const key = `${p.id}/${c.id}`;
        const rv = st.review[key];
        const el = h('div.change.op-' + c.op, { onclick: () => app().focusChange(p, c) },
          h('div.op', c.op),
          h('div.target', CodeAtlas.proposal.describe(c)),
          c.rationale ? h('div.why', c.rationale) : null,
          h('div.rv',
            h('button', { class: rv === 'accepted' ? 'on' : null, title: 'Accept', onclick: (e) => { e.stopPropagation(); app().setReview(key, rv === 'accepted' ? null : 'accepted'); } }, '✓'),
            h('button', { class: rv === 'rejected' ? 'on' : null, title: 'Reject (hides it from the merged view)', onclick: (e) => { e.stopPropagation(); app().setReview(key, rv === 'rejected' ? null : 'rejected'); } }, '✕')));
        if (rv) el.classList.add(rv);
        if (unresolved.has(key)) el.classList.add('unresolved');
        list.appendChild(el);
      }
    }
  }

  function showChange(p, c) {
    const box = CA.$('#inspector');
    box.textContent = '';
    const st = app().state;
    box.appendChild(h('div', h('span.kind-tag', 'proposed change')));
    box.appendChild(h('h2', `${c.op} · ${c.id}`));
    box.appendChild(h('div.id', CodeAtlas.proposal.describe(c)));
    const d = changeDetail(st, `${p.id}/${c.id}`);
    if (d) box.appendChild(d);
    const warn = (st.overlay && st.overlay.warnings || []).filter((w) => w.proposal === p.id && w.change === c.id);
    for (const w of warn) box.appendChild(h('div.warn', w.message));
    const ids = [c.target, c.node && c.node.id, c.edge && c.edge.from, c.edge && c.edge.to, c.new_parent].filter(Boolean);
    box.appendChild(h('div.actions', ...[...new Set(ids)].map((id) => h('button', { onclick: () => app().reveal(id) }, 'Show ' + nodeLabel(st.model, id)))));
  }

  CA.sidebar = { showNode, showLink, showChange, renderChanges, runImpact, renderImpact, nodeLabel };
})();
