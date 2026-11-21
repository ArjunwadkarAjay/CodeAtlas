/* Code Atlas renderer — Cytoscape graph for one drill-down level. */
(function () {
  'use strict';
  const CA = (window.CA = window.CA || {});

  let cy = null;
  let handlers = {};
  let measureCtx = null;
  let lastLevelKey = null;

  function textWidth(s, bold) {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = `${bold ? '600 ' : ''}11px ${CA.css('--font') || 'sans-serif'}`;
    return measureCtx.measureText(s).width;
  }

  function isDark() { return document.documentElement.dataset.theme === 'dark'; }

  function style() {
    const v = (n) => CA.css(n);
    return [
      { selector: 'node', style: {
        shape: 'round-rectangle',
        'background-color': 'data(tint)',
        'background-fill': 'linear-gradient',
        'background-gradient-direction': 'to-right',
        'background-gradient-stop-colors': 'data(grad)',
        'background-gradient-stop-positions': '0% 5px 5px 100%',
        'border-width': 1,
        'border-color': v('--box-border'),
        label: 'data(label)',
        'text-wrap': 'wrap',
        'text-valign': 'center',
        'text-halign': 'center',
        'font-size': 11,
        'line-height': 1.35,
        color: v('--box-text'),
        width: 'data(w)',
        height: 'data(h)',
        'text-max-width': 'data(w)',
        'corner-radius': 6,
      } },
      { selector: 'node[?test]', style: { 'border-style': 'dashed' } },
      { selector: 'node[?drill]', style: { 'border-width': 1.5 } },
      { selector: 'node[status = "added"]', style: { 'border-color': v('--added'), 'border-width': 2.5, 'background-gradient-stop-colors': 'data(gradAdded)' } },
      { selector: 'node[status = "removed"]', style: { 'border-color': v('--removed'), 'border-width': 2.5, 'border-style': 'dashed', 'background-gradient-stop-colors': 'data(gradRemoved)' } },
      { selector: 'node[status = "modified"]', style: { 'border-color': v('--modified'), 'border-width': 2.5, 'background-gradient-stop-colors': 'data(gradModified)' } },
      { selector: 'node[?changed]', style: { 'border-color': v('--modified'), 'border-width': 2 } },
      { selector: 'node:selected', style: { 'border-color': v('--accent'), 'border-width': 3 } },
      { selector: 'node.heat-0', style: { 'underlay-color': v('--impact-seed'), 'underlay-padding': 7, 'underlay-opacity': 0.55, 'underlay-shape': 'round-rectangle' } },
      { selector: 'node.heat-1', style: { 'underlay-color': v('--impact-1'), 'underlay-padding': 6, 'underlay-opacity': 0.55, 'underlay-shape': 'round-rectangle' } },
      { selector: 'node.heat-2', style: { 'underlay-color': v('--impact-2'), 'underlay-padding': 5, 'underlay-opacity': 0.5, 'underlay-shape': 'round-rectangle' } },
      { selector: 'node.heat-3', style: { 'underlay-color': v('--impact-3'), 'underlay-padding': 4, 'underlay-opacity': 0.5, 'underlay-shape': 'round-rectangle' } },
      { selector: 'edge', style: {
        width: 'data(width)',
        'line-color': 'data(color)',
        'target-arrow-color': 'data(color)',
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.75,
        'curve-style': 'bezier',
        'control-point-step-size': 22,
        label: 'data(label)',
        'font-size': 9,
        color: v('--muted'),
        'text-background-color': v('--canvas'),
        'text-background-opacity': 0.9,
        'text-background-padding': 1,
        'text-rotation': 'autorotate',
        opacity: 0.9,
      } },
      { selector: 'edge[confidence = "ambiguous"]', style: { 'line-style': 'dashed', 'line-color': v('--conf-ambiguous'), 'target-arrow-color': v('--conf-ambiguous') } },
      { selector: 'edge[?cross]', style: { 'line-style': 'dotted', width: 'data(widthCross)' } },
      { selector: 'edge[status = "added"]', style: { 'line-color': v('--added'), 'target-arrow-color': v('--added'), width: 3, 'line-style': 'solid' } },
      { selector: 'edge[status = "removed"]', style: { 'line-color': v('--removed'), 'target-arrow-color': v('--removed'), width: 3, 'line-style': 'dashed' } },
      { selector: 'edge[status = "modified"]', style: { 'line-color': v('--modified'), 'target-arrow-color': v('--modified') } },
      { selector: 'edge.hover', style: { label: 'data(fullLabel)', 'z-index': 10, opacity: 1, color: v('--text') } },
      { selector: 'edge:selected', style: { width: 4, opacity: 1 } },
      { selector: '.faded', style: { opacity: 0.13, 'text-opacity': 0.25 } },
      { selector: 'edge.faded', style: { opacity: 0.06 } },
    ];
  }

  function init(container, h) {
    handlers = h || {};
    cy = window.cytoscape({
      container,
      style: style(),
      wheelSensitivity: 0.25,
      minZoom: 0.08,
      maxZoom: 3,
      boxSelectionEnabled: false,
      selectionType: 'single',
    });
    cy.on('tap', 'node', (e) => handlers.onSelect && handlers.onSelect(e.target.id()));
    cy.on('dbltap', 'node', (e) => handlers.onOpen && handlers.onOpen(e.target.id()));
    cy.on('tap', 'edge', (e) => handlers.onEdge && handlers.onEdge(e.target.data('link')));
    cy.on('tap', (e) => { if (e.target === cy && handlers.onSelect) handlers.onSelect(null); });
    cy.on('mouseover', 'edge', (e) => e.target.addClass('hover'));
    cy.on('mouseout', 'edge', (e) => e.target.removeClass('hover'));
    cy.on('mouseover', 'node', () => { container.style.cursor = 'pointer'; });
    cy.on('mouseout', 'node', () => { container.style.cursor = ''; });
    return cy;
  }

  function nodeData(n, model, badge) {
    const kids = model.childrenOf(n.id).length;
    const name = n.name || n.id;
    const line1 = kids ? `${name} (${kids})` : name;
    let tag = n.kind === 'repository' && n.language ? n.language : n.kind;
    if (n.routes && n.routes.length) tag += ` · ${n.routes[0].method || 'ANY'} ${n.routes[0].path}${n.routes.length > 1 ? ' +' + (n.routes.length - 1) : ''}`;
    let changes = '';
    if (badge && badge.total) {
      const bits = [];
      if (badge.added) bits.push('+' + badge.added);
      if (badge.removed) bits.push('−' + badge.removed);
      if (badge.modified) bits.push('~' + badge.modified);
      changes = '  ' + bits.join(' ');
    }
    const line2 = tag + changes;
    const w = Math.max(64, Math.min(320, Math.max(textWidth(line1, true), textWidth(line2)) + 30));
    const dark = isDark();
    const tint = CA.palette.tint(n.kind, dark);
    const kc = CA.palette.kind(n.kind);
    const g = (c) => `${kc} ${kc} ${c} ${c}`;
    return {
      id: n.id, label: line1 + '\n' + line2, kind: n.kind, status: n.status || null,
      changed: !n.status && badge && badge.total > 0 ? true : undefined,
      test: n.test ? true : undefined, drill: kids > 0 ? true : undefined,
      tint, grad: g(tint),
      gradAdded: g(CA.css('--added-bg')), gradRemoved: g(CA.css('--removed-bg')), gradModified: g(CA.css('--modified-bg')),
      w: Math.round(w), h: 38,
    };
  }

  function edgeData(l, strongestOnly) {
    const w = 1.2 + Math.min(4, Math.log2(1 + l.count) * 0.9);
    const label = l.count > 1 ? (strongestOnly ? String(l.count) : `${l.count}`) : '';
    return {
      id: l.id, source: l.from, target: l.to, relation: l.relation, confidence: l.confidence, status: l.status || null,
      color: CA.palette.rel(l.relation), width: w, widthCross: w + 0.5,
      cross: l.cross ? true : undefined,
      label, fullLabel: `${l.relation.replace('_', ' ')}${l.count > 1 ? ' ×' + l.count : ''}${l.edges > 1 ? ` (${l.edges} links)` : ''}`,
      link: l,
    };
  }

  function layoutOptions(name, nodes, links) {
    const base = { animate: false, fit: true, padding: 40 };
    const sortKey = (n) => ({ repository: 0, package: 1, dir: 1, module: 2, namespace: 2, file: 3 })[n.data('kind')] ?? 5;
    if (name === 'grid' || (name === 'auto' && (links === 0 || links < nodes * 0.15))) {
      return Object.assign(base, { name: 'grid', avoidOverlap: true, avoidOverlapPadding: 26, condense: false, spacingFactor: 1.05,
        sort: (a, b) => sortKey(a) - sortKey(b) || a.data('label').localeCompare(b.data('label')) });
    }
    if (name === 'concentric') return Object.assign(base, { name: 'concentric', minNodeSpacing: 30, concentric: (n) => n.degree(), levelWidth: () => 2 });
    if (name === 'circle') return Object.assign(base, { name: 'circle', avoidOverlap: true, spacingFactor: 1.1 });
    return Object.assign(base, { name: 'dagre', rankDir: name === 'layered' ? 'TB' : 'LR', nodeSep: 18, rankSep: 90, edgeSep: 8, ranker: 'network-simplex' });
  }

  /**
   * Render one level.
   * @param {object} level computeLevel() result
   * @param {object} model
   * @param {{badges?:Map, layout?:string, strongestOnly?:boolean, keepViewport?:boolean}} opts
   */
  function render(level, model, opts) {
    const o = opts || {};
    const badges = o.badges || new Map();
    const els = [];
    for (const n of level.nodes) els.push({ group: 'nodes', data: nodeData(n, model, badges.get(n.id)) });
    for (const l of level.links) els.push({ group: 'edges', data: edgeData(l, o.strongestOnly) });
    const key = level.container + '|' + level.nodes.map((n) => n.id).join(',');
    const sameNodes = key === lastLevelKey && o.keepViewport;
    const positions = sameNodes ? new Map(cy.nodes().map((n) => [n.id(), Object.assign({}, n.position())])) : null;
    const zoom = cy.zoom(), pan = Object.assign({}, cy.pan());
    cy.batch(() => {
      cy.elements().remove();
      cy.add(els);
    });
    if (positions && positions.size) {
      cy.nodes().forEach((n) => { const p = positions.get(n.id()); if (p) n.position(p); });
      cy.zoom(zoom); cy.pan(pan);
    } else {
      cy.layout(layoutOptions(o.layout || 'auto', level.nodes.length, level.links.length)).run();
      if (cy.zoom() > 1.25) { cy.zoom(1.25); cy.center(); }
    }
    lastLevelKey = key;
  }

  function select(id) {
    if (!cy) return;
    cy.elements().removeClass('faded');
    cy.$(':selected').unselect();
    if (!id) return;
    const n = cy.getElementById(id);
    if (!n || n.empty()) return;
    n.select();
    const keep = n.closedNeighborhood();
    cy.elements().not(keep).addClass('faded');
  }

  /** heat: Map visibleNodeId → depth (0 = seed). */
  function setHeat(heat) {
    if (!cy) return;
    cy.nodes().removeClass('heat-0 heat-1 heat-2 heat-3');
    if (!heat) return;
    for (const [id, d] of heat) {
      const n = cy.getElementById(id);
      if (n && !n.empty()) n.addClass('heat-' + Math.min(3, d));
    }
  }

  function restyle() { if (cy) cy.style(style()); }
  function fit() { if (cy) cy.fit(undefined, 40); }
  function has(id) { return cy && !cy.getElementById(id).empty(); }
  function center(id) { const n = cy && cy.getElementById(id); if (n && !n.empty()) cy.animate({ center: { eles: n }, duration: 200 }); }

  CA.graph = { init, render, select, setHeat, restyle, fit, has, center, get cy() { return cy; } };
})();
