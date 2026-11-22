/*
 * Attach ast-grep scan results to a built index: findings → enclosing nodes,
 * relation rules → custom edges, link rules → link sites (used by links.ts).
 */
import type { CodeAtlasIndex, Finding, IndexNode } from '../../shared/types.js';
import { napiName, type ScanResult, type DocsMode } from '../rules.js';
import { langForPath } from './langs.js';

const CLASSLIKE = new Set(['class', 'struct', 'interface', 'enum', 'object', 'trait', 'protocol', 'record', 'impl', 'extension', 'module', 'namespace']);

/** Innermost node of `file` whose line range contains `line` (or the file node). */
export function nodeAt(index: CodeAtlasIndex, byFile: Map<string, IndexNode[]>, file: string, line: number, name?: string): string | undefined {
  let best: IndexNode | undefined;
  const all = byFile.get(file) || [];
  // A name hint (e.g. the symbol a docs finding is about) wins over nesting: `class C { n() {} }` on one line.
  const named = name ? all.filter((n) => n.name === name && n.line && n.line <= line && (n.endLine || n.line) >= line) : [];
  for (const n of named.length ? named : all) {
    if (n.kind === 'file' || !n.line) continue;
    const end = n.endLine || n.line;
    if (n.line <= line && end >= line && (!best || end - n.line <= (best.endLine || best.line!) - best.line!)) best = n;
  }
  return best ? best.id : byFile.has(file) ? file : undefined;
}

/** Symbol kinds that should carry documentation. */
export const DOCUMENTABLE = new Set(['class', 'struct', 'interface', 'enum', 'trait', 'protocol', 'record', 'object', 'function', 'method', 'constructor', 'type', 'module']);

/**
 * Missing-docs findings for languages that no docs rule covers, derived from
 * the docstring extractor (a symbol without `doc`). Rules stay the primary
 * source; this only fills the gaps so the check spans the whole codebase.
 */
export function fallbackDocFindings(index: CodeAtlasIndex, covered: Set<string>, mode: DocsMode = 'on'): Finding[] {
  if (mode === 'off') return [];
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  const out: Finding[] = [];
  for (const n of index.nodes) {
    if (!DOCUMENTABLE.has(n.kind) || n.doc || n.test || !n.path || !n.line || n.proposed) continue;
    const lang = langForPath(n.path);
    if (!lang || covered.has(lang)) continue;
    if (mode === 'public') {
      if (/^_/.test(n.name)) continue;
      const parent = n.parent ? byId.get(n.parent) : undefined;
      if (parent && (parent.kind === 'function' || parent.kind === 'method')) continue;
    }
    out.push({ rule: 'docs-missing', category: 'docs', severity: 'info', message: `Missing documentation: ${n.kind} ${n.name}`,
      file: n.path, line: n.line, endLine: n.endLine || n.line, node: n.id });
  }
  return out;
}

const SKIP_DIR = /(^|\/)(\.[^/]+|tests?|__tests__|specs?|e2e|fixtures?|__mocks__|node_modules|vendor|third_party|dist|build|out|target|coverage|generated|gen|__pycache__)(\/|$)/i;

/** Folders that hold source files but say nothing about themselves (no README / package doc). */
export function folderDocFindings(index: CodeAtlasIndex, mode: DocsMode = 'on'): Finding[] {
  if (mode === 'off') return [];
  const withSource = new Set<string>();
  for (const n of index.nodes) if (n.kind === 'file' && n.parent && n.path && langForPath(n.path) && !n.test) withSource.add(n.parent);
  const out: Finding[] = [];
  for (const n of index.nodes) {
    if ((n.kind !== 'dir' && n.kind !== 'package') || n.doc || n.proposed || !withSource.has(n.id) || SKIP_DIR.test(n.id)) continue;
    if (mode === 'public' && n.parent) continue; // only top-level source folders
    out.push({ rule: 'docs-folder-missing', category: 'docs', severity: 'info', message: `Missing documentation: folder ${n.name} (add a README.md)`, file: n.id, line: 1, endLine: 1, node: n.id });
  }
  return out;
}

/** Attach a rule scan to a built index: findings to their nodes, custom relations to edges, link sites, and docs findings. */
export function attachScan(index: CodeAtlasIndex, scan: ScanResult, opts?: { docs?: DocsMode }): void {
  const byFile = new Map<string, IndexNode[]>();
  const byName = new Map<string, IndexNode[]>();
  for (const n of index.nodes) {
    if (!n.path) continue;
    if (!byFile.has(n.path)) byFile.set(n.path, []);
    byFile.get(n.path)!.push(n);
    if (n.kind !== 'file' && n.kind !== 'dir' && n.kind !== 'package') {
      if (!byName.has(n.name)) byName.set(n.name, []);
      byName.get(n.name)!.push(n);
    }
  }
  const counts = new Map<string, number>();
  const byId = new Map(index.nodes.map((n) => [n.id, n]));
  index.findings = [];
  for (const f of scan.findings) {
    if (!byFile.has(f.file)) continue; // file not in the graph (ignored / hidden)
    const node = nodeAt(index, byFile, f.file, f.line, f.category === 'docs' ? /:\s*([\w$]+)\s*$/.exec(f.message)?.[1] : undefined);
    const n = node ? byId.get(node) : undefined;
    // Tests need no docs: drop docs findings on test code.
    if (f.category === 'docs' && n && (n.test || (n.kind !== 'file' && byId.get(n.path || '')?.test))) continue;
    counts.set(f.rule, (counts.get(f.rule) || 0) + 1);
    index.findings.push({ ...f, node });
  }
  index.sites = scan.sites.map((s) => ({ ...s, handler: s.handler === '@next' ? undefined : s.handler }));
  for (const s of scan.sites) counts.set(s.rule || '', (counts.get(s.rule || '') || 0) + 1);

  // Custom relations: enclosing symbol → named target (same file, else unique, else ≤3 ambiguous).
  const seen = new Set(index.edges.map((e) => `${e.from}\u0000${e.to}\u0000${e.relation}`));
  for (const r of scan.relations) {
    counts.set(r.ruleId, (counts.get(r.ruleId) || 0) + 1);
    const from = nodeAt(index, byFile, r.file, r.line);
    if (!from) continue;
    const name = r.target.split(/[.:/\s]/).filter(Boolean).pop() || r.target;
    const all = (byName.get(name) || []).filter((n) => n.id !== from);
    const local = all.filter((n) => n.path === r.file);
    const top = all.filter((n) => !n.parent || n.parent === n.path || CLASSLIKE.has(n.kind));
    const targets = local.length ? local : top.length ? top : all;
    if (!targets.length) continue;
    const confidence = local.length || targets.length === 1 ? (local.length ? 'typed' : 'unique') : 'ambiguous';
    for (const t of targets.slice(0, 3)) {
      const k = `${from}\u0000${t.id}\u0000${r.relation}`;
      if (seen.has(k)) continue;
      seen.add(k);
      index.edges.push({ from, to: t.id, relation: r.relation, confidence, count: 1, line: r.line, resolution: `rule:${r.ruleId}`, detail: r.target });
    }
  }
  index.rules = scan.rules.map((r) => ({ ...r, matches: counts.get(r.id) || 0 }));
  const docs = (opts && opts.docs) || 'on';
  if (docs !== 'off') {
    const folders = folderDocFindings(index, docs);
    if (folders.length) {
      index.findings.push(...folders);
      index.rules.push({ id: 'docs-folder-missing', kind: 'finding', category: 'docs', severity: 'info', message: 'Folder has no README or package documentation',
        languages: [], source: '(built-in)', matches: folders.length });
    }
    const covered = new Set<string>();
    for (const r of scan.rules) if (r.category === 'docs') for (const l of r.languages) { const n = napiName(l); if (n) covered.add(n); }
    const extra = fallbackDocFindings(index, covered, docs);
    if (extra.length) {
      index.findings.push(...extra);
      index.rules.push({ id: 'docs-missing', kind: 'finding', category: 'docs', severity: 'info', message: 'Missing documentation (docstring extractor)',
        languages: [...new Set(extra.map((f) => langForPath(f.file) || ''))].filter(Boolean), source: '(built-in)', matches: extra.length });
    }
  }
  index.meta.ruleErrors = scan.errors.length ? scan.errors : undefined;
}
