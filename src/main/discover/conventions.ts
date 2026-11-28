/*
 * Conventions mined from the codebase: what the code almost always does
 * becomes a rule, and the rare exceptions are what it flags (Engler et al.,
 * "Bugs as Deviant Behavior", SOSP 2001; Li & Zhou, PR-Miner, FSE 2005).
 * Nothing is suggested without consensus (Allamanis et al., Naturalize,
 * FSE 2014): a convention needs enough support and at least 95 % agreement.
 *
 *   naming        name style per language and kind (functions, methods, types)
 *   paired calls  "callers of X also call Y" with the callers that do not
 *   layers        the direction folders depend on each other, as design.yml layers
 *
 * Every rule candidate carries generated bad / good examples and is checked
 * against them before it is shown.
 */
import type { CodeAtlasIndex, IndexNode } from '../../shared/types.js';
import type { Candidate } from '../../shared/discover.js';
import { CALLABLE, DEPENDENCY_RELATIONS } from '../../shared/design.js';
import { selfTest } from '../ruleset.js';

/** Minimum support (names, callers, cross-folder dependencies) for a convention. */
export const MIN_SUPPORT = 20;
/** Minimum agreement for a convention. */
export const MIN_CONFIDENCE = 0.95;

/** A name style. */
type Style = 'camelCase' | 'PascalCase' | 'snake_case' | 'UPPER_CASE' | 'mixedCaps';
/** The regex a name of each style matches (leading underscores allowed: private by convention in several languages). */
const STYLE_RE: Record<Style, string> = {
  camelCase: '^_*[a-z][a-zA-Z0-9]*$',
  PascalCase: '^_*[A-Z][a-zA-Z0-9]*$',
  snake_case: '^_*[a-z][a-z0-9_]*$',
  UPPER_CASE: '^_*[A-Z][A-Z0-9_]*$',
  mixedCaps: '^_*[A-Za-z][A-Za-z0-9]*$',
};
/** A good and a bad example name per style. */
const STYLE_EX: Record<Style, [string, string]> = {
  camelCase: ['loadItems', 'load_items'], PascalCase: ['OrderService', 'order_service'], snake_case: ['load_items', 'loadItems'],
  UPPER_CASE: ['MAX_ITEMS', 'maxItems'], mixedCaps: ['LoadItems', 'load_items'],
};

/** The name styles a name fits (a lower-case single word fits camelCase and snake_case). */
export function stylesOf(name: string): Style[] {
  const n = name.replace(/^_+/, '');
  if (!n || /^__.*__$/.test(name) || !/^[A-Za-z]/.test(n)) return [];
  return (Object.keys(STYLE_RE) as Style[]).filter((s) => s !== 'mixedCaps' && new RegExp(STYLE_RE[s]).test(name));
}

/** How a kind group is written in each rule language: node kind, the name node's kind, and a snippet with a name. */
interface Syntax { kinds: string[]; nameKind: string; snippet: (n: string) => string }
const SYNTAX: Record<string, Partial<Record<'function' | 'method' | 'type', Syntax>>> = {
  TypeScript: {
    function: { kinds: ['function_declaration'], nameKind: 'identifier', snippet: (n) => `function ${n}() {}\n` },
    method: { kinds: ['method_definition'], nameKind: 'property_identifier', snippet: (n) => `class A {\n  ${n}() {}\n}\n` },
    type: { kinds: ['class_declaration', 'interface_declaration'], nameKind: 'type_identifier', snippet: (n) => `class ${n} {}\n` },
  },
  JavaScript: {
    function: { kinds: ['function_declaration'], nameKind: 'identifier', snippet: (n) => `function ${n}() {}\n` },
    method: { kinds: ['method_definition'], nameKind: 'property_identifier', snippet: (n) => `class A {\n  ${n}() {}\n}\n` },
    type: { kinds: ['class_declaration'], nameKind: 'identifier', snippet: (n) => `class ${n} {}\n` },
  },
  Python: {
    function: { kinds: ['function_definition'], nameKind: 'identifier', snippet: (n) => `def ${n}():\n    pass\n` },
    type: { kinds: ['class_definition'], nameKind: 'identifier', snippet: (n) => `class ${n}:\n    pass\n` },
  },
  Go: {
    function: { kinds: ['function_declaration'], nameKind: 'identifier', snippet: (n) => `package p\n\nfunc ${n}() {}\n` },
    method: { kinds: ['method_declaration'], nameKind: 'field_identifier', snippet: (n) => `package p\n\ntype T struct{}\n\nfunc (t T) ${n}() {}\n` },
    type: { kinds: ['type_spec'], nameKind: 'type_identifier', snippet: (n) => `package p\n\ntype ${n} struct{}\n` },
  },
  Java: {
    method: { kinds: ['method_declaration'], nameKind: 'identifier', snippet: (n) => `class A {\n  void ${n}() {}\n}\n` },
    type: { kinds: ['class_declaration', 'interface_declaration'], nameKind: 'identifier', snippet: (n) => `class ${n} {}\n` },
  },
  Rust: {
    function: { kinds: ['function_item'], nameKind: 'identifier', snippet: (n) => `fn ${n}() {}\n` },
    type: { kinds: ['struct_item', 'enum_item'], nameKind: 'type_identifier', snippet: (n) => `struct ${n} {}\n` },
  },
  CSharp: {
    method: { kinds: ['method_declaration'], nameKind: 'identifier', snippet: (n) => `class A {\n  void ${n}() {}\n}\n` },
    type: { kinds: ['class_declaration', 'interface_declaration'], nameKind: 'identifier', snippet: (n) => `class ${n} {}\n` },
  },
};
/** Function kinds per rule language (for "inside a function" rules) and a call snippet. */
const FUNCS: Record<string, { kinds: string[]; body: (calls: string[]) => string }> = {
  TypeScript: { kinds: ['function_declaration', 'method_definition', 'arrow_function', 'function_expression'], body: (c) => `function f() {\n${c.map((x) => `  ${x}();\n`).join('')}}\n` },
  JavaScript: { kinds: ['function_declaration', 'method_definition', 'arrow_function', 'function_expression'], body: (c) => `function f() {\n${c.map((x) => `  ${x}();\n`).join('')}}\n` },
  Python: { kinds: ['function_definition'], body: (c) => `def f():\n${c.map((x) => `    ${x}()\n`).join('') || '    pass\n'}` },
  Go: { kinds: ['function_declaration', 'method_declaration'], body: (c) => `package p\n\nfunc f() {\n${c.map((x) => `\t${x}()\n`).join('')}}\n` },
  Java: { kinds: ['method_declaration'], body: (c) => `class A {\n  void f() {\n${c.map((x) => `    ${x}();\n`).join('')}  }\n}\n` },
};
/** The rule language of a file path (TSX and JSX have their own grammars). */
function ruleLang(file: string, indexLang?: string): string | null {
  const ext = (/\.([a-z]+)$/i.exec(file) || [])[1] || '';
  const m: Record<string, string> = { ts: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', tsx: 'Tsx', js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', py: 'Python', go: 'Go', java: 'Java', rs: 'Rust', cs: 'CSharp' };
  return m[ext.toLowerCase()] || (indexLang && SYNTAX[indexLang] ? indexLang : null);
}
/** The syntax table of a rule language (Tsx uses the TypeScript one). */
const syntaxOf = (lang: string) => SYNTAX[lang === 'Tsx' ? 'TypeScript' : lang];
/** The function kinds and call snippet of a rule language. */
const funcsOf = (lang: string) => FUNCS[lang === 'Tsx' ? 'TypeScript' : lang];

/** YAML for a single-quoted scalar. */
const sq = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** A rule id fragment. */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A rule candidate, kept only when its examples pass the self-test. */
function ruleCandidate(c: Omit<Candidate, 'proposal'> & { yaml: string; ruleId: string }): Candidate | null {
  const problems = selfTest(c.yaml);
  if (problems.length) return null;
  const { yaml, ruleId, ...rest } = c;
  return { ...rest, proposal: { ruleYaml: yaml, ruleId } };
}

/** Files of the index by id, and a node's file. */
function filesOf(index: CodeAtlasIndex): Map<string, IndexNode> {
  const m = new Map<string, IndexNode>();
  for (const n of index.nodes) if (n.kind === 'file') m.set(n.id, n);
  return m;
}

/** Naming conventions per rule language and kind group. */
export function mineNaming(index: CodeAtlasIndex, opts: { react?: boolean } = {}): Candidate[] {
  const files = filesOf(index);
  const groups = new Map<string, { lang: string; group: 'function' | 'method' | 'type'; names: { name: string; file: string; line?: number }[] }>();
  for (const n of index.nodes) {
    if (n.test || n.proposed || !n.path || !n.name) continue;
    const group = n.kind === 'function' ? 'function' : n.kind === 'method' ? 'method' : ['class', 'interface', 'struct', 'enum'].includes(n.kind) ? 'type' : null;
    if (!group) continue;
    const f = files.get(n.path);
    let lang = ruleLang(n.path, f && f.language);
    if (!lang) continue;
    if (lang === 'Tsx') lang = 'TypeScript'; // same naming rules; the rule lists both grammars
    const key = `${lang}|${group}`;
    const g = groups.get(key) || { lang, group, names: [] };
    g.names.push({ name: n.name.replace(/^.*[.:]/, ''), file: n.path, line: n.line });
    groups.set(key, g);
  }
  const out: Candidate[] = [];
  for (const g of groups.values()) {
    const syn = syntaxOf(g.lang) && syntaxOf(g.lang)![g.group];
    if (!syn || g.names.length < MIN_SUPPORT) continue;
    // React components are functions written in PascalCase: function naming is not a convention there.
    if (g.group === 'function' && (g.lang === 'TypeScript' || g.lang === 'JavaScript') && opts.react) continue;
    const isGo = g.lang === 'Go';
    const candidates: Style[] = isGo ? ['mixedCaps'] : ['camelCase', 'PascalCase', 'snake_case'];
    let best: { style: Style; fit: number } | null = null;
    for (const s of candidates) {
      const re = new RegExp(STYLE_RE[s]);
      const fit = g.names.filter((x) => re.test(x.name)).length;
      if (!best || fit > best.fit) best = { style: s, fit };
    }
    if (!best) continue;
    const confidence = best.fit / g.names.length;
    if (confidence < MIN_CONFIDENCE) continue;
    const re = new RegExp(STYLE_RE[best.style]);
    const deviants = g.names.filter((x) => !re.test(x.name));
    const [good, bad] = STYLE_EX[best.style];
    const label = { function: 'Function', method: 'Method', type: 'Type' }[g.group];
    const langs = g.lang === 'TypeScript' ? ['TypeScript', 'Tsx'] : [g.lang];
    const ruleId = `convention-${slug(g.group)}-names-${slug(g.lang)}`;
    const yaml = [
      `id: ${ruleId}`,
      langs.length > 1 ? `languages: [${langs.join(', ')}]` : `language: ${g.lang}`,
      'severity: info',
      `message: "${label} names in this project are ${best.style}"`,
      `note: "${best.fit} of ${g.names.length} ${g.group} names (${Math.round(confidence * 100)} %) in this codebase are ${best.style}, e.g. ${good}. Mined by Discover."`,
      'rule:',
      ...(syn.kinds.length > 1 ? ['  any:', ...syn.kinds.map((k) => `    - kind: ${k}`)] : [`  kind: ${syn.kinds[0]}`]),
      '  has:',
      '    field: name',
      `    kind: ${syn.nameKind}`,
      `    not: { regex: ${sq(STYLE_RE[best.style])} }`,
      'metadata:',
      '  codeatlas: { kind: finding, category: project }',
      'examples:',
      `  bad: ${JSON.stringify(syn.snippet(bad))}`,
      `  good: ${JSON.stringify(syn.snippet(good))}`,
      '',
    ].join('\n');
    const c = ruleCandidate({
      id: `rule:${ruleId}`, source: 'convention', kind: 'rule',
      title: `${label} names are ${best.style} (${g.lang})`,
      why: `${Math.round(confidence * 100)} % of the ${g.names.length} ${g.group} names in ${g.lang} are ${best.style}${deviants.length ? `; ${deviants.length} are not` : ''}. A rule keeps new names consistent.`,
      standards: { iso25010: ['analysability'] },
      evidence: { support: g.names.length, confidence, examples: deviants.slice(0, 5).map((d) => ({ file: d.file, line: d.line, text: d.name })) },
      preview: { matches: deviants.length, files: new Set(deviants.map((d) => d.file)).size, sample: deviants.slice(0, 5).map((d) => ({ file: d.file, line: d.line, text: d.name })) },
      severity: 'info', newCodeOnly: deviants.length > 0, confidence: g.names.length >= 100 && confidence >= 0.98 ? 'high' : 'medium',
      yaml, ruleId,
    });
    if (c) out.push(c);
  }
  return out;
}

/** "Callers of X also call Y": pairs with high confidence and lift, and the callers that break them. */
export function minePairs(index: CodeAtlasIndex): Candidate[] {
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  const files = filesOf(index);
  const callees = new Map<string, Set<string>>();
  for (const e of index.edges) {
    if (e.relation !== 'calls' || e.from === e.to || e.confidence === 'ambiguous') continue;
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b || a.test || !CALLABLE.has(a.kind) || !CALLABLE.has(b.kind)) continue;
    let s = callees.get(e.from); if (!s) callees.set(e.from, (s = new Set())); s.add(e.to);
  }
  const callers = new Map<string, Set<string>>();
  for (const [f, cs] of callees) for (const c of cs) { let s = callers.get(c); if (!s) callers.set(c, (s = new Set())); s.add(f); }
  const total = callees.size || 1;
  const out: Candidate[] = [];
  for (const [x, cx] of callers) {
    if (cx.size < MIN_SUPPORT) continue;
    const co = new Map<string, number>();
    for (const f of cx) for (const y of callees.get(f) || []) if (y !== x) co.set(y, (co.get(y) || 0) + 1);
    for (const [y, both] of co) {
      const conf = both / cx.size;
      const cy = callers.get(y)!;
      const lift = conf / (cy.size / total);
      // helpers most code calls (h, log, …) co-occur with everything: not a convention
      if (conf < MIN_CONFIDENCE || lift < 5 || cy.size / total > 0.1) continue;
      // X calling Y itself (or Y calling X) explains the pair; not a convention for callers.
      if ((callees.get(x) || new Set()).has(y) || (callees.get(y) || new Set()).has(x)) continue;
      const nx = byId.get(x)!, ny = byId.get(y)!;
      const deviants = [...cx].filter((f) => !cy.has(f)).map((f) => byId.get(f)!).filter(Boolean);
      if (!deviants.length) continue;
      const f0 = files.get(nx.path || '');
      const lang = ruleLang(nx.path || '', f0 && f0.language);
      const fn = lang && funcsOf(lang);
      if (!lang || !fn) continue;
      const X = nx.name.replace(/^.*[.:]/, ''), Y = ny.name.replace(/^.*[.:]/, '');
      if (!/^[A-Za-z_$][\w$]*$/.test(X) || !/^[A-Za-z_$][\w$]*$/.test(Y)) continue;
      const langs = lang === 'TypeScript' || lang === 'Tsx' ? ['TypeScript', 'Tsx'] : [lang];
      const ruleId = `convention-pair-${slug(X)}-${slug(Y)}`;
      const yaml = [
        `id: ${ruleId}`,
        langs.length > 1 ? `languages: [${langs.join(', ')}]` : `language: ${lang}`,
        'severity: warning',
        `message: "Calls ${X} without ${Y}"`,
        `note: "${both} of ${cx.size} functions that call ${X} also call ${Y} (${Math.round(conf * 100)} %). The ones that do not may have forgotten it. Mined by Discover."`,
        'rule:',
        '  any:',
        ...fn.kinds.map((k) => `    - kind: ${k}`),
        '  has:',
        '    stopBy: end',
        `    any: [ { pattern: ${sq(`${X}($$$)`)} }, { pattern: ${sq(`$O.${X}($$$)`)} } ]`,
        '  not:',
        '    has:',
        '      stopBy: end',
        `      any: [ { pattern: ${sq(`${Y}($$$)`)} }, { pattern: ${sq(`$O.${Y}($$$)`)} } ]`,
        'metadata:',
        '  codeatlas: { kind: finding, category: project }',
        'examples:',
        `  bad: ${JSON.stringify(fn.body([X]))}`,
        `  good: ${JSON.stringify(fn.body([X, Y]))}`,
        '',
      ].join('\n');
      const c = ruleCandidate({
        id: `rule:${ruleId}`, source: 'convention', kind: 'rule',
        title: `Call ${Y} wherever ${X} is called`,
        why: `${Math.round(conf * 100)} % of the ${cx.size} functions that call ${X} also call ${Y} (${lift.toFixed(1)}× more often than other functions do). ${deviants.length === 1 ? 'One does not' : `${deviants.length} do not`}: a possible omission.`,
        standards: { iso25010: ['modifiability'] },
        evidence: { support: cx.size, confidence: conf, examples: deviants.slice(0, 5).map((d) => ({ file: d.path || '', line: d.line, text: d.name })) },
        preview: { matches: deviants.length, files: new Set(deviants.map((d) => d.path)).size, sample: deviants.slice(0, 5).map((d) => ({ file: d.path || '', line: d.line, text: d.name })) },
        severity: 'warning', newCodeOnly: false, confidence: cx.size >= MIN_SUPPORT ? 'high' : 'medium',
        yaml, ruleId,
      });
      if (c) out.push(c);
    }
  }
  return out.sort((a, b) => (b.evidence.support || 0) - (a.evidence.support || 0)).slice(0, 10);
}

/** Folders that are not part of the product's architecture. */
const NOT_LAYERS = /^(tests?|__tests__|spec|e2e|examples?|samples?|docs?|site|scripts|tools|fixtures|bench(marks?)?|vendor|third_party|node_modules|dist|build|out)$/i;

/** The folder level to read layers at: going down while one folder holds most of the code, the first level with 3 to 12 folders holding code. */
function layerFolders(index: CodeAtlasIndex): string[] {
  const dirsWithCode = new Map<string, number>();
  for (const n of index.nodes) if (n.kind === 'file' && n.language && !n.test && n.path && n.fileMetrics && n.fileMetrics.loc > 0) {
    const parts = n.path.split('/');
    for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); dirsWithCode.set(d, (dirsWithCode.get(d) || 0) + 1); }
  }
  /** The code folders directly under a folder (or the top), architecture folders only. */
  const childrenOf = (p: string | null) => [...dirsWithCode.keys()].filter((d) => (p ? d.startsWith(p + '/') && !d.slice(p.length + 1).includes('/') : !d.includes('/')) && !NOT_LAYERS.test(d.split('/').pop() || ''));
  let level = childrenOf(null);
  for (let depth = 0; depth < 5; depth++) {
    const big = level.filter((d) => (dirsWithCode.get(d) || 0) >= 2).sort((a, b) => (dirsWithCode.get(b) || 0) - (dirsWithCode.get(a) || 0));
    const total = big.reduce((t, d) => t + (dirsWithCode.get(d) || 0), 0);
    // one folder holds most of the code (e.g. src/): its sub-folders are the layers
    if (big.length && (dirsWithCode.get(big[0]) || 0) >= 0.7 * total && childrenOf(big[0]).length >= 2) { level = childrenOf(big[0]); continue; }
    return big.length >= 3 ? big.slice(0, 12) : [];
  }
  return [];
}

/** Layers from the direction folders depend on each other, when it holds almost everywhere. */
export function mineLayers(index: CodeAtlasIndex, hasLayers: boolean): Candidate[] {
  if (hasLayers) return [];
  const folders = layerFolders(index);
  if (folders.length < 3) return [];
  /** The layer folder a path is in. */
  const folderOf = (p: string) => folders.find((f) => p === f || p.startsWith(f + '/')) || null;
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  const count = new Map<string, number>();
  const sample = new Map<string, { file: string; line?: number; text: string }[]>();
  let cross = 0;
  for (const e of index.edges) {
    // only links resolved through imports or types: name-only matches would invent dependencies
    if (!DEPENDENCY_RELATIONS.has(e.relation) || (e.relation !== 'imports' && e.confidence !== 'typed')) continue;
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b || !a.path || !b.path || a.test || b.test) continue;
    const fa = folderOf(a.path), fb = folderOf(b.path);
    if (!fa || !fb || fa === fb) continue;
    cross++;
    const k = `${fa}\u0000${fb}`;
    count.set(k, (count.get(k) || 0) + 1);
    const s = sample.get(k) || []; if (s.length < 3) s.push({ file: a.path, line: e.line || a.line, text: `${a.name} → ${b.path}` }); sample.set(k, s);
  }
  if (cross < MIN_SUPPORT) return [];
  // Majority direction per pair; the minority is what the layers would flag.
  const deps = new Map<string, Set<string>>(folders.map((f) => [f, new Set<string>()]));
  let against = 0;
  const flagged: { file: string; line?: number; text: string }[] = [];
  for (let i = 0; i < folders.length; i++) for (let j = i + 1; j < folders.length; j++) {
    const a = folders[i], b = folders[j];
    const ab = count.get(`${a}\u0000${b}`) || 0, ba = count.get(`${b}\u0000${a}`) || 0;
    if (!ab && !ba) continue;
    if (ab >= ba) { deps.get(a)!.add(b); against += ba; if (ba) flagged.push(...(sample.get(`${b}\u0000${a}`) || [])); }
    else { deps.get(b)!.add(a); against += ab; if (ab) flagged.push(...(sample.get(`${a}\u0000${b}`) || [])); }
  }
  // Order top (depends on others) to bottom; a cycle in the majority graph means there is no clean order.
  const order: string[] = [];
  const indeg = new Map(folders.map((f) => [f, 0]));
  for (const [, ds] of deps) for (const d of ds) indeg.set(d, (indeg.get(d) || 0) + 1);
  const queue = folders.filter((f) => indeg.get(f) === 0);
  while (queue.length) { const f = queue.shift()!; order.push(f); for (const d of deps.get(f)!) { indeg.set(d, indeg.get(d)! - 1); if (indeg.get(d) === 0) queue.push(d); } }
  if (order.length !== folders.length) return [];
  const connected = order.filter((f) => deps.get(f)!.size || [...deps.values()].some((s) => s.has(f)));
  if (connected.length < 3) return [];
  const agree = 1 - against / cross;
  if (agree < 0.98) return [];
  /** The layers a folder uses, in words. */
  const uses = (f: string) => [...deps.get(f)!].map((d) => d.split('/').pop()).join(', ');
  const layers = connected.map((f) => ({ name: f.split('/').pop()!, paths: [`${f}/**`], description: deps.get(f)!.size ? `Uses ${uses(f)}.` : 'Used by the layers above; uses none of them.' }));
  if (new Set(layers.map((l) => l.name)).size !== layers.length) layers.forEach((l, i) => { l.name = connected[i].replace(/\//g, '-'); });
  const nameOf = new Map(connected.map((f, i) => [f, layers[i].name]));
  // only the dependencies the code has: the order alone would let a layer use every layer below it
  const allow = connected.map((f) => `  - from: ${nameOf.get(f)}\n    to: [${[...deps.get(f)!].filter((d) => nameOf.has(d)).map((d) => nameOf.get(d)).join(', ')}]`);
  const design = ['layers:', ...layers.map((l) => `  - name: ${l.name}\n    description: ${JSON.stringify(l.description)}\n    paths: [${l.paths.map((p) => JSON.stringify(p)).join(', ')}]`), 'allow:', ...allow].join('\n');
  return [{
    id: `layers:${connected.join(',')}`, source: 'convention', kind: 'layers',
    title: `Layers: ${layers.map((l) => l.name).join(' → ')}`,
    why: `${Math.round(agree * 100)} % of the ${cross} import and type dependencies between these folders already go one way${against ? `; ${against} go the other way and would be flagged` : ''}. Writing down the order and which layer uses which keeps it that way.`,
    standards: { iso25010: ['modularity'], iso5055: ['layer-skipping and layer-violating calls'] },
    evidence: { support: cross, confidence: agree, examples: flagged.slice(0, 5) },
    preview: { matches: against, files: new Set(flagged.map((f) => f.file)).size, sample: flagged.slice(0, 5) },
    proposal: { design },
    severity: 'warning', newCodeOnly: against > 0, confidence: cross >= 100 ? 'high' : 'medium',
  }];
}

/** Every convention candidate of the index. */
export function mineConventions(index: CodeAtlasIndex, o: { react?: boolean; hasLayers?: boolean } = {}): Candidate[] {
  return [...mineLayers(index, !!o.hasLayers), ...mineNaming(index, o), ...minePairs(index)];
}
