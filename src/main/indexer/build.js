'use strict';
/*
 * Turn raw ast-index rows into a normalized Code Atlas index.
 *
 * Pure function (no I/O except the injected `readSource`), so it is unit
 * testable with fixture rows. Input rows come from `ast-index query` against
 * the tables `files`, `symbols`, `symbol_edges` and `inheritance`.
 */
const path = require('path');
const docstrings = require('../../shared/docstrings.js');
const M = require('../../shared/model.js');

/** ast-index kinds that are not graph nodes (imports become file→file edges). */
const SKIP_KINDS = new Set(['import', 'package', 'from', 'include', 'using', 'require', 'use']);

const CLASSLIKE = new Set(['class', 'struct', 'interface', 'enum', 'object', 'trait', 'protocol', 'record', 'impl', 'extension', 'module', 'namespace']);

const LANG_BY_EXT = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', kts: 'Kotlin', swift: 'Swift', m: 'Objective-C', mm: 'Objective-C',
  rb: 'Ruby', cs: 'C#', cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++', h: 'C/C++', c: 'C', scala: 'Scala', php: 'PHP', dart: 'Dart',
  pl: 'Perl', pm: 'Perl', lua: 'Lua', ex: 'Elixir', exs: 'Elixir', sh: 'Bash', bash: 'Bash', sql: 'SQL', r: 'R', groovy: 'Groovy',
  vue: 'Vue', svelte: 'Svelte', proto: 'Protobuf', gd: 'GDScript', lisp: 'Lisp', bsl: 'BSL',
};

function extOf(p) {
  const m = /\.([^./]+)$/.exec(p);
  return m ? m[1].toLowerCase() : '';
}

/** Normalize an ast-index kind given its signature, name, container and file. */
function normalizeKind(kind, signature, parentKind, name, filePath) {
  const sig = signature || '';
  const nm = name || '';
  const fp = filePath || '';
  let k = (kind || 'symbol').toLowerCase().replace(/[\s-]+/g, '_');
  const ALIASES = {
    typealias: 'type', type_alias: 'type', typedef: 'type', func: 'function', fn: 'function', def: 'function',
    subroutine: 'function', sub: 'function', procedure: 'function', const: 'constant', var: 'variable', let: 'variable',
    enumconstant: 'enum_member', enum_constant: 'enum_member', enumcase: 'enum_member', enum_case: 'enum_member', case: 'enum_member',
    data_class: 'record', dataclass: 'record', singleton: 'object', companion_object: 'object', mixin: 'trait',
    ctor: 'constructor', init: 'constructor', initializer: 'constructor', getter: 'accessor', setter: 'accessor',
    annotation: 'interface', delegate: 'type', schema: 'namespace', message: 'struct', service: 'interface', rpc: 'method',
    attribute: 'field', member: 'field', module_attribute: 'constant',
  };
  if (ALIASES[k]) k = ALIASES[k];
  if (k === 'class') {
    if (/\bstruct\b/.test(sig) && !/\bclass\b/.test(sig)) k = 'struct';
    else if (/\b(function|func|def|fn)\b|=>/.test(sig) && !/\bclass\b/.test(sig)) k = 'function'; // TSX components reported as class
    else if (/\benum\b/.test(sig) && !/\bclass\b/.test(sig)) k = 'enum';
    else if (/\b(data|record)\s+class\b|\brecord\b/.test(sig)) k = 'record';
    else if (/\btrait\b/.test(sig)) k = 'trait';
    else if (/\bprotocol\b/.test(sig)) k = 'protocol';
    else if (/\bobject\b/.test(sig) && !/\bclass\b/.test(sig)) k = 'object';
  }
  if (k === 'type' && /=\s*[^=]*\|/.test(sig)) k = 'union';
  const inType = CLASSLIKE.has(parentKind);
  if (inType) {
    if (parentKind === 'enum' && (k === 'property' || k === 'variable' || k === 'constant' || k === 'field')) return 'enum_member';
    if (k === 'function' || k === 'method') {
      if (/^(constructor|__init__|__new__|init|initialize|new)$/.test(nm) || /\bconstructor\s*\(/.test(sig)) return 'constructor';
      if (/^\s*(?:(?:public|private|protected|static|override)\s+)*(get|set)\s+\w+\s*\(/.test(sig) || /@(property|\w+\.setter)/.test(sig)) return 'accessor';
      k = 'method';
    } else if (k === 'property' || k === 'variable') {
      k = /\b(get|set)\s*[({]/.test(sig) ? 'accessor' : 'field';
    }
  }
  if (k === 'property' && !inType) k = /\bconst\b|^[A-Z][A-Z0-9_]+$/.test(sig.includes('const') ? 'const' : nm) ? 'constant' : 'variable';
  if (k === 'variable' && /^[A-Z][A-Z0-9_]{1,}$/.test(nm)) k = 'constant';
  if (k === 'function') {
    const test = M.isTestPath(fp);
    if (test && /^(test|Test|it_|should)|^test_|Test[A-Z_]/.test(nm)) return 'test';
    if (/\.(tsx|jsx)$/.test(fp) && /^[A-Z]/.test(nm)) return 'component';
    if (/\.(vue|svelte)$/.test(fp) && /^[A-Z]/.test(nm)) return 'component';
    if (/\.(m?[jt]sx?)$/.test(fp) && /^use[A-Z0-9]/.test(nm)) return 'hook';
    if (/^\s*(macro_rules!|#define\s+\w+\()/.test(sig)) return 'macro';
  }
  if (k === 'macro_rules') k = 'macro';
  return k;
}

const TYPE_KINDS = new Set(['class', 'struct', 'interface', 'trait', 'protocol', 'enum', 'record', 'object', 'type', 'union', 'table', 'component', 'impl', 'extension']);
const VALUE_KINDS = new Set(['constant', 'variable', 'field', 'enum_member', 'column', 'accessor']);
const CALLABLE_KINDS = new Set(['function', 'method', 'constructor', 'hook', 'macro', 'test']);

/**
 * Classify one resolved reference edge by looking at the source line.
 * @returns {string} relation name (see RELATION_INFO in shared/model.js)
 */
function classifyReference(lineText, targetName, targetKind) {
  const t = lineText || '';
  const name = String(targetName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!name) return 'uses';
  const re = (src) => new RegExp(src);
  const isType = TYPE_KINDS.has(targetKind) || CLASSLIKE.has(targetKind);
  // Decorators / annotations: @Name or @Name(...) at the start of the line, #[name], [Name]
  if (re('^\\s*@' + name + '\\b').test(t) || re('^\\s*#\\[' + name + '\\b').test(t) || re('^\\s*\\[' + name + '\\b').test(t)) {
    return /@(Inject|Autowired)\b/.test(t) ? 'injects' : 'decorated_by';
  }
  if (/@Inject\b|@Autowired\b|\binject\s*\(|\bDepends\s*\(|\buseContext\s*\(|\bprovide\s*\(|\bResolve\s*</.test(t) && re('\\b' + name + '\\b').test(t)) return 'injects';
  if (re('\\bimplements\\b[^{]*\\b' + name + '\\b').test(t) || re('\\bimpl\\s+(?:<[^>]*>\\s*)?' + name + '\\b[^{]*\\bfor\\b').test(t)) return 'implements';
  if (re('\\bextends\\b[^{]*\\b' + name + '\\b').test(t)) return targetKind === 'interface' && !/\binterface\b/.test(t) ? 'implements' : 'extends';
  if (re('^\\s*(?:export\\s+)?(?:abstract\\s+|data\\s+|open\\s+|sealed\\s+|final\\s+)*(?:class|struct|interface|trait|protocol|object|enum)\\s+\\w+[^{(]*[(:<][^{]*\\b' + name + '\\b').test(t)) {
    return targetKind === 'interface' || targetKind === 'protocol' || targetKind === 'trait' ? 'implements' : 'extends';
  }
  if (re('\\b(throw|raise)\\s+(?:new\\s+)?(?:[\\w.]+\\.)?' + name + '\\b').test(t) || re('\\bthrows\\s+[\\w., ]*\\b' + name + '\\b').test(t)) return 'throws';
  if (re('\\bnew\\s+(?:[\\w.]+\\.)?' + name + '\\b').test(t)) return 'instantiates';
  if (re('<' + name + '[\\s/>]').test(t) && targetKind !== 'type' && targetKind !== 'interface') return 'renders'; // JSX
  if (re('\\b' + name + '\\s*(?:<[^>()]*>)?\\s*\\(').test(t) && !re('(?:def|function|func|fn)\\s+' + name).test(t)) {
    return isType ? 'instantiates' : 'calls';
  }
  if (isType && re('\\b' + name + '\\s*\\{').test(t) && !re('(type|struct|class|interface|enum)\\s+' + name).test(t) && !re(':\\s*' + name + '\\s*\\{').test(t)) return 'instantiates';
  if (CALLABLE_KINDS.has(targetKind) && re('\\.' + name + '\\b').test(t)) return 'calls';
  if (isType) return 'uses_type';
  if (VALUE_KINDS.has(targetKind)) {
    // assignment (but not ==, ===, =>, <=, >=, !=)
    if (re('\\b' + name + '\\s*(?:\\[[^\\]]*\\]\\s*)?(?:[-+*/%&|^]|<<|>>|\\?\\?|\\*\\*)?=(?![=>])').test(t) || re('(\\+\\+|--)\\s*(?:[\\w.]+\\.)?' + name + '\\b|\\b' + name + '\\s*(\\+\\+|--)').test(t)) return 'writes';
    return 'reads';
  }
  if (CALLABLE_KINDS.has(targetKind)) return 'calls'; // passed as a callback / referenced
  return 'uses';
}

/** Resolve an import specifier to an indexed file path. */
function resolveImport(spec, fromFile, filesSet, filesByDir) {
  if (!spec) return null;
  const s = spec.replace(/^['"]|['"]$/g, '');
  const dir = path.posix.dirname(fromFile);
  const candidates = [];
  if (s.startsWith('.')) {
    const base = path.posix.normalize(path.posix.join(dir, s));
    candidates.push(base);
    for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.py', '.rb', '.dart']) candidates.push(base + ext);
    for (const idx of ['/index.ts', '/index.tsx', '/index.js', '/__init__.py']) candidates.push(base + idx);
    for (const c of candidates) if (filesSet.has(c)) return c;
    return null;
  }
  // Python dotted module / Java-ish package path / alias like "@/lib/x" or "~/x".
  let p = s.replace(/^[@~]\//, '').replace(/^@[\w-]+\//, '');
  const dotted = /^[\w.]+$/.test(p) && p.includes('.') && !/\.(ts|tsx|js|jsx|py|go|rb)$/.test(p);
  if (dotted) p = p.replace(/\./g, '/');
  const suffixes = [p, p + '.py', p + '/__init__.py', p + '.ts', p + '.tsx', p + '.js', p + '.jsx', p + '.rb', p + '.kt', p + '.java', p + '.rs'];
  const matches = [];
  for (const f of filesSet) {
    for (const suf of suffixes) {
      if (f === suf || f.endsWith('/' + suf)) { matches.push(f); break; }
    }
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    // Prefer the closest to the importing file.
    matches.sort((a, b) => commonPrefix(b, fromFile) - commonPrefix(a, fromFile) || a.length - b.length);
    return matches[0];
  }
  // Go: import path's last segments match a directory → pick a file there.
  const segs = p.split('/');
  for (let k = Math.min(3, segs.length); k >= 1; k--) {
    const tail = segs.slice(-k).join('/');
    for (const [d, list] of filesByDir) {
      if (d === tail || d.endsWith('/' + tail)) return list[0];
    }
  }
  return null;
}

function commonPrefix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Build the normalized index.
 * @param {object} raw
 * @param {Array<{id:number,path:string,root_path?:string}>} raw.files
 * @param {Array<{id:number,file_id:number,name:string,qualified_name?:string,kind:string,line:number,end_line?:number,parent_id?:number,signature?:string}>} raw.symbols
 * @param {Array<{source_id:number,target_id:number,confidence:number,candidates:number,ref_count:number,line:number}>} raw.edges
 * @param {Array<{child_id:number,parent_name:string,kind:string}>} raw.inheritance
 * @param {object} [raw.meta] extra meta (rev, dirty, root, astIndexVersion, ...)
 * @param {(relPath:string)=>string|null} [readSource] returns file text
 */
function buildIndex(raw, readSource) {
  const read = readSource || (() => null);
  const nodes = new Map();
  const edges = new Map(); // key → edge
  const fileRows = new Map();
  const filesSet = new Set();
  const filesByDir = new Map();
  const sourceCache = new Map();
  let docCount = 0, docTotal = 0;

  const linesOf = (p) => {
    if (!sourceCache.has(p)) {
      let txt = null;
      try { txt = read(p); } catch (_) { txt = null; }
      sourceCache.set(p, txt == null ? null : String(txt).split(/\r?\n/));
    }
    return sourceCache.get(p);
  };

  const addNode = (n) => { nodes.set(n.id, n); return n; };
  const addEdge = (from, to, relation, extra) => {
    if (!from || !to || from === to) return;
    const key = from + '\u0000' + to + '\u0000' + relation;
    const prev = edges.get(key);
    const conf = (extra && extra.confidence) || 'typed';
    if (prev) {
      prev.count += (extra && extra.count) || 1;
      if (M.CONF_RANK[conf] > M.CONF_RANK[prev.confidence]) { prev.confidence = conf; prev.resolution = extra.resolution; }
      return;
    }
    edges.set(key, Object.assign({ from, to, relation, confidence: conf, count: 1 }, extra || {}, { confidence: conf, count: (extra && extra.count) || 1 }));
  };

  // ---- files & directories
  const ensureDir = (dir) => {
    if (!dir || dir === '.' || nodes.has(dir)) return;
    const parent = path.posix.dirname(dir);
    ensureDir(parent);
    addNode({ id: dir, kind: 'dir', name: path.posix.basename(dir), parent: parent === '.' ? null : parent, path: dir });
  };
  for (const f of raw.files || []) {
    const p = f.path.replace(/\\/g, '/');
    fileRows.set(f.id, p);
    filesSet.add(p);
    const dir = path.posix.dirname(p);
    if (!filesByDir.has(dir)) filesByDir.set(dir, []);
    filesByDir.get(dir).push(p);
    ensureDir(dir);
    const lines = linesOf(p);
    const lang = docstrings.langOf(p);
    const doc = lines ? docstrings.extractForFile(lines, lang) : null;
    addNode({
      id: p, kind: 'file', name: path.posix.basename(p), parent: dir === '.' ? null : dir, path: p,
      line: 1, endLine: lines ? lines.length : null, language: LANG_BY_EXT[extOf(p)] || extOf(p) || 'text',
      doc: doc || undefined,
    });
  }

  // ---- symbols, grouped per file and nested by line range
  const symById = new Map();
  const symNode = new Map(); // ast-index symbol id → node id
  const byFile = new Map();
  for (const s of raw.symbols || []) {
    symById.set(s.id, s);
    const p = fileRows.get(s.file_id);
    if (!p) continue;
    if (!byFile.has(p)) byFile.set(p, []);
    byFile.get(p).push(s);
  }

  // Go receivers etc.: method → owning type name.
  const receiverOf = new Map();
  for (const r of raw.inheritance || []) if (r.kind === 'receiver') receiverOf.set(r.child_id, r.parent_name);

  const importSpecs = []; // [fromFile, spec]

  for (const [p, list] of byFile) {
    const lines = linesOf(p);
    const lang = docstrings.langOf(p);
    list.sort((a, b) => a.line - b.line || (b.end_line || b.line) - (a.end_line || a.line));
    const stack = []; // {sym, node, end}
    const usedIds = new Set();
    const typeByName = new Map();
    for (const s of list) {
      const kindRaw = (s.kind || '').toLowerCase();
      if (SKIP_KINDS.has(kindRaw)) {
        if (kindRaw === 'import' || kindRaw === 'from' || kindRaw === 'include' || kindRaw === 'require' || kindRaw === 'use' || kindRaw === 'using') importSpecs.push([p, s.name, s.signature]);
        symNode.set(s.id, p);
        continue;
      }
      const end = s.end_line || s.line;
      while (stack.length && stack[stack.length - 1].end < s.line) stack.pop();
      let parentNode = stack.length ? stack[stack.length - 1].node : nodes.get(p);
      // Go-style receivers: attach to the receiver type when it lives in this file.
      const recv = receiverOf.get(s.id);
      if (recv && typeByName.has(recv)) parentNode = nodes.get(typeByName.get(recv));
      const kind = normalizeKind(kindRaw, s.signature, parentNode.kind === 'file' ? null : parentNode.kind, s.name, p);
      const qual = parentNode.kind === 'file' ? s.name : (parentNode.qual + '.' + s.name);
      let id = p + '::' + qual;
      if (usedIds.has(id)) id = id + '@' + s.line;
      usedIds.add(id);
      docTotal++;
      const doc = lines ? docstrings.extractForSymbol(lines, { line: s.line, endLine: end, kind }, lang) : null;
      if (doc) docCount++;
      const node = addNode({
        id, kind, name: s.name, parent: parentNode.id, path: p, line: s.line, endLine: end,
        signature: s.signature ? String(s.signature).trim() : undefined,
        qualifiedName: s.qualified_name || undefined,
        doc: doc || undefined,
      });
      node.qual = qual;
      symNode.set(s.id, id);
      if (CLASSLIKE.has(kind) && !typeByName.has(s.name)) typeByName.set(s.name, id);
      if (end > s.line || CLASSLIKE.has(kind)) stack.push({ node, end });
      if (parentNode.kind !== 'file' && parentNode.kind !== 'dir') addEdge(parentNode.id, id, 'member', { confidence: 'typed' });
    }
    // Receivers defined before their type (or in another file of the package) are re-parented below.
  }

  // Go receivers whose type lives in another file of the same directory.
  for (const [symId, typeName] of receiverOf) {
    const nid = symNode.get(symId);
    const n = nid && nodes.get(nid);
    if (!n || (n.parent && nodes.get(n.parent) && nodes.get(n.parent).kind !== 'file')) continue;
    const dir = path.posix.dirname(n.path);
    for (const cand of nodes.values()) {
      if (cand.name === typeName && CLASSLIKE.has(cand.kind) && path.posix.dirname(cand.path) === dir) {
        addEdge(cand.id, n.id, 'member', { confidence: 'typed' });
        if (n.kind === 'function') n.kind = /^(New|new)/.test(n.name) ? 'function' : 'method';
        n.receiver = cand.id;
        break;
      }
    }
  }

  // ---- reference edges
  let resolvedRefs = 0, totalRefs = 0;
  for (const e of raw.edges || []) {
    const src = symById.get(e.source_id), dst = symById.get(e.target_id);
    const from = symNode.get(e.source_id), to = symNode.get(e.target_id);
    totalRefs += e.ref_count || 1;
    if (!from || !to || !src || !dst) continue;
    resolvedRefs += e.ref_count || 1;
    const resolution = typeof e.confidence === 'number' ? (M.RESOLUTION_NAMES[e.confidence] || 'ambiguous') : String(e.confidence || 'ambiguous');
    const confidence = M.confidenceOf(resolution);
    const fromNode = nodes.get(from), toNode = nodes.get(to);
    if (!fromNode || !toNode) continue;
    if (fromNode.parent === toNode.id || toNode.parent === fromNode.id) {
      // A member referring to its own container (e.g. a method using its class type) — keep as "uses".
    }
    const srcLines = linesOf(fromNode.path);
    const text = srcLines && e.line ? srcLines[e.line - 1] : '';
    let relation = classifyReference(text, dst.name, toNode.kind);
    const extra = { confidence, resolution, count: e.ref_count || 1, line: e.line, candidates: e.candidates };
    const fromTest = M.isTestPath(fromNode.path);
    const toTest = M.isTestPath(toNode.path);
    if (fromTest && !toTest) {
      addEdge(to, from, 'tested_by', extra);
      continue;
    }
    addEdge(from, to, relation, extra);
  }

  // ---- inheritance (extends / implements)
  const nameIndex = new Map();
  for (const n of nodes.values()) {
    if (n.kind === 'dir' || n.kind === 'file') continue;
    if (!nameIndex.has(n.name)) nameIndex.set(n.name, []);
    nameIndex.get(n.name).push(n.id);
  }
  for (const r of raw.inheritance || []) {
    const kind = (r.kind || '').toLowerCase();
    if (kind === 'receiver' || kind === 'from' || kind === 'import') continue;
    const child = symNode.get(r.child_id);
    if (!child || !nodes.has(child)) continue;
    const parentName = String(r.parent_name || '').replace(/<.*$/, '').split('.').pop();
    const cands = nameIndex.get(parentName) || [];
    const relation = /impl|conform|adopt/.test(kind) ? 'implements' : 'extends';
    const childNode = nodes.get(child);
    if (!cands.length) {
      (childNode.externalBases = childNode.externalBases || []).push({ name: r.parent_name, relation });
      continue;
    }
    const sameFile = cands.filter((c) => nodes.get(c).path === childNode.path);
    const pick = sameFile.length ? sameFile : cands;
    const conf = pick.length === 1 ? (sameFile.length ? 'typed' : 'unique') : 'ambiguous';
    for (const c of pick.slice(0, 1)) {
      const rel = relation === 'extends' && nodes.get(c).kind === 'interface' && childNode.kind !== 'interface' ? 'implements' : relation;
      addEdge(child, c, rel, { confidence: conf, resolution: 'inheritance', count: 1 });
    }
  }

  // ---- imports → file → file edges
  let importsTotal = 0, importsResolved = 0;
  const seenImport = new Set();
  for (const [from, spec, sig] of importSpecs) {
    const key = from + '\u0000' + spec;
    if (seenImport.has(key)) continue;
    seenImport.add(key);
    importsTotal++;
    let target = resolveImport(spec, from, filesSet, filesByDir);
    if (!target && sig) {
      const m = /from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]/.exec(sig);
      if (m) target = resolveImport(m[1] || m[2] || m[3], from, filesSet, filesByDir);
    }
    if (!target) {
      // Keep bare specifiers: the cross-project linker may resolve them later.
      const bare = (sig && /from\s+['"]([^'"]+)['"]/.exec(sig)) ? /from\s+['"]([^'"]+)['"]/.exec(sig)[1] : spec;
      if (bare && !String(bare).startsWith('.')) {
        const fn = nodes.get(from);
        if (fn) (fn.unresolvedImports = fn.unresolvedImports || []).push(bare);
      }
      continue;
    }
    if (target === from) continue;
    importsResolved++;
    const fromTest = M.isTestPath(from), toTest = M.isTestPath(target);
    if (fromTest && !toTest) addEdge(target, from, 'tested_by', { confidence: 'typed', resolution: 'import' });
    else addEdge(from, target, /^\s*export\b/.test(sig || '') ? 'exports' : 'imports', { confidence: 'typed', resolution: 'import' });
  }

  // ---- overrides: a method in a subtype with the same name as a method of its base type
  const membersByName = (typeId) => {
    const m = new Map();
    for (const n of nodes.values()) if (n.parent === typeId && n.kind !== 'field') m.set(n.name, n.id);
    return m;
  };
  for (const e of [...edges.values()]) {
    if (e.relation !== 'extends' && e.relation !== 'implements') continue;
    const sub = membersByName(e.from);
    if (!sub.size) continue;
    const base = membersByName(e.to);
    for (const [name, id] of sub) {
      if (!base.has(name) || /^(constructor|__init__|init)$/.test(name)) continue;
      addEdge(id, base.get(name), 'overrides', { confidence: e.confidence, resolution: 'inheritance' });
    }
  }

  // ---- packages (dirs with a manifest) and module dependencies from ast-index
  for (const d of raw.packageDirs || []) {
    const n = nodes.get(d);
    if (n && n.kind === 'dir') { n.kind = 'package'; n.manifest = (raw.manifests || {})[d]; }
  }
  const moduleDir = new Map();
  for (const m of raw.modules || []) {
    const dir = String(m.path || '').replace(/\\/g, '/').replace(/^\.\/?/, '').replace(/\/$/, '');
    if (dir && nodes.has(dir)) moduleDir.set(m.id, dir);
  }
  for (const d of raw.moduleDeps || []) {
    const a = moduleDir.get(d.module_id), b = moduleDir.get(d.dep_module_id);
    if (a && b && a !== b) addEdge(a, b, 'depends_on', { confidence: 'typed', resolution: d.dep_kind || 'module' });
  }

  // ---- tests flag (file & everything inside; dirs that only hold tests)
  for (const n of nodes.values()) if (n.kind !== 'dir' && M.isTestPath(n.path)) n.test = true;
  const dirHasProd = new Map();
  for (const n of nodes.values()) {
    if (n.kind !== 'file') continue;
    let d = n.parent;
    while (d) {
      if (!n.test) dirHasProd.set(d, true);
      else if (!dirHasProd.has(d)) dirHasProd.set(d, false);
      const dn = nodes.get(d);
      d = dn ? dn.parent : null;
    }
  }
  for (const [d, prod] of dirHasProd) if (!prod && nodes.has(d)) nodes.get(d).test = true;

  // ---- tidy up
  const outNodes = [];
  for (const n of nodes.values()) {
    delete n.qual;
    for (const k of Object.keys(n)) if (n[k] === undefined || n[k] === null && k !== 'parent') delete n[k];
    if (!('parent' in n)) n.parent = null;
    outNodes.push(n);
  }
  const outEdges = [...edges.values()];
  const calls = outEdges.filter((e) => e.relation === 'calls').length;
  const meta = Object.assign({
    generatedAt: new Date().toISOString(),
    generator: 'code-atlas',
    counts: {
      nodes: outNodes.length,
      symbols: outNodes.filter((n) => n.kind !== 'dir' && n.kind !== 'file').length,
      files: filesSet.size,
      edges: outEdges.length,
      calls,
      referencesResolved: resolvedRefs,
      referencesTotal: totalRefs,
      importsResolved, importsTotal,
      documented: docCount, documentable: docTotal,
    },
  }, raw.meta || {});
  return { format: M.INDEX_FORMAT, meta, nodes: outNodes, edges: outEdges };
}

module.exports = { buildIndex, classifyReference, normalizeKind, resolveImport, TYPE_KINDS, VALUE_KINDS, CALLABLE_KINDS };
