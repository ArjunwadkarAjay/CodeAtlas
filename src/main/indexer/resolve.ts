/*
 * Cross-file reference resolution, producing the `symbol_edges` rows. ast-grep finds *what* is referenced on each line (a call,
 * a `new`, a type, a read…); this module decides *which symbol* it is.
 *
 * Lookup tiers (confidence levels):
 *   0 local   — same file / same class (incl. `this.` / `self.` members)
 *   1 scoped  — same package directory (Go, Java, Kotlin, C#, Swift, Scala…)
 *   2 import  — bound by an import of a resolved file, or a typed receiver
 *   3 unique  — the only project symbol with that name
 *   4 ambiguous — several candidates (edges to up to 3 of them)
 * Names that match nothing in the project (stdlib, packages) are dropped.
 */
import * as path from 'path';
import { resolveImport, type RawEdge, type RawFile, type RawIndex, type RawInheritance, type RawSymbol } from './build.js';
import type { FileFacts, ImportFact } from './astgrep.js';

const CLASSLIKE = new Set(['class', 'struct', 'interface', 'enum', 'object', 'trait', 'protocol', 'record', 'impl', 'extension', 'module', 'namespace']);
const CALLABLE = new Set(['function', 'method', 'constructor', 'macro']);
const SELF = new Set(['this', 'self', 'cls', '@', '$this', 'super']);
const PACKAGE_SCOPED = new Set(['go', 'java', 'kotlin', 'csharp', 'swift', 'scala', 'dart', 'rust', 'cpp', 'c']);
const MAX_AMBIGUOUS = 3;
/** Languages where another file's names are visible only through an import. */
const MODULE_SCOPED = new Set(['TypeScript', 'Tsx', 'JavaScript', 'python']);
const VALUE_KINDS = new Set(['variable', 'constant', 'field', 'property']);

/** Facts extracted from one file. */
export interface FileInput { path: string; facts: FileFacts }

/** A symbol with its parent, file and end line while resolving references. */
interface Sym extends RawSymbol { parent: Sym | null; filePath: string; endLine: number; receiverName?: string }

/** Python relative module → path spec understood by resolveImport ('.stock' → './stock'). */
export function pythonModuleToPath(src: string): string {
  const m = /^(\.+)(.*)$/.exec(src);
  if (!m) return src;
  const dots = m[1].length;
  const rest = m[2].replace(/\./g, '/');
  const up = dots === 1 ? './' : '../'.repeat(dots - 1);
  return rest ? up + rest : up.replace(/\/$/, '') || '.';
}

/** Normalize an import source per language before file resolution. */
function importSpec(lang: string, src: string): string {
  if (lang === 'python') return pythonModuleToPath(src);
  if (lang === 'rust') return src.replace(/^(crate|self|super)::/, '').replace(/::\{.*$/, '').replace(/::/g, '/');
  if (lang === 'c' || lang === 'cpp') return src.startsWith('.') ? src : './' + src;
  if (lang === 'ruby' && !src.startsWith('.')) return './' + src;
  if (lang === 'lua' && !src.startsWith('.')) return './' + src.replace(/\./g, '/');
  return src;
}

/** Statistics of reference resolution by confidence. */
export interface ResolveStats { referencesSeen: number; referencesLinked: number; byConfidence: Record<string, number> }

/** Turn per-file facts into the raw rows buildIndex() consumes. Member-name candidates are computed once per name. Passes file and symbol metrics through. */
export function resolveFacts(inputs: FileInput[]): { raw: RawIndex; stats: ResolveStats } {
  const files: RawFile[] = [];
  const symbols: RawSymbol[] = [];
  const edges: RawEdge[] = [];
  const inheritance: RawInheritance[] = [];
  const filesSet = new Set(inputs.map((i) => i.path));
  const filesByDir = new Map<string, string[]>();
  for (const p of filesSet) {
    const d = path.posix.dirname(p);
    if (!filesByDir.has(d)) filesByDir.set(d, []);
    filesByDir.get(d)!.push(p);
  }

  // ---- symbols with containment
  let sid = 0, fid = 0;
  const symsByFile = new Map<string, Sym[]>();
  const langOf = new Map<string, string>();
  for (const inp of inputs) {
    const fileId = ++fid;
    files.push({ id: fileId, path: inp.path, metrics: inp.facts.file });
    langOf.set(inp.path, inp.facts.lang);
    const list: Sym[] = [];
    const stack: Sym[] = [];
    for (const s of inp.facts.symbols) {
      let name = s.name, receiverName = s.receiver;
      const q = /^(.*)::([^:]+)$/.exec(name); // C++ `Shop::find`
      if (q) { receiverName = receiverName || q[1].split('::').pop(); name = q[2]; }
      while (stack.length && stack[stack.length - 1].endLine < s.line) stack.pop();
      const sym: Sym = {
        id: ++sid, file_id: fileId, name, kind: s.kind, line: s.line, end_line: s.endLine, endLine: s.endLine,
        signature: s.signature, metrics: s.metrics, parent: stack.length ? stack[stack.length - 1] : null, filePath: inp.path, receiverName,
      };
      list.push(sym);
      symbols.push(sym);
      if (sym.endLine > sym.line || CLASSLIKE.has(sym.kind)) stack.push(sym);
    }
    symsByFile.set(inp.path, list);
    for (const imp of inp.facts.imports) {
      symbols.push({ id: ++sid, file_id: fileId, name: importSpec(inp.facts.lang, imp.source), kind: 'import', line: imp.line, end_line: imp.line, signature: imp.text });
    }
  }

  // ---- lookup tables
  const byName = new Map<string, Sym[]>();
  const members = new Map<Sym, Map<string, Sym[]>>();
  const topByFile = new Map<string, Map<string, Sym[]>>();
  const push = <K>(m: Map<K, Sym[]>, k: K, s: Sym) => { const l = m.get(k); if (l) l.push(s); else m.set(k, [s]); };
  for (const [file, list] of symsByFile) {
    const top = new Map<string, Sym[]>();
    topByFile.set(file, top);
    for (const s of list) {
      push(byName, s.name, s);
      if (s.parent) {
        if (!members.has(s.parent)) members.set(s.parent, new Map());
        push(members.get(s.parent)!, s.name, s);
      } else if (!s.receiverName) push(top, s.name, s);
    }
  }
  // Receiver methods (Go, C++ out-of-line definitions) become members of their type in the same package.
  for (const list of symsByFile.values()) {
    for (const s of list) {
      if (!s.receiverName || s.parent) continue;
      const dir = path.posix.dirname(s.filePath);
      const owner = (byName.get(s.receiverName) || []).find((t) => CLASSLIKE.has(t.kind) && path.posix.dirname(t.filePath) === dir);
      if (owner) {
        if (!members.has(owner)) members.set(owner, new Map());
        push(members.get(owner)!, s.name, s);
        inheritance.push({ child_id: s.id, parent_name: owner.name, kind: 'receiver' });
      }
    }
  }

  // ---- imports per file
  interface Binding { file: string; name: string }
  const bindings = new Map<string, Map<string, Binding[]>>(); // file → local name → targets
  const modules = new Map<string, Map<string, string[]>>(); // file → alias → files
  const resolveSpec = (from: string, imp: ImportFact): string | null => {
    const spec = importSpec(langOf.get(from) || '', imp.source);
    return resolveImport(spec, from, filesSet, filesByDir);
  };
  for (const inp of inputs) {
    const b = new Map<string, Binding[]>(), mods = new Map<string, string[]>();
    bindings.set(inp.path, b);
    modules.set(inp.path, mods);
    const lang = inp.facts.lang;
    for (const imp of inp.facts.imports) {
      const target = resolveSpec(inp.path, imp);
      if (!target) continue;
      const dirFiles = lang === 'go' ? (filesByDir.get(path.posix.dirname(target)) || [target]) : [target];
      if (imp.name === '*' || imp.name === 'default' && !imp.alias) {
        if (lang === 'java' || lang === 'kotlin' || lang === 'scala' || lang === 'csharp' || lang === 'swift' || lang === 'dart' || lang === 'php') {
          // `import a.b.Item` binds the last segment.
          const last = imp.source.split(/[.\\/:]+/).pop()!;
          if (!b.has(last)) b.set(last, []);
          b.get(last)!.push({ file: target, name: last });
        }
        const alias = imp.alias || (lang === 'go' ? imp.source.split('/').pop()! : lang === 'python' ? imp.source.split('.')[0] : undefined);
        if (alias) mods.set(alias, dirFiles);
        if (lang === 'ruby' || lang === 'c' || lang === 'cpp' || lang === 'lua' || lang === 'bash') mods.set(`*${target}`, [target]);
        continue;
      }
      const local = imp.alias || imp.name;
      if (!b.has(local)) b.set(local, []);
      b.get(local)!.push({ file: target, name: imp.alias && imp.name !== '*' ? imp.name : imp.name === 'default' ? imp.alias || imp.name : imp.name });
    }
  }

  // ---- base types (extends / implements), attached to the innermost class-like symbol
  const basesOf = new Map<Sym, Sym[]>();
  const innermost = (file: string, line: number, pred?: (s: Sym) => boolean): Sym | null => {
    const list = symsByFile.get(file) || [];
    let best: Sym | null = null;
    for (const s of list) {
      if (s.line <= line && s.endLine >= line && (!pred || pred(s)) && (!best || (s.endLine - s.line) <= (best.endLine - best.line))) best = s;
    }
    return best;
  };

  const lookupTop = (file: string, name: string): Sym[] => (topByFile.get(file) || new Map()).get(name) || [];

  /** Resolve a bare name used in `file` (scope → import → package → global). */
  const resolveName = (file: string, name: string, fromSym: Sym | null, wantType?: boolean): { syms: Sym[]; conf: number } => {
    const filter = (l: Sym[]) => (wantType ? l.filter((s) => CLASSLIKE.has(s.kind) || s.kind === 'type' || s.kind === 'union') : l);
    // 0: enclosing class members (implicit this), then same-file top level
    for (let p = fromSym; p; p = p.parent) {
      if (CLASSLIKE.has(p.kind)) {
        const m = members.get(p);
        const hit = m && filter(m.get(name) || []);
        if (hit && hit.length) return { syms: hit, conf: 0 };
      }
    }
    const local = filter(lookupTop(file, name));
    if (local.length) return { syms: local, conf: 0 };
    // 2: import binding
    const b = (bindings.get(file) || new Map()).get(name);
    if (b) {
      const hits = b.flatMap((x: Binding) => filter(lookupTop(x.file, x.name)));
      if (hits.length) return { syms: hits, conf: 2 };
    }
    const lang = langOf.get(file) || '';
    // includes (C/C++/Ruby/Lua/Bash): names visible from included files
    for (const [alias, fs] of modules.get(file) || []) {
      if (!alias.startsWith('*')) continue;
      const hits = fs.flatMap((f) => filter(lookupTop(f, name)));
      if (hits.length) return { syms: hits, conf: 2 };
    }
    // 1: same package directory
    if (PACKAGE_SCOPED.has(lang)) {
      const dir = path.posix.dirname(file);
      const hits = (filesByDir.get(dir) || []).filter((f) => f !== file).flatMap((f) => filter(lookupTop(f, name)));
      if (hits.length) return { syms: hits, conf: 1 };
    }
    // 3 / 4: global. In module languages a variable of another file is only visible through
    // an import, so an unbound lower-case name (`root`, `dir`) is a local, not that variable.
    const moduleLang = MODULE_SCOPED.has(lang);
    const all = filter((byName.get(name) || []).filter((s) => (!s.parent || CLASSLIKE.has(s.kind)) && !(moduleLang && VALUE_KINDS.has(s.kind))));
    if (all.length === 1) return { syms: all, conf: 3 };
    if (all.length > 1) return { syms: all, conf: 4 };
    return { syms: [], conf: -1 };
  };

  const memberOf = (cls: Sym, name: string, seen = new Set<Sym>()): Sym[] => {
    if (seen.has(cls)) return [];
    seen.add(cls);
    const own = (members.get(cls) || new Map()).get(name);
    if (own && own.length) return own;
    for (const base of basesOf.get(cls) || []) { const hit = memberOf(base, name, seen); if (hit.length) return hit; }
    return [];
  };

  for (const inp of inputs) {
    for (const b of inp.facts.bases) {
      const owner = innermost(inp.path, b.line, (s) => CLASSLIKE.has(s.kind));
      if (!owner) continue;
      const simple = b.name.replace(/<.*$/, '').split(/[.:]/).pop()!;
      const r = resolveName(inp.path, simple, owner.parent, true);
      const target = r.syms.find((s) => s !== owner);
      if (target) {
        if (!basesOf.has(owner)) basesOf.set(owner, []);
        basesOf.get(owner)!.push(target);
      }
      inheritance.push({ child_id: owner.id, parent_name: simple, kind: b.relation });
    }
  }

  // ---- references
  /** Members (of a class, or receiver methods) named `name` anywhere in the project; computed once per name. */
  const memberCache = new Map<string, Sym[]>();
  /** Members (of a class, or receiver methods) named `name` anywhere in the project; computed once per name. */
  const memberCands = (name: string): Sym[] => {
    let c = memberCache.get(name);
    if (!c) { c = (byName.get(name) || []).filter((s) => s.parent && CLASSLIKE.has(s.parent.kind) || s.receiverName); memberCache.set(name, c); }
    return c;
  };
  const stats: ResolveStats = { referencesSeen: 0, referencesLinked: 0, byConfidence: {} };
  const CONF_NAMES = ['local', 'scoped', 'import', 'unique', 'ambiguous'];
  for (const inp of inputs) {
    const file = inp.path;
    const hints = inp.facts.typeHints;
    for (const ref of inp.facts.refs) {
      const from = innermost(file, ref.line);
      if (!from) continue; // top-level code without an owner symbol
      if (from.name === ref.name && from.line === ref.line && !ref.receiver) continue; // the definition itself
      stats.referencesSeen++;
      let res: { syms: Sym[]; conf: number } = { syms: [], conf: -1 };
      const recv = ref.receiver ? ref.receiver.trim() : '';
      if (recv) {
        const first = recv.split(/[.(\[\s]/)[0].replace(/^[@$]/, (m) => (m === '$' ? '$' : m));
        const cls = innermost(file, ref.line, (s) => CLASSLIKE.has(s.kind));
        if (SELF.has(recv) || SELF.has(first) && recv === first) {
          const owner = cls || (from.receiverName ? (byName.get(from.receiverName) || []).find((t) => CLASSLIKE.has(t.kind)) || null : null);
          if (owner) res = { syms: memberOf(owner, ref.name), conf: 0 };
        } else if (recv === first && (modules.get(file) || new Map()).has(first)) {
          const fs = modules.get(file)!.get(first)!;
          res = { syms: fs.flatMap((f) => lookupTop(f, ref.name)), conf: 2 };
        } else if (recv === first) {
          // typed local variable / parameter (closest hint above the reference inside the same symbol)
          const hint = hints.filter((h) => h.variable === first && h.line <= ref.line && h.line >= from.line).sort((a, b) => b.line - a.line)[0]
            || hints.find((h) => h.variable === first && !innermost(file, h.line));
          const typeName = hint ? hint.type : null;
          let typeSym: Sym | null = null;
          if (typeName) {
            const r = resolveName(file, typeName, from, true);
            if (r.syms.length) { typeSym = r.syms[0]; res = { syms: memberOf(typeSym, ref.name), conf: r.conf <= 2 ? Math.max(r.conf, 0) : 2 }; }
          }
          if (!typeSym && /^[A-Z]/.test(first)) {
            // static access on a class: Cart.create(), Item.new
            const r = resolveName(file, first, from, true);
            if (r.syms.length) {
              const owner = r.syms[0];
              const m = memberOf(owner, ref.name);
              if (m.length) res = { syms: m, conf: r.conf };
              else if (ref.name === 'new') res = { syms: [owner], conf: r.conf };
            }
          }
        }
        if (!res.syms.length) {
          // member name heuristic across the project
          const cands = memberCands(ref.name);
          if (cands.length) res = { syms: cands, conf: cands.length === 1 ? 3 : 4 };
        }
      } else {
        res = resolveName(file, ref.name, from);
      }
      let targets = res.syms.filter((s) => s !== from);
      if (!targets.length) continue;
      if (res.conf === 4) targets = targets.slice(0, MAX_AMBIGUOUS);
      stats.referencesLinked++;
      const confName = CONF_NAMES[res.conf] || 'ambiguous';
      stats.byConfidence[confName] = (stats.byConfidence[confName] || 0) + 1;
      for (const t of targets) {
        let relation = ref.relation;
        if (relation === 'calls' && CLASSLIKE.has(t.kind)) relation = 'instantiates';
        if (relation === 'reads' && CALLABLE.has(t.kind)) relation = 'calls';
        if (relation === 'reads' && CLASSLIKE.has(t.kind)) relation = 'uses_type';
        edges.push({ source_id: from.id, target_id: t.id, confidence: res.conf, candidates: targets.length, ref_count: 1, line: ref.line, relation });
      }
    }
  }

  const raw: RawIndex = {
    files, inheritance, edges,
    symbols: symbols.map((s) => ({ id: s.id, file_id: s.file_id, name: s.name, kind: s.kind, line: s.line, end_line: s.end_line, signature: s.signature, metrics: s.metrics })),
  };
  return { raw, stats };
}
