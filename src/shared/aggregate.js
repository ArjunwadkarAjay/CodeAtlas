/*
 * Code Atlas — compute what is visible at one drill-down level.
 *
 * Only the children of the current container are shown. Every underlying
 * edge between two different visible subtrees is rolled up onto the visible
 * boxes and counted.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.CodeAtlas = root.CodeAtlas || {}).aggregate = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const REL_PRIORITY = ['http_calls', 'messages', 'calls', 'renders', 'extends', 'implements', 'overrides', 'instantiates', 'injects', 'throws', 'uses_type', 'writes', 'reads', 'decorated_by', 'uses', 'imports', 'exports', 'depends_on', 'tested_by', 'member'];
  const CONF_RANK = { typed: 3, unique: 2, ambiguous: 1 };

  /**
   * @param {object} model createModel() result
   * @param {string|null} container current level ('' / null = root)
   * @param {object} f filters
   * @param {Set<string>} [f.hiddenKinds]
   * @param {Set<string>} [f.hiddenRelations]
   * @param {Set<string>} [f.hiddenConfidences]
   * @param {boolean} [f.showTests]
   * @param {boolean} [f.strongestOnly]
   * @param {boolean} [f.showRemoved] keep proposal-removed nodes visible (default true)
   */
  function computeLevel(model, container, f) {
    const filters = f || {};
    const hiddenKinds = filters.hiddenKinds || new Set();
    const hiddenRel = filters.hiddenRelations || new Set();
    const hiddenConf = filters.hiddenConfidences || new Set();
    const showTests = !!filters.showTests;
    const key = container || '';

    const visible = [];
    const visibleSet = new Set();
    for (const id of model.childrenOf(key)) {
      const n = model.get(id);
      if (!n) continue;
      if (hiddenKinds.has(n.kind)) continue;
      if (!showTests && n.test) continue;
      if (filters.showRemoved === false && n.status === 'removed') continue;
      visible.push(n);
      visibleSet.add(id);
    }

    // Map every node under the container to its visible ancestor (memoized).
    const memo = new Map();
    const visAncestor = (id) => {
      if (memo.has(id)) return memo.get(id);
      const a = model.ancestorUnder(id, key);
      const r = a && visibleSet.has(a) ? a : null;
      memo.set(id, r);
      return r;
    };

    const groups = new Map(); // a|b|rel → agg
    let totalUnderlying = 0;
    for (const e of model.edges) {
      if (e.relation === 'member') continue;
      if (hiddenRel.has(e.relation)) continue;
      if (hiddenConf.has(e.confidence)) continue;
      if (!showTests) {
        const fn = model.get(e.from), tn = model.get(e.to);
        if ((fn && fn.test) || (tn && tn.test)) continue;
      }
      const a = visAncestor(e.from);
      if (!a) continue;
      const b = visAncestor(e.to);
      if (!b || a === b) continue;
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
      const best = new Map();
      for (const g of links) {
        const pk = g.from + '\u0000' + g.to;
        const cur = best.get(pk);
        if (!cur || better(g, cur)) best.set(pk, g);
      }
      links = [...best.values()];
    }
    return { container: key, nodes: visible, links, totalLinks, totalUnderlying };
  }

  function better(a, b) {
    // Proposal changes always win so they stay visible.
    const sa = a.status ? 1 : 0, sb = b.status ? 1 : 0;
    if (sa !== sb) return sa > sb;
    if (a.count !== b.count) return a.count > b.count;
    return REL_PRIORITY.indexOf(a.relation) < REL_PRIORITY.indexOf(b.relation);
  }

  /**
   * Proposal badge counts per visible node: how many added/removed/modified
   * nodes live in its subtree (including itself).
   */
  function changeBadges(model, visibleIds, anchors) {
    const res = new Map();
    const set = new Set(visibleIds);
    let list = anchors;
    if (!list) {
      list = [];
      for (const n of model.nodes.values()) if (n.status) list.push({ id: n.id, kind: n.status });
    }
    for (const a of list) {
      if (!model.get(a.id)) continue;
      const chain = model.ancestors(a.id).concat([a.id]);
      for (const c of chain) {
        if (!set.has(c)) continue;
        if (!res.has(c)) res.set(c, { added: 0, removed: 0, modified: 0, total: 0 });
        const b = res.get(c);
        b[a.kind] = (b[a.kind] || 0) + 1;
        b.total++;
      }
    }
    return res;
  }

  return { computeLevel, changeBadges, REL_PRIORITY };
});
