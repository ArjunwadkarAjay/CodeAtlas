/*
 * Code Atlas — impact analysis (blast radius).
 *
 * Reverse breadth-first search over incoming dependency edges: everything
 * that calls / uses / extends / instantiates / imports a changed symbol,
 * transitively, up to `depth` hops. Collects impacted files and the tests
 * that cover any impacted symbol.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.CodeAtlas = root.CodeAtlas || {}).impact = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_RELATIONS = ['http_calls', 'messages', 'calls', 'renders', 'instantiates', 'injects', 'extends', 'implements', 'overrides', 'uses_type', 'reads', 'writes', 'throws', 'decorated_by', 'uses', 'imports', 'exports', 'depends_on'];

  /**
   * @param {object} model createModel() result
   * @param {string[]} seedIds changed nodes
   * @param {{depth?:number, includeAmbiguous?:boolean, relations?:string[], includeMembers?:boolean}} [opts]
   */
  function compute(model, seedIds, opts) {
    const o = opts || {};
    const maxDepth = o.depth == null ? 3 : o.depth;
    const rels = new Set(o.relations || DEFAULT_RELATIONS);
    const includeAmbiguous = o.includeAmbiguous !== false;
    const includeMembers = o.includeMembers !== false;

    // Seeds: the node plus (for containers) everything inside it.
    const seeds = new Set();
    for (const id of seedIds) {
      if (!model.get(id)) continue;
      seeds.add(id);
      if (includeMembers) for (const d of model.descendants(id)) seeds.add(d);
    }

    const reached = new Map(); // id → {id, depth, via, relation, confidence}
    let frontier = [...seeds];
    for (const s of seeds) reached.set(s, { id: s, depth: 0, via: null, relation: null, confidence: 'typed' });
    let ambiguousHops = 0;

    for (let d = 1; d <= maxDepth && frontier.length; d++) {
      const next = [];
      for (const id of frontier) {
        for (const e of model.in.get(id) || []) {
          if (!rels.has(e.relation)) continue;
          if (e.status === 'removed') continue;
          if (e.confidence === 'ambiguous') {
            if (!includeAmbiguous) continue;
          }
          const src = e.from;
          if (reached.has(src)) continue;
          if (e.confidence === 'ambiguous') ambiguousHops++;
          // A caller inside a container also impacts nothing more by itself; we
          // follow symbols, and file-level `imports` edges for file seeds.
          reached.set(src, { id: src, depth: d, via: id, relation: e.relation, confidence: e.confidence });
          next.push(src);
        }
      }
      frontier = next;
    }

    // Tests: tested_by edges from any reached node, and test nodes reached directly.
    const testSyms = new Map();
    const consider = (testId, coveredId, depth) => {
      const t = model.get(testId);
      if (!t) return;
      if (!testSyms.has(testId)) testSyms.set(testId, { id: testId, covers: new Set(), depth });
      const ts = testSyms.get(testId);
      ts.covers.add(coveredId);
      ts.depth = Math.min(ts.depth, depth);
    };
    for (const r of reached.values()) {
      const n = model.get(r.id);
      if (n && n.test) consider(r.id, r.via || r.id, r.depth);
      for (const e of model.out.get(r.id) || []) if (e.relation === 'tested_by') consider(e.to, r.id, r.depth);
      // file-level coverage of the file containing the reached symbol
      if (n && n.kind !== 'file' && n.kind !== 'dir' && model.get(n.path)) {
        for (const e of model.out.get(n.path) || []) if (e.relation === 'tested_by') consider(e.to, n.path, r.depth + 0.5);
      }
    }

    const testFiles = new Map();
    for (const t of testSyms.values()) {
      const n = model.get(t.id);
      const file = n.kind === 'file' ? n.id : n.path;
      if (!file) continue;
      if (!testFiles.has(file)) testFiles.set(file, { path: file, tests: [], depth: t.depth });
      const tf = testFiles.get(file);
      if (n.kind !== 'file') tf.tests.push(n.name);
      tf.depth = Math.min(tf.depth, t.depth);
    }

    const impacted = [...reached.values()].filter((r) => r.depth > 0);
    const byDepth = [];
    for (const r of impacted) {
      (byDepth[r.depth] = byDepth[r.depth] || []).push(r);
    }
    const files = new Map();
    for (const r of reached.values()) {
      const n = model.get(r.id);
      if (!n || n.kind === 'dir') continue;
      const p = n.kind === 'file' ? n.id : n.path;
      if (!p) continue;
      if (!files.has(p)) files.set(p, { path: p, depth: r.depth, symbols: 0, test: !!(model.get(p) || {}).test });
      const f = files.get(p);
      f.depth = Math.min(f.depth, r.depth);
      f.symbols++;
    }

    // Risk: fan-in weighted by proximity, plus breadth across files.
    const prodImpacted = impacted.filter((r) => !(model.get(r.id) || {}).test);
    const prodFiles = [...files.values()].filter((f) => !f.test && f.depth > 0);
    let score = 0;
    for (const r of prodImpacted) score += 1 / r.depth;
    score += prodFiles.length * 0.5;
    const level = score >= 12 ? 'high' : score >= 4 ? 'medium' : 'low';

    return {
      seeds: [...seeds],
      depth: maxDepth,
      impacted,
      levels: byDepth.map((list, d) => ({ depth: d, nodes: list || [] })).filter((l) => l.depth > 0),
      files: [...files.values()].sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)),
      tests: [...testFiles.values()].sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)),
      testSymbols: [...testSyms.values()].map((t) => ({ id: t.id, depth: t.depth, covers: [...t.covers] })),
      ambiguousHops,
      risk: { score: Math.round(score * 10) / 10, level },
      heat: new Map([...reached.values()].map((r) => [r.id, r.depth])),
    };
  }

  /** Merge `ast-index graph impact` items ({depth, symbol:{name,path,line}}) into a result. */
  function mergeAstIndex(model, result, items) {
    let added = 0;
    const byLoc = new Map();
    for (const n of model.nodes.values()) if (n.path && n.line) byLoc.set(n.path + ':' + n.line, n.id);
    for (const it of items || []) {
      const s = it.symbol || {};
      const id = byLoc.get(s.path + ':' + s.line);
      if (!id) continue;
      const existing = result.impacted.find((r) => r.id === id);
      if (existing) { existing.astIndex = true; continue; }
      if (result.seeds.includes(id)) continue;
      const r = { id, depth: it.depth || 1, via: null, relation: 'uses', confidence: it.confidence === 'ambiguous' ? 'ambiguous' : 'typed', astIndex: true, viaName: it.via };
      result.impacted.push(r);
      result.heat.set(id, r.depth);
      let lvl = result.levels.find((l) => l.depth === r.depth);
      if (!lvl) { lvl = { depth: r.depth, nodes: [] }; result.levels.push(lvl); result.levels.sort((a, b) => a.depth - b.depth); }
      lvl.nodes.push(r);
      added++;
    }
    return added;
  }

  return { compute, mergeAstIndex, DEFAULT_RELATIONS };
});
