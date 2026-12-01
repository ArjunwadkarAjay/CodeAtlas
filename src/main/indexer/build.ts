/*
 * Turn raw index rows into a normalized Code Atlas index.
 *
 * Pure function (no I/O except the injected `readSource`), so it is unit
 * testable with fixture rows. The rows (`files`, `symbols`, `symbol_edges`,
 * `inheritance`, `modules`, `module_deps`) are produced by the ast-grep
 * extractor + resolver (resolve.ts); the table shapes are kept from the
 * former ast-index backend so old fixtures still load.
 */
import * as path from 'path';
import * as docstrings from '../../shared/docstrings.js';
import { dirDoc } from '../../shared/dirdoc.js';
import * as M from '../../shared/model.js';
import type { CodeAtlasIndex, Confidence, IndexEdge, IndexMeta, IndexNode, CodeMetrics, FileMetrics } from '../../shared/types.js';

// ------------------------------------------------------------ raw rows (resolve.ts)

/** A file as the builder receives it: path, language, hash and its file metrics. */
export interface RawFile { id: number; path: string; root_path?: string; /** file metrics */ metrics?: FileMetrics }
/** A symbol row from the extractor. Carries the symbol's code metrics. */
export interface RawSymbol {
  id: number; file_id: number; name: string; qualified_name?: string | null; kind: string;
  line: number; end_line?: number | null; parent_id?: number | null; signature?: string | null;
  /** function metrics */
  metrics?: CodeMetrics;
}
/** A relation row between two symbols. */
export interface RawEdge {
  source_id: number; target_id: number; confidence: number | string; candidates?: number; ref_count?: number; line?: number;
  /** relation already known from the syntax tree (ast-grep); otherwise classified from the source line */
  relation?: string;
}
/** An inheritance row: a child symbol and the name of its parent. */
export interface RawInheritance { child_id: number; parent_name: string; kind: string }
/** A module (package) row. */
export interface RawModule { id: number; name: string; path: string; kind?: string | null }
/** A dependency between two modules. */
export interface RawModuleDep { module_id: number; dep_module_id: number; dep_kind?: string | null }

/** Raw extractor output that buildIndex turns into the index. */
export interface RawIndex {
  files: RawFile[];
  symbols: RawSymbol[];
  edges: RawEdge[];
  inheritance: RawInheritance[];
  modules?: RawModule[];
  moduleDeps?: RawModuleDep[];
  /** directories that hold a package manifest → "package" nodes */
  packageDirs?: string[];
  /** every directory of the project (so empty / non-source folders appear) */
  dirs?: string[];
  manifests?: Record<string, string>;
  meta?: Partial<IndexMeta>;
}

/** Reads a file's text by repository-relative path, or returns null. */
export type ReadSource = (relPath: string) => string | null;

/** Raw kinds that are not graph nodes (imports become file→file edges). */
const SKIP_KINDS = new Set(['import', 'package', 'from', 'include', 'using', 'require', 'use']);
const IMPORT_KINDS = new Set(['import', 'from', 'include', 'require', 'use', 'using']);

const CLASSLIKE = new Set(['class', 'struct', 'interface', 'enum', 'object', 'trait', 'protocol', 'record', 'impl', 'extension', 'module', 'namespace']);
export const TYPE_KINDS = new Set(['class', 'struct', 'interface', 'trait', 'protocol', 'enum', 'record', 'object', 'type', 'union', 'table', 'component', 'impl', 'extension']);
export const VALUE_KINDS = new Set(['constant', 'variable', 'field', 'enum_member', 'column', 'accessor']);
export const CALLABLE_KINDS = new Set(['function', 'method', 'constructor', 'hook', 'macro', 'test']);

const LANG_BY_EXT: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', kts: 'Kotlin', swift: 'Swift', m: 'Objective-C', mm: 'Objective-C',
  rb: 'Ruby', cs: 'C#', cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++', h: 'C/C++', c: 'C', scala: 'Scala', php: 'PHP', dart: 'Dart',
  pl: 'Perl', pm: 'Perl', lua: 'Lua', ex: 'Elixir', exs: 'Elixir', sh: 'Bash', bash: 'Bash', sql: 'SQL', r: 'R', groovy: 'Groovy',
  vue: 'Vue', svelte: 'Svelte', proto: 'Protobuf', gd: 'GDScript', lisp: 'Lisp', bsl: 'BSL',
};

const KIND_ALIASES: Record<string, string> = {
  typealias: 'type', type_alias: 'type', typedef: 'type', func: 'function', fn: 'function', def: 'function',
  subroutine: 'function', sub: 'function', procedure: 'function', const: 'constant', var: 'variable', let: 'variable',
  enumconstant: 'enum_member', enum_constant: 'enum_member', enumcase: 'enum_member', enum_case: 'enum_member', case: 'enum_member',
  data_class: 'record', dataclass: 'record', singleton: 'object', companion_object: 'object', mixin: 'trait',
  ctor: 'constructor', init: 'constructor', initializer: 'constructor', getter: 'accessor', setter: 'accessor',
  annotation: 'interface', delegate: 'type', schema: 'namespace', message: 'struct', service: 'interface', rpc: 'method',
  attribute: 'field', member: 'field', module_attribute: 'constant', macro_rules: 'macro',
};

/** File extension of a path, lower case. */
function extOf(p: string): string {
  const m = /\.([^./]+)$/.exec(p);
  return m ? m[1].toLowerCase() : '';
}

/** Escape a string for use in a regular expression. */
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Normalize a raw kind given its signature, name, container and file. */
export function normalizeKind(kind: string, signature: string | null | undefined, parentKind: string | null, name?: string, filePath?: string): string {
  const sig = signature || '';
  const nm = name || '';
  const fp = filePath || '';
  let k = (kind || 'symbol').toLowerCase().replace(/[\s-]+/g, '_');
  if (Object.prototype.hasOwnProperty.call(KIND_ALIASES, k)) k = KIND_ALIASES[k];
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
  const inType = !!parentKind && CLASSLIKE.has(parentKind);
  if (inType) {
    if (parentKind === 'enum' && ['property', 'variable', 'constant', 'field'].includes(k)) return 'enum_member';
    if (k === 'function' || k === 'method') {
      if (/^(constructor|__init__|__new__|init|initialize|new)$/.test(nm) || /\bconstructor\s*\(/.test(sig)) return 'constructor';
      if (/^\s*(?:(?:public|private|protected|static|override)\s+)*(get|set)\s+\w+\s*\(/.test(sig) || /@(property|\w+\.setter)/.test(sig)) return 'accessor';
      k = 'method';
    } else if (k === 'property' || k === 'variable') {
      k = /^\s*(?:(?:public|private|protected|static|override|readonly)\s+)*(get|set)\s+\w+\s*\(|\b(get|set)\s*[({]/.test(sig) ? 'accessor' : 'field';
    }
  }
  if (k === 'property' && !inType) k = /\bconst\b/.test(sig) || /^[A-Z][A-Z0-9_]+$/.test(nm) ? 'constant' : 'variable';
  if (k === 'variable' && /^[A-Z][A-Z0-9_]{1,}$/.test(nm)) k = 'constant';
  if (k === 'function') {
    if (M.isTestPath(fp) && /^(test|Test|it_|should)|^test_|Test[A-Z_]/.test(nm)) return 'test';
    if (/\.(tsx|jsx|vue|svelte)$/.test(fp) && /^[A-Z]/.test(nm)) return 'component';
    if (/\.(m?[jt]sx?)$/.test(fp) && /^use[A-Z0-9]/.test(nm)) return 'hook';
    if (/^\s*(macro_rules!|#define\s+\w+\()/.test(sig)) return 'macro';
  }
  return k;
}

/**
 * Classify one resolved reference edge by looking at the source line.
 * @returns relation name (see RELATION_INFO in shared/model.ts)
 */
export function classifyReference(lineText: string | null | undefined, targetName: string, targetKind: string): string {
  const t = lineText || '';
  const name = escRe(String(targetName || ''));
  if (!name) return 'uses';
  const re = (src: string) => new RegExp(src);
  const isType = TYPE_KINDS.has(targetKind) || CLASSLIKE.has(targetKind);
  // Decorators / annotations: @Name or @Name(...) at the start of the line, #[name], [Name]
  if (re('^\\s*@' + name + '\\b').test(t) || re('^\\s*#\\[' + name + '\\b').test(t) || re('^\\s*\\[' + name + '\\b').test(t)) {
    return /@(Inject|Autowired)\b/.test(t) ? 'injects' : 'decorated_by';
  }
  if (/@Inject\b|@Autowired\b|\binject\s*\(|\bDepends\s*\(|\buseContext\s*\(|\bprovide\s*\(|\bResolve\s*</.test(t) && re('\\b' + name + '\\b').test(t)) return 'injects';
  if (re('\\bimplements\\b[^{]*\\b' + name + '\\b').test(t) || re('\\bimpl\\s+(?:<[^>]*>\\s*)?' + name + '\\b[^{]*\\bfor\\b').test(t)) return 'implements';
  if (re('\\bextends\\b[^{]*\\b' + name + '\\b').test(t)) return targetKind === 'interface' && !/\binterface\b/.test(t) ? 'implements' : 'extends';
  if (re('^\\s*(?:export\\s+)?(?:abstract\\s+|data\\s+|open\\s+|sealed\\s+|final\\s+)*(?:class|struct|interface|trait|protocol|object|enum)\\s+\\w+[^{(]*[(:<][^{]*\\b' + name + '\\b').test(t)) {
    return ['interface', 'protocol', 'trait'].includes(targetKind) ? 'implements' : 'extends';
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
    if (re('\\b' + name + '\\s*(?:\\[[^\\]]*\\]\\s*)?(?:[-+*/%&|^]|<<|>>|\\?\\?|\\*\\*)?=(?![=>])').test(t) ||
        re('(\\+\\+|--)\\s*(?:[\\w.]+\\.)?' + name + '\\b|\\b' + name + '\\s*(\\+\\+|--)').test(t)) return 'writes';
    return 'reads';
  }
  if (CALLABLE_KINDS.has(targetKind)) return 'calls'; // passed as a callback / referenced
  return 'uses';
}

/** Length of the common prefix of two strings. */
function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Resolve an import specifier to an indexed file path. Non-relative specs use a path-suffix index (built once per file set), not a scan of every file. */
export function resolveImport(spec: string, fromFile: string, filesSet: Set<string>, filesByDir: Map<string, string[]>): string | null {
  if (!spec) return null;
  const s = spec.replace(/^['"]|['"]$/g, '');
  const dir = path.posix.dirname(fromFile);
  if (s.startsWith('.')) {
    const base = path.posix.normalize(path.posix.join(dir, s));
    const candidates = [base];
    for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.py', '.rb', '.dart']) candidates.push(base + ext);
    for (const idx of ['/index.ts', '/index.tsx', '/index.js', '/__init__.py']) candidates.push(base + idx);
    // TS sources imported with a .js extension (NodeNext style)
    if (/\.js$/.test(base)) candidates.push(base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'));
    for (const c of candidates) if (filesSet.has(c)) return c;
    return null;
  }
  // Python dotted module / Java-ish package path / alias like "@/lib/x" or "~/x".
  let p = s.replace(/^[@~]\//, '').replace(/^@[\w-]+\//, '');
  const dotted = /^[\w.]+$/.test(p) && p.includes('.') && !/\.(ts|tsx|js|jsx|py|go|rb)$/.test(p);
  if (dotted) p = p.replace(/\./g, '/');
  const suffixes = [p, p + '.py', p + '/__init__.py', p + '.ts', p + '.tsx', p + '.js', p + '.jsx', p + '.rb', p + '.kt', p + '.java', p + '.rs'];
  // Files whose path ends with one of the suffixes (whole segments), from the suffix index — not a scan of every file.
  const idx = suffixIndex(filesSet);
  const hit = new Set<string>();
  for (const suf of suffixes) for (const f of idx.bySuffix.get(suf) || []) hit.add(f);
  const matches = [...hit].sort((a, b) => idx.order.get(a)! - idx.order.get(b)!); // the file order, as before
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    matches.sort((a, b) => commonPrefix(b, fromFile) - commonPrefix(a, fromFile) || a.length - b.length);
    return matches[0];
  }
  // Go: import path's last segments match a directory → pick a file there.
  const dirs = dirSuffixIndex(filesByDir);
  const segs = p.split('/');
  for (let k = Math.min(3, segs.length); k >= 1; k--) {
    const d = dirs.get(segs.slice(-k).join('/'));
    if (d) return d;
  }
  return null;
}

/** Every trailing run of whole path segments ("c.ts", "b/c.ts", "a/b/c.ts") → the files ending with it, plus each file's position. */
interface SuffixIndex { bySuffix: Map<string, string[]>; order: Map<string, number> }
const suffixCache = new WeakMap<Set<string>, { size: number; idx: SuffixIndex }>();
/** The suffix index of a file set (built once per set; rebuilt if the set grew). */
function suffixIndex(files: Set<string>): SuffixIndex {
  const c = suffixCache.get(files);
  if (c && c.size === files.size) return c.idx;
  const bySuffix = new Map<string, string[]>(), order = new Map<string, number>();
  let i = 0;
  for (const f of files) {
    order.set(f, i++);
    const parts = f.split('/');
    for (let k = 1; k <= parts.length; k++) {
      const key = parts.slice(-k).join('/');
      const list = bySuffix.get(key);
      if (list) list.push(f); else bySuffix.set(key, [f]);
    }
  }
  const idx = { bySuffix, order };
  suffixCache.set(files, { size: files.size, idx });
  return idx;
}
const dirSuffixCache = new WeakMap<Map<string, string[]>, { size: number; map: Map<string, string> }>();
/** Directory path suffixes → the first file of the first directory with that suffix. */
function dirSuffixIndex(filesByDir: Map<string, string[]>): Map<string, string> {
  const c = dirSuffixCache.get(filesByDir);
  if (c && c.size === filesByDir.size) return c.map;
  const map = new Map<string, string>();
  for (const [d, list] of filesByDir) {
    if (!list.length) continue;
    const parts = d.split('/');
    for (let k = 1; k <= parts.length; k++) { const key = parts.slice(-k).join('/'); if (!map.has(key)) map.set(key, list[0]); }
  }
  dirSuffixCache.set(filesByDir, { size: filesByDir.size, map });
  return map;
}

/** Optional fields of an edge besides its ends and relation. */
type EdgeExtra = Partial<Omit<IndexEdge, 'from' | 'to' | 'relation'>>;
/** An index node with its qualified name while building. */
interface WorkNode extends IndexNode { qual?: string }

/** Build the normalized index from raw rows. Copies file and function metrics onto the nodes. */
export function buildIndex(raw: RawIndex, readSource?: ReadSource): CodeAtlasIndex {
  const read: ReadSource = readSource || (() => null);
  const nodes = new Map<string, WorkNode>();
  const edges = new Map<string, IndexEdge>();
  const fileRows = new Map<number, string>();
  const filesSet = new Set<string>();
  const filesByDir = new Map<string, string[]>();
  const sourceCache = new Map<string, string[] | null>();
  let docCount = 0, docTotal = 0;

  const linesOf = (p: string): string[] | null => {
    if (!sourceCache.has(p)) {
      let txt: string | null = null;
      try { txt = read(p); } catch { txt = null; }
      sourceCache.set(p, txt == null ? null : String(txt).split(/\r?\n/));
    }
    return sourceCache.get(p) || null;
  };

  const addNode = (n: WorkNode): WorkNode => { nodes.set(n.id, n); return n; };
  const addEdge = (from: string, to: string, relation: string, extra?: EdgeExtra) => {
    if (!from || !to || from === to) return;
    const key = from + '\u0000' + to + '\u0000' + relation;
    const prev = edges.get(key);
    const conf: Confidence = (extra && extra.confidence) || 'typed';
    const count = (extra && extra.count) || 1;
    if (prev) {
      prev.count += count;
      if (M.CONF_RANK[conf] > M.CONF_RANK[prev.confidence]) { prev.confidence = conf; prev.resolution = extra && extra.resolution; }
      return;
    }
    edges.set(key, Object.assign({ from, to, relation }, extra || {}, { confidence: conf, count }));
  };

  // ---- files & directories
  const ensureDir = (dir: string) => {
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
    filesByDir.get(dir)!.push(p);
    ensureDir(dir);
    const lines = linesOf(p);
    const doc = lines ? docstrings.extractForFile(lines, docstrings.langOf(p)) : null;
    addNode({
      id: p, kind: 'file', name: path.posix.basename(p), parent: dir === '.' ? null : dir, path: p,
      line: 1, endLine: lines ? lines.length : undefined, language: LANG_BY_EXT[extOf(p)] || extOf(p) || 'text',
      doc: doc || undefined,
      fileMetrics: f.metrics,
    });
  }

  for (const d of raw.dirs || []) ensureDir(d.replace(/\\/g, '/'));

  // ---- folder docs (README or the language's package doc)
  let dirDocCount = 0, dirTotal = 0;
  for (const n of nodes.values()) {
    if (n.kind !== 'dir') continue;
    dirTotal++;
    const d = dirDoc(n.id, (rel) => { const l = linesOf(rel); return l ? l.join('\n') : null; });
    if (d) { n.doc = d; dirDocCount++; }
  }

  // ---- symbols, grouped per file and nested by line range
  const symById = new Map<number, RawSymbol>();
  const symNode = new Map<number, string>(); // raw symbol id → node id
  const byFile = new Map<string, RawSymbol[]>();
  for (const s of raw.symbols || []) {
    symById.set(s.id, s);
    const p = fileRows.get(s.file_id);
    if (!p) continue;
    if (!byFile.has(p)) byFile.set(p, []);
    byFile.get(p)!.push(s);
  }

  // Go receivers etc.: method → owning type name.
  const receiverOf = new Map<number, string>();
  for (const r of raw.inheritance || []) if (r.kind === 'receiver') receiverOf.set(r.child_id, r.parent_name);

  const importSpecs: [string, string, string | null | undefined][] = [];

  for (const [p, list] of byFile) {
    const lines = linesOf(p);
    const lang = docstrings.langOf(p);
    list.sort((a, b) => a.line - b.line || (b.end_line || b.line) - (a.end_line || a.line));
    const stack: { node: WorkNode; end: number }[] = [];
    const usedIds = new Set<string>();
    const typeByName = new Map<string, string>();
    for (const s of list) {
      const kindRaw = (s.kind || '').toLowerCase();
      if (SKIP_KINDS.has(kindRaw)) {
        if (IMPORT_KINDS.has(kindRaw)) importSpecs.push([p, s.name, s.signature]);
        symNode.set(s.id, p);
        continue;
      }
      const end = s.end_line || s.line;
      while (stack.length && stack[stack.length - 1].end < s.line) stack.pop();
      let parentNode: WorkNode = stack.length ? stack[stack.length - 1].node : nodes.get(p)!;
      // Go-style receivers: attach to the receiver type when it lives in this file.
      const recv = receiverOf.get(s.id);
      if (recv && typeByName.has(recv)) parentNode = nodes.get(typeByName.get(recv)!)!;
      const kind = normalizeKind(kindRaw, s.signature, parentNode.kind === 'file' ? null : parentNode.kind, s.name, p);
      const qual = parentNode.kind === 'file' ? s.name : `${parentNode.qual}.${s.name}`;
      let id = `${p}::${qual}`;
      if (usedIds.has(id)) id = `${id}@${s.line}`;
      usedIds.add(id);
      docTotal++;
      const doc = lines ? docstrings.extractForSymbol(lines, { line: s.line, endLine: end, kind }, lang) : null;
      if (doc) docCount++;
      const node = addNode({
        id, kind, name: s.name, parent: parentNode.id, path: p, line: s.line, endLine: end,
        signature: s.signature ? String(s.signature).trim() : undefined,
        qualifiedName: s.qualified_name || undefined,
        doc: doc || undefined,
        metrics: s.metrics,
        qual,
      });
      symNode.set(s.id, id);
      if (CLASSLIKE.has(kind) && !typeByName.has(s.name)) typeByName.set(s.name, id);
      if (end > s.line || CLASSLIKE.has(kind)) stack.push({ node, end });
      if (parentNode.kind !== 'file' && parentNode.kind !== 'dir') addEdge(parentNode.id, id, 'member', { confidence: 'typed' });
    }
  }

  // Go receivers whose type lives in another file of the same directory.
  for (const [symId, typeName] of receiverOf) {
    const nid = symNode.get(symId);
    const n = nid ? nodes.get(nid) : undefined;
    if (!n || !n.path) continue;
    const parent = n.parent ? nodes.get(n.parent) : undefined;
    if (parent && parent.kind !== 'file') continue;
    const dir = path.posix.dirname(n.path);
    for (const cand of nodes.values()) {
      if (cand.name === typeName && CLASSLIKE.has(cand.kind) && cand.path && path.posix.dirname(cand.path) === dir) {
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
    const dst = symById.get(e.target_id);
    const from = symNode.get(e.source_id), to = symNode.get(e.target_id);
    totalRefs += e.ref_count || 1;
    if (!from || !to || !dst) continue;
    resolvedRefs += e.ref_count || 1;
    const resolution = typeof e.confidence === 'number' ? (M.RESOLUTION_NAMES[e.confidence] || 'ambiguous') : String(e.confidence || 'ambiguous');
    const confidence = M.confidenceOf(resolution);
    const fromNode = nodes.get(from), toNode = nodes.get(to);
    if (!fromNode || !toNode) continue;
    const srcLines = fromNode.path ? linesOf(fromNode.path) : null;
    const text = srcLines && e.line ? srcLines[e.line - 1] : '';
    const relation = e.relation || classifyReference(text, dst.name, toNode.kind);
    const extra: EdgeExtra = { confidence, resolution, count: e.ref_count || 1, line: e.line, candidates: e.candidates };
    if (M.isTestPath(fromNode.path) && !M.isTestPath(toNode.path)) {
      addEdge(to, from, 'tested_by', extra);
      continue;
    }
    addEdge(from, to, relation, extra);
  }

  // ---- inheritance (extends / implements)
  const nameIndex = new Map<string, string[]>();
  for (const n of nodes.values()) {
    if (n.kind === 'dir' || n.kind === 'file') continue;
    if (!nameIndex.has(n.name)) nameIndex.set(n.name, []);
    nameIndex.get(n.name)!.push(n.id);
  }
  for (const r of raw.inheritance || []) {
    const kind = (r.kind || '').toLowerCase();
    if (kind === 'receiver' || kind === 'from' || kind === 'import') continue;
    const child = symNode.get(r.child_id);
    const childNode = child ? nodes.get(child) : undefined;
    if (!child || !childNode) continue;
    const parentName = String(r.parent_name || '').replace(/<.*$/, '').split('.').pop() || '';
    const cands = nameIndex.get(parentName) || [];
    const relation = /impl|conform|adopt/.test(kind) ? 'implements' : 'extends';
    if (!cands.length) {
      (childNode.externalBases = childNode.externalBases || []).push({ name: r.parent_name, relation });
      continue;
    }
    const sameFile = cands.filter((c) => nodes.get(c)!.path === childNode.path);
    const pickList = sameFile.length ? sameFile : cands;
    const conf: Confidence = pickList.length === 1 ? (sameFile.length ? 'typed' : 'unique') : 'ambiguous';
    const c = pickList[0];
    const rel = relation === 'extends' && nodes.get(c)!.kind === 'interface' && childNode.kind !== 'interface' ? 'implements' : relation;
    addEdge(child, c, rel, { confidence: conf, resolution: 'inheritance', count: 1 });
  }

  // ---- imports → file → file edges
  let importsTotal = 0, importsResolved = 0;
  const seenImport = new Set<string>();
  for (const [from, spec, sig] of importSpecs) {
    const key = from + '\u0000' + spec;
    if (seenImport.has(key)) continue;
    seenImport.add(key);
    importsTotal++;
    let target = resolveImport(spec, from, filesSet, filesByDir);
    const fromSig = sig ? /from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]/.exec(sig) : null;
    const bare = fromSig ? (fromSig[1] || fromSig[2] || fromSig[3]) : spec;
    if (!target && fromSig) target = resolveImport(bare, from, filesSet, filesByDir);
    if (!target) {
      // Keep bare specifiers: the cross-project linker may resolve them later.
      if (bare && !String(bare).startsWith('.')) {
        const fn = nodes.get(from);
        if (fn) (fn.unresolvedImports = fn.unresolvedImports || []).push(bare);
      }
      continue;
    }
    if (target === from) continue;
    importsResolved++;
    if (M.isTestPath(from) && !M.isTestPath(target)) addEdge(target, from, 'tested_by', { confidence: 'typed', resolution: 'import' });
    else addEdge(from, target, /^\s*export\b/.test(sig || '') ? 'exports' : 'imports', { confidence: 'typed', resolution: 'import' });
  }

  // ---- overrides: a method in a subtype with the same name as a method of its base type
  const membersByName = (typeId: string) => {
    const m = new Map<string, string>();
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
      addEdge(id, base.get(name)!, 'overrides', { confidence: e.confidence, resolution: 'inheritance' });
    }
  }

  // ---- packages (dirs with a manifest) and module dependencies from the raw rows
  for (const d of raw.packageDirs || []) {
    const n = nodes.get(d);
    if (n && n.kind === 'dir') { n.kind = 'package'; n.manifest = (raw.manifests || {})[d]; }
  }
  const moduleDir = new Map<number, string>();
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
  const dirHasProd = new Map<string, boolean>();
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
  for (const [d, prod] of dirHasProd) if (!prod && nodes.has(d)) nodes.get(d)!.test = true;

  // ---- tidy up
  const outNodes: IndexNode[] = [];
  for (const n of nodes.values()) {
    delete n.qual;
    const rec = n as unknown as Record<string, unknown>;
    for (const k of Object.keys(rec)) if (rec[k] === undefined) delete rec[k];
    if (rec.parent === undefined) rec.parent = null;
    outNodes.push(n);
  }
  const outEdges = [...edges.values()];
  const meta: IndexMeta = Object.assign({
    generatedAt: new Date().toISOString(),
    generator: 'code-atlas',
    counts: {
      nodes: outNodes.length,
      symbols: outNodes.filter((n) => n.kind !== 'dir' && n.kind !== 'file' && n.kind !== 'package').length,
      files: filesSet.size,
      edges: outEdges.length,
      calls: outEdges.filter((e) => e.relation === 'calls').length,
      referencesResolved: resolvedRefs,
      referencesTotal: totalRefs,
      importsResolved, importsTotal,
      documented: docCount, documentable: docTotal,
      foldersDocumented: dirDocCount, folders: dirTotal,
    },
  }, raw.meta || {});
  return { format: M.INDEX_FORMAT, meta, nodes: outNodes, edges: outEdges };
}
