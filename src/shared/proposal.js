/*
 * Code Atlas — change proposals (format "codeatlas.proposal/v1").
 *
 * A proposal is a plan document (what / why / how / risks / testing) plus a
 * list of graph changes: add/modify/remove/move nodes and add/remove edges.
 * See schema/proposal.schema.json and docs/PROPOSAL_FORMAT.md.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.CodeAtlas = root.CodeAtlas || {}).proposal = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT = 'codeatlas.proposal/v1';
  const OPS = ['add_node', 'modify_node', 'remove_node', 'move_node', 'add_edge', 'remove_edge'];
  const STATUSES = ['draft', 'ready', 'approved', 'rejected', 'applied'];
  const OP_KIND = { add_node: 'added', remove_node: 'removed', modify_node: 'modified', move_node: 'modified', add_edge: 'added', remove_edge: 'removed' };

  /** Validate a proposal object. Returns { errors: string[], warnings: string[] }. */
  function validate(p) {
    const errors = [], warnings = [];
    if (!p || typeof p !== 'object') return { errors: ['Proposal is not a JSON object'], warnings };
    if (p.format !== FORMAT) {
      if (!p.format) warnings.push(`Missing "format" (expected "${FORMAT}")`);
      else errors.push(`Unsupported format "${p.format}" (expected "${FORMAT}")`);
    }
    if (!p.title) errors.push('Missing "title"');
    if (!p.id) warnings.push('Missing "id" (one will be derived from the title)');
    if (p.status && !STATUSES.includes(p.status)) warnings.push(`Unknown status "${p.status}"`);
    if (!p.plan || typeof p.plan !== 'object') warnings.push('Missing "plan" document');
    else if (!p.plan.summary) warnings.push('Plan has no "summary"');
    if (!Array.isArray(p.changes)) { errors.push('"changes" must be an array'); return { errors, warnings }; }
    const ids = new Set();
    p.changes.forEach((c, i) => {
      const where = `changes[${i}]${c && c.id ? ` (${c.id})` : ''}`;
      if (!c || typeof c !== 'object') { errors.push(`${where}: not an object`); return; }
      if (!OPS.includes(c.op)) { errors.push(`${where}: unknown op "${c.op}"`); return; }
      if (c.id) { if (ids.has(c.id)) errors.push(`${where}: duplicate id`); ids.add(c.id); }
      if (c.op === 'add_node' && !(c.node && c.node.id)) errors.push(`${where}: add_node needs node.id`);
      if ((c.op === 'modify_node' || c.op === 'remove_node' || c.op === 'move_node') && !c.target) errors.push(`${where}: ${c.op} needs "target"`);
      if (c.op === 'move_node' && !c.new_parent) errors.push(`${where}: move_node needs "new_parent"`);
      if ((c.op === 'add_edge' || c.op === 'remove_edge') && !(c.edge && c.edge.from && c.edge.to)) errors.push(`${where}: ${c.op} needs edge.from and edge.to`);
      if (c.op === 'add_edge' && c.edge && !c.edge.relation) warnings.push(`${where}: edge.relation missing, "calls" assumed`);
      if (!c.rationale) warnings.push(`${where}: no rationale`);
    });
    if (p.plan && Array.isArray(p.plan.steps)) {
      for (const s of p.plan.steps) for (const cid of s.changes || []) if (!ids.has(cid)) warnings.push(`plan step "${s.id || s.title}" references unknown change "${cid}"`);
    }
    return { errors, warnings };
  }

  /** Normalize: give every change an id, default fields. Does not mutate the input. */
  function normalize(p) {
    const q = JSON.parse(JSON.stringify(p));
    q.format = q.format || FORMAT;
    q.id = q.id || String(q.title || 'proposal').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    q.status = q.status || 'draft';
    q.plan = q.plan || {};
    q.changes = (q.changes || []).map((c, i) => Object.assign({ id: c.id || `c${i + 1}` }, c));
    return q;
  }

  function parentFromId(id) {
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

  function nameFromId(id) {
    const i = id.indexOf('::');
    if (i >= 0) { const q = id.slice(i + 2); return q.slice(q.lastIndexOf('.') + 1).replace(/@\d+$/, ''); }
    return id.slice(id.lastIndexOf('/') + 1);
  }

  function guessKind(id) {
    if (id.includes('::')) return 'function';
    return /\.[A-Za-z0-9]+$/.test(id.slice(id.lastIndexOf('/') + 1)) ? 'file' : 'dir';
  }

  function relaxedFind(nodes, id) {
    if (nodes.has(id)) return id;
    // Allow targets without the "@line" disambiguator or with a different separator.
    const alt = id.replace(/#/g, '.');
    if (nodes.has(alt)) return alt;
    for (const k of nodes.keys()) if (k.startsWith(id + '@')) return k;
    return null;
  }

  /**
   * Overlay proposals on an index. Returns a new index plus diagnostics.
   * Rejected changes (review[changeId] === 'rejected') are skipped.
   * @param {object} index codeatlas.index/v1
   * @param {object[]} proposals normalized proposals
   * @param {{review?: Object<string,string>}} [opts] review decisions keyed by `${proposalId}/${changeId}`
   */
  function apply(index, proposals, opts) {
    const review = (opts && opts.review) || {};
    const nodes = new Map();
    for (const n of index.nodes) nodes.set(n.id, Object.assign({}, n));
    const edges = index.edges.map((e) => Object.assign({}, e));
    const warnings = [];
    const anchors = []; // {id, kind, proposal, change}
    const touched = new Map(); // node id → [{proposal, change}]
    const touch = (id, p, c) => {
      if (!touched.has(id)) touched.set(id, []);
      touched.get(id).push({ proposal: p.id, change: c.id });
    };

    const ensureParents = (id, p, c) => {
      let parent = parentFromId(id);
      const created = [];
      while (parent && !nodes.has(parent)) {
        const kind = guessKind(parent);
        created.push({ id: parent, kind, name: nameFromId(parent), parent: parentFromId(parent), path: parent.split('::')[0], status: 'added', proposed: true, changes: [`${p.id}/${c.id}`] });
        parent = parentFromId(parent);
      }
      for (const n of created) nodes.set(n.id, n);
      return created;
    };

    for (const p of proposals) {
      const rev = p.base && p.base.index_rev;
      if (rev && index.meta && index.meta.rev && !String(index.meta.rev).startsWith(String(rev)) && !String(rev).startsWith(String(index.meta.rev))) {
        warnings.push({ proposal: p.id, change: null, message: `Proposal was written against ${rev}, index is at ${index.meta.rev}` });
      }
      for (const c of p.changes || []) {
        const key = `${p.id}/${c.id}`;
        if (review[key] === 'rejected') continue;
        const warn = (m) => warnings.push({ proposal: p.id, change: c.id, message: m });
        switch (c.op) {
          case 'add_node': {
            const nd = c.node || {};
            const id = nd.id;
            if (!id) { warn('add_node without node.id'); break; }
            if (nodes.has(id)) {
              warn(`add_node: "${id}" already exists — shown as a modification`);
              const n = nodes.get(id);
              Object.assign(n, pick(nd, ['signature', 'doc', 'kind']), { status: n.status || 'modified' });
              (n.changes = n.changes || []).push(key);
              anchors.push({ id, kind: 'modified', proposal: p.id, change: c.id });
              touch(id, p, c);
              break;
            }
            const parent = nd.parent || parentFromId(id);
            if (parent && !nodes.has(parent)) ensureParents(id, p, c);
            const n = {
              id, kind: nd.kind || guessKind(id), name: nd.name || nameFromId(id), parent: parent || null,
              path: nd.path || id.split('::')[0], line: nd.line, endLine: nd.endLine,
              signature: nd.signature, doc: typeof nd.doc === 'string' ? { text: nd.doc, summary: nd.doc.split(/\n\s*\n/)[0].replace(/\s+/g, ' ') } : nd.doc,
              status: 'added', proposed: true, changes: [key], test: !!nd.test,
            };
            nodes.set(id, n);
            anchors.push({ id, kind: 'added', proposal: p.id, change: c.id });
            touch(id, p, c);
            break;
          }
          case 'modify_node': {
            const id = relaxedFind(nodes, c.target);
            if (!id) { warn(`modify_node: target "${c.target}" not found in index`); break; }
            const n = nodes.get(id);
            n.before = n.before || pick(n, ['name', 'kind', 'signature', 'doc', 'line', 'endLine']);
            const patch = Object.assign({}, c.patch || {});
            if (typeof patch.doc === 'string') patch.doc = { text: patch.doc, summary: patch.doc.split(/\n\s*\n/)[0].replace(/\s+/g, ' ') };
            Object.assign(n, patch);
            if (n.status !== 'added' && n.status !== 'removed') n.status = 'modified';
            (n.changes = n.changes || []).push(key);
            anchors.push({ id, kind: 'modified', proposal: p.id, change: c.id });
            touch(id, p, c);
            break;
          }
          case 'remove_node': {
            const id = relaxedFind(nodes, c.target);
            if (!id) { warn(`remove_node: target "${c.target}" not found in index`); break; }
            const doomed = new Set([id]);
            let grew = true;
            while (grew) {
              grew = false;
              for (const n of nodes.values()) if (n.parent && doomed.has(n.parent) && !doomed.has(n.id)) { doomed.add(n.id); grew = true; }
            }
            for (const d of doomed) {
              const n = nodes.get(d);
              n.status = 'removed';
              (n.changes = n.changes || []).push(key);
            }
            for (const e of edges) if (doomed.has(e.from) || doomed.has(e.to)) { e.status = 'removed'; (e.changes = e.changes || []).push(key); }
            anchors.push({ id, kind: 'removed', proposal: p.id, change: c.id });
            touch(id, p, c);
            break;
          }
          case 'move_node': {
            const id = relaxedFind(nodes, c.target);
            if (!id) { warn(`move_node: target "${c.target}" not found in index`); break; }
            if (!nodes.has(c.new_parent)) {
              // Create the destination (and any missing ancestors) as proposed adds.
              ensureParents(c.new_parent, p, c);
              nodes.set(c.new_parent, {
                id: c.new_parent, kind: guessKind(c.new_parent), name: nameFromId(c.new_parent),
                parent: parentFromId(c.new_parent), path: c.new_parent.split('::')[0],
                status: 'added', proposed: true, changes: [key],
              });
            }
            const n = nodes.get(id);
            n.before = n.before || pick(n, ['name', 'kind', 'signature', 'doc', 'line', 'endLine']);
            n.before.parent = n.parent;
            n.parent = c.new_parent;
            if (n.status !== 'added') n.status = 'modified';
            n.moved = true;
            (n.changes = n.changes || []).push(key);
            anchors.push({ id, kind: 'modified', proposal: p.id, change: c.id });
            touch(id, p, c);
            break;
          }
          case 'add_edge': {
            const ed = c.edge || {};
            const from = relaxedFind(nodes, ed.from), to = relaxedFind(nodes, ed.to);
            if (!from || !to) { warn(`add_edge: ${!from ? `"${ed.from}"` : `"${ed.to}"`} not found (add it with add_node first)`); break; }
            edges.push({ from, to, relation: ed.relation || 'calls', confidence: ed.confidence || 'typed', count: ed.count || 1, status: 'added', proposed: true, changes: [key], rationale: c.rationale });
            anchors.push({ id: from, kind: 'added', proposal: p.id, change: c.id, edge: true });
            touch(from, p, c); touch(to, p, c);
            break;
          }
          case 'remove_edge': {
            const ed = c.edge || {};
            const from = relaxedFind(nodes, ed.from), to = relaxedFind(nodes, ed.to);
            const hits = edges.filter((e) => e.from === from && e.to === to && (!ed.relation || e.relation === ed.relation));
            if (!hits.length) { warn(`remove_edge: no ${ed.relation || ''} edge ${ed.from} → ${ed.to} in index`); break; }
            for (const e of hits) { e.status = 'removed'; (e.changes = e.changes || []).push(key); }
            anchors.push({ id: from, kind: 'removed', proposal: p.id, change: c.id, edge: true });
            touch(from, p, c); touch(to, p, c);
            break;
          }
          default:
            warn(`unknown op "${c.op}"`);
        }
      }
    }

    const merged = Object.assign({}, index, {
      nodes: [...nodes.values()],
      edges,
      proposals: proposals.map((p) => ({ id: p.id, title: p.title, status: p.status, base: p.base })),
    });
    return { index: merged, warnings, anchors, touched };
  }

  function pick(o, keys) {
    const r = {};
    for (const k of keys) if (o[k] !== undefined) r[k] = o[k];
    return r;
  }

  /** Short label for a change (for lists). */
  function describe(c) {
    switch (c.op) {
      case 'add_node': return (c.node && c.node.id) || '?';
      case 'modify_node': case 'remove_node': return c.target || '?';
      case 'move_node': return `${c.target} → ${c.new_parent}`;
      case 'add_edge': case 'remove_edge': return `${c.edge && c.edge.from} -> ${c.edge && c.edge.to} [${(c.edge && c.edge.relation) || 'calls'}]`;
      default: return c.op;
    }
  }

  /** Node ids whose impact should be analysed for a proposal. */
  function impactSeeds(p, index) {
    const ids = new Set(index.nodes.map((n) => n.id));
    const seeds = new Set();
    for (const c of p.changes || []) {
      if ((c.op === 'modify_node' || c.op === 'remove_node' || c.op === 'move_node') && ids.has(c.target)) seeds.add(c.target);
      if ((c.op === 'add_edge' || c.op === 'remove_edge') && c.edge) {
        if (ids.has(c.edge.from)) seeds.add(c.edge.from);
      }
    }
    return [...seeds];
  }

  return { FORMAT, OPS, OP_KIND, validate, normalize, apply, describe, impactSeeds, parentFromId };
});
