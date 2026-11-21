/*
 * Code Atlas — in-memory graph model over a normalized index
 * (format "codeatlas.index/v1", produced by src/main/indexer/build.js).
 *
 * index = {
 *   format, meta,
 *   nodes: [{ id, kind, name, parent, path, line, endLine, signature, doc, test, lang, status? }],
 *   edges: [{ from, to, relation, confidence, resolution?, count, line?, status? }]
 * }
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else (root.CodeAtlas = root.CodeAtlas || {}).model = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const INDEX_FORMAT = 'codeatlas.index/v1';

  /**
   * Relation catalogue. `group` drives the colour family in the UI; `impact`
   * marks relations followed (backwards) by impact analysis; `desc` is shown
   * in tooltips. Order = "strength" for "strongest only" tie-breaks.
   */
  const RELATION_INFO = {
    calls:        { group: 'flow',      impact: true,  desc: 'Function / method call' },
    renders:      { group: 'flow',      impact: true,  desc: 'UI component renders another component (JSX)' },
    instantiates: { group: 'flow',      impact: true,  desc: 'Creates an instance (new X / X(...) / X{...})' },
    injects:      { group: 'flow',      impact: true,  desc: 'Dependency injection (@Inject, Depends, inject(), useContext)' },
    extends:      { group: 'type',      impact: true,  desc: 'Inherits from a class / interface' },
    implements:   { group: 'type',      impact: true,  desc: 'Implements an interface / trait / protocol' },
    overrides:    { group: 'type',      impact: true,  desc: 'Method overrides a method of a base type' },
    uses_type:    { group: 'type',      impact: true,  desc: 'Refers to a type (annotation, parameter, return, generic)' },
    reads:        { group: 'data',      impact: true,  desc: 'Reads a constant / variable / field' },
    writes:       { group: 'data',      impact: true,  desc: 'Assigns a variable / field' },
    http_calls:   { group: 'service',   impact: true,  desc: 'HTTP request to a route served by another service / package' },
    messages:     { group: 'service',   impact: true,  desc: 'Publishes to a queue / topic consumed by another service' },
    throws:       { group: 'flow',      impact: true,  desc: 'Throws / raises an error type' },
    decorated_by: { group: 'meta',      impact: true,  desc: 'Decorated / annotated by' },
    uses:         { group: 'data',      impact: true,  desc: 'Other resolved reference' },
    imports:      { group: 'structure', impact: true,  desc: 'File imports another file' },
    exports:      { group: 'structure', impact: true,  desc: 'File re-exports another file' },
    depends_on:   { group: 'structure', impact: true,  desc: 'Module / package depends on another module' },
    tested_by:    { group: 'test',      impact: false, desc: 'Covered by a test (test references it)' },
    member:       { group: 'structure', impact: false, desc: 'Contains (class → method / field)' },
  };
  const RELATIONS = Object.keys(RELATION_INFO);

  /** Relations followed backwards by impact analysis. */
  const IMPACT_RELATIONS = RELATIONS.filter((r) => RELATION_INFO[r].impact);

  const CONFIDENCES = ['typed', 'unique', 'ambiguous'];

  /**
   * Kind catalogue, from the outermost scope to the innermost. `level` groups
   * kinds for the legend; `container` means it can be drilled into.
   */
  const KIND_INFO = {
    repository:  { level: 'folder',   container: true,  desc: 'Repository / service (indexed separately)' },
    dir:         { level: 'folder',   container: true,  desc: 'Folder' },
    package:     { level: 'folder',   container: true,  desc: 'Package / module root (has a manifest)' },
    module:      { level: 'module',   container: true,  desc: 'Module' },
    namespace:   { level: 'module',   container: true,  desc: 'Namespace' },
    file:        { level: 'file',     container: true,  desc: 'Source file' },
    class:       { level: 'type',     container: true,  desc: 'Class' },
    struct:      { level: 'type',     container: true,  desc: 'Struct' },
    interface:   { level: 'type',     container: true,  desc: 'Interface' },
    trait:       { level: 'type',     container: true,  desc: 'Trait' },
    protocol:    { level: 'type',     container: true,  desc: 'Protocol' },
    enum:        { level: 'type',     container: true,  desc: 'Enum' },
    record:      { level: 'type',     container: true,  desc: 'Record / data class' },
    object:      { level: 'type',     container: true,  desc: 'Object / singleton' },
    impl:        { level: 'type',     container: true,  desc: 'impl / extension block' },
    extension:   { level: 'type',     container: true,  desc: 'Extension' },
    type:        { level: 'type',     container: false, desc: 'Type alias' },
    union:       { level: 'type',     container: false, desc: 'Union' },
    table:       { level: 'type',     container: true,  desc: 'Database table' },
    function:    { level: 'callable', container: false, desc: 'Function' },
    method:      { level: 'callable', container: false, desc: 'Method' },
    constructor: { level: 'callable', container: false, desc: 'Constructor / initializer' },
    accessor:    { level: 'callable', container: false, desc: 'Getter / setter' },
    component:   { level: 'callable', container: false, desc: 'UI component' },
    hook:        { level: 'callable', container: false, desc: 'React-style hook (useX)' },
    test:        { level: 'callable', container: false, desc: 'Test case' },
    macro:       { level: 'callable', container: false, desc: 'Macro' },
    field:       { level: 'value',    container: false, desc: 'Field / property' },
    enum_member: { level: 'value',    container: false, desc: 'Enum member' },
    constant:    { level: 'value',    container: false, desc: 'Constant' },
    variable:    { level: 'value',    container: false, desc: 'Variable' },
    column:      { level: 'value',    container: false, desc: 'Table column' },
  };
  const KINDS = Object.keys(KIND_INFO);

  /** Kinds that can be drilled into even when they are leaves in practice. */
  const CONTAINER_KINDS = new Set(KINDS.filter((k) => KIND_INFO[k].container));

  /** ast-index symbol_edges.confidence (int) → its name. */
  const RESOLUTION_NAMES = ['local', 'scoped', 'import', 'unique', 'ambiguous'];

  /** ast-index resolution → Code Atlas confidence bucket. */
  function confidenceOf(resolution) {
    if (resolution === 'unique') return 'unique';
    if (resolution === 'ambiguous') return 'ambiguous';
    return 'typed';
  }

  const CONF_RANK = { typed: 3, unique: 2, ambiguous: 1 };

  /** Heuristic: is this path a test file / test directory? */
  function isTestPath(p) {
    if (!p) return false;
    return /(^|\/)(__tests__|__mocks__|tests?|specs?|testing|testdata|e2e)(\/|$)/i.test(p) ||
      /\.(test|spec|e2e)\.[^./]+$/i.test(p) ||
      /_(test|spec)\.[^./]+$/i.test(p) ||
      /(^|\/)test_[^/]+\.py$/i.test(p) ||
      /(^|\/)conftest\.py$/i.test(p) ||
      /[A-Za-z0-9](Test|Tests|Spec|IT)\.(java|kt|kts|scala|groovy|cs|swift|dart|php)$/.test(p) ||
      /\.t$/.test(p);
  }

  function fileOfId(id) {
    const i = id.indexOf('::');
    return i < 0 ? id : id.slice(0, i);
  }

  /**
   * Build lookup structures over an index.
   * Returns an object with nodes (Map), children (Map parentKey → ids),
   * out/in adjacency (Map id → edges) and helpers.
   */
  function createModel(index) {
    const nodes = new Map();
    const children = new Map(); // '' = root
    const out = new Map();
    const inc = new Map();
    for (const n of index.nodes || []) nodes.set(n.id, n);
    for (const n of nodes.values()) {
      const key = n.parent && nodes.has(n.parent) ? n.parent : '';
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(n.id);
    }
    const order = (a, b) => {
      const A = nodes.get(a), B = nodes.get(b);
      const ka = A.kind === 'dir' ? 0 : A.kind === 'file' ? 1 : 2;
      const kb = B.kind === 'dir' ? 0 : B.kind === 'file' ? 1 : 2;
      if (ka !== kb) return ka - kb;
      if (ka === 2 && (A.line || 0) !== (B.line || 0)) return (A.line || 0) - (B.line || 0);
      return A.name.localeCompare(B.name);
    };
    for (const list of children.values()) list.sort(order);

    const edges = (index.edges || []).filter((e) => nodes.has(e.from) && nodes.has(e.to));
    for (const e of edges) {
      if (!out.has(e.from)) out.set(e.from, []);
      if (!inc.has(e.to)) inc.set(e.to, []);
      out.get(e.from).push(e);
      inc.get(e.to).push(e);
    }

    const depthCache = new Map();
    function depth(id) {
      if (depthCache.has(id)) return depthCache.get(id);
      const n = nodes.get(id);
      const d = !n || !n.parent || !nodes.has(n.parent) ? 0 : depth(n.parent) + 1;
      depthCache.set(id, d);
      return d;
    }

    function ancestors(id) {
      const res = [];
      let n = nodes.get(id);
      while (n && n.parent && nodes.has(n.parent)) {
        res.unshift(n.parent);
        n = nodes.get(n.parent);
      }
      return res;
    }

    /** Ancestor of `id` (or id itself) that is a direct child of `container` (''/null = root). */
    function ancestorUnder(id, container) {
      const key = container || '';
      let cur = id;
      let n = nodes.get(cur);
      while (n) {
        const p = n.parent && nodes.has(n.parent) ? n.parent : '';
        if (p === key) return cur;
        if (!p) return null;
        cur = p;
        n = nodes.get(cur);
      }
      return null;
    }

    function childrenOf(id) {
      return children.get(id || '') || [];
    }

    function descendants(id) {
      const res = [];
      const stack = [...childrenOf(id)];
      while (stack.length) {
        const c = stack.pop();
        res.push(c);
        for (const g of childrenOf(c)) stack.push(g);
      }
      return res;
    }

    function hasChildren(id) {
      return childrenOf(id).length > 0;
    }

    /** Counts per kind / relation / confidence (for the filter chips). */
    function stats() {
      const kinds = Object.create(null), relations = Object.create(null), confidences = Object.create(null);
      for (const n of nodes.values()) kinds[n.kind] = (kinds[n.kind] || 0) + 1;
      for (const e of edges) {
        relations[e.relation] = (relations[e.relation] || 0) + 1;
        confidences[e.confidence] = (confidences[e.confidence] || 0) + 1;
      }
      return { kinds, relations, confidences };
    }

    /** Simple ranked search over names, ids and docstrings. */
    function search(query, limit) {
      const q = (query || '').trim().toLowerCase();
      if (!q) return [];
      const res = [];
      for (const n of nodes.values()) {
        const name = (n.name || '').toLowerCase();
        const id = n.id.toLowerCase();
        let score = 0;
        if (name === q) score = 100;
        else if (name.startsWith(q)) score = 80;
        else if (name.includes(q)) score = 60;
        else if (id.includes(q)) score = 40;
        else if (n.doc && n.doc.text && n.doc.text.toLowerCase().includes(q)) score = 20;
        if (!score) continue;
        if (n.kind === 'dir' || n.kind === 'file') score -= 5;
        if (n.test) score -= 10;
        res.push({ id: n.id, score });
      }
      res.sort((a, b) => b.score - a.score || a.id.length - b.id.length);
      return res.slice(0, limit || 20).map((r) => nodes.get(r.id));
    }

    return {
      index, meta: index.meta || {}, nodes, edges, out, in: inc, children,
      depth, ancestors, ancestorUnder, childrenOf, descendants, hasChildren, stats, search,
      get: (id) => nodes.get(id),
    };
  }

  return {
    INDEX_FORMAT, RELATIONS, RELATION_INFO, IMPACT_RELATIONS, CONFIDENCES, KINDS, KIND_INFO, CONTAINER_KINDS,
    RESOLUTION_NAMES, CONF_RANK, confidenceOf, isTestPath, fileOfId, createModel,
  };
});
