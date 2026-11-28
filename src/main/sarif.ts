/*
 * Findings from other static analyzers, through SARIF 2.1.0 (the OASIS standard most analyzers write: ESLint,
 * Ruff, Semgrep / Opengrep, CodeQL, golangci-lint, PMD, SpotBugs, Bandit, Checkov…). Code Atlas does not run
 * them (their configs can run project code); it reads the reports they leave, from Settings or the usual
 * places, and shows their results next to its own findings, attached to the innermost symbol.
 */
import * as fs from 'fs';
import * as path from 'path';
import { nodeAt } from './indexer/attach.js';
import type { CodeAtlasIndex, Finding, IndexNode } from '../shared/types.js';

/** Folders searched for *.sarif reports (not recursively), relative to the repository. */
export const SARIF_DIRS = ['.', 'codeatlas/reports', 'reports', 'build/reports', '.sarif', 'sarif', 'out'];

/** The SARIF reports of a repository: the paths given (comma separated) or every *.sarif in the usual folders. */
export function findSarif(root: string, explicit?: string): string[] {
  const out: string[] = [];
  if (explicit && explicit.trim()) {
    for (const p of explicit.split(',').map((x) => x.trim()).filter(Boolean)) { const f = path.resolve(root, p); try { if (fs.statSync(f).isFile()) out.push(f); } catch { /* absent */ } }
    return out;
  }
  for (const d of SARIF_DIRS) {
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(root, d)); } catch { continue; }
    for (const n of names) if (/\.sarif(\.json)?$/i.test(n)) out.push(path.join(root, d, n));
  }
  return out;
}

/** A result as Code Atlas reads it. */
interface SarifResult { tool: string; rule: string; level: string; message: string; uri: string; line: number; endLine: number; help?: string }

/** Read one SARIF log's results (all runs). */
export function parseSarif(text: string): SarifResult[] {
  const log = JSON.parse(text) as { runs?: { tool?: { driver?: { name?: string; rules?: { id: string; shortDescription?: { text?: string }; fullDescription?: { text?: string }; help?: { text?: string } }[] } }; originalUriBaseIds?: Record<string, { uri?: string }>; results?: unknown[] }[] };
  const out: SarifResult[] = [];
  for (const run of log.runs || []) {
    const tool = (run.tool && run.tool.driver && run.tool.driver.name) || 'analyzer';
    const rules = new Map(((run.tool && run.tool.driver && run.tool.driver.rules) || []).map((r) => [r.id, r]));
    const bases = run.originalUriBaseIds || {};
    for (const raw of run.results || []) {
      const r = raw as { ruleId?: string; rule?: { id?: string }; level?: string; message?: { text?: string; markdown?: string }; locations?: { physicalLocation?: { artifactLocation?: { uri?: string; uriBaseId?: string }; region?: { startLine?: number; endLine?: number } } }[] };
      const loc = r.locations && r.locations[0] && r.locations[0].physicalLocation;
      if (!loc || !loc.artifactLocation || !loc.artifactLocation.uri) continue;
      const base = loc.artifactLocation.uriBaseId && bases[loc.artifactLocation.uriBaseId] ? bases[loc.artifactLocation.uriBaseId].uri || '' : '';
      const id = r.ruleId || (r.rule && r.rule.id) || 'result';
      const meta = rules.get(id);
      const line = (loc.region && loc.region.startLine) || 1;
      out.push({
        tool, rule: id, level: r.level || 'warning', message: (r.message && (r.message.text || r.message.markdown)) || (meta && meta.shortDescription && meta.shortDescription.text) || id,
        uri: base + loc.artifactLocation.uri, line, endLine: (loc.region && loc.region.endLine) || line,
        help: meta ? (meta.fullDescription && meta.fullDescription.text) || (meta.help && meta.help.text) || (meta.shortDescription && meta.shortDescription.text) : undefined,
      });
    }
  }
  return out;
}

const LEVEL: Record<string, Finding['severity']> = { error: 'error', warning: 'warning', note: 'info', none: 'hint' };

/** A rule id for a tool's rule: "<tool>:<rule>" in lower case, safe for rules.yml. */
export const sarifRuleId = (tool: string, rule: string) => `${tool}:${rule}`.toLowerCase().replace(/[^a-z0-9@._:/-]+/g, '-').slice(0, 80);

/** Read the SARIF reports of a repository into findings on the index (category "external"); returns how many reports were read. */
export function attachSarif(index: CodeAtlasIndex, root: string, explicit?: string): number {
  const reports = findSarif(root, explicit);
  index.findings = (index.findings || []).filter((f) => f.category !== 'external');
  index.rules = (index.rules || []).filter((r) => r.category !== 'external');
  if (!reports.length) return 0;
  const files = index.nodes.filter((n) => n.kind === 'file').map((n) => n.id);
  const fileSet = new Set(files);
  const byFile = new Map<string, IndexNode[]>();
  for (const n of index.nodes) if (n.path) { const l = byFile.get(n.path); if (l) l.push(n); else byFile.set(n.path, [n]); }
  /** A report path (file URI, absolute or relative) as a repository file, by suffix when needed. */
  const toRepo = (uri: string): string | null => {
    let p = decodeURIComponent(uri.replace(/^file:\/\//, ''));
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
    const rel = path.isAbsolute(p) ? path.relative(root, p).split(path.sep).join('/') : p.replace(/^\.\//, '');
    if (fileSet.has(rel)) return rel;
    const hit = files.filter((f) => rel.endsWith('/' + f) || f.endsWith('/' + rel));
    return hit.length === 1 ? hit[0] : null;
  };
  const counts = new Map<string, { n: number; f: Finding }>();
  let read = 0;
  for (const rep of reports) {
    let results: SarifResult[];
    try { results = parseSarif(fs.readFileSync(rep, 'utf8')); read++; } catch { continue; }
    for (const r of results) {
      const file = toRepo(r.uri);
      if (!file) continue;
      const rule = sarifRuleId(r.tool, r.rule);
      const f: Finding = { rule, category: 'external', severity: LEVEL[r.level] || 'warning', message: r.message.split('\n')[0].slice(0, 300), note: `${r.tool}${r.help ? ': ' + r.help.slice(0, 400) : ''} (from ${path.relative(root, rep) || path.basename(rep)})`, file, line: r.line, endLine: r.endLine, node: nodeAt(index, byFile, file, r.line) };
      index.findings.push(f);
      const c = counts.get(rule);
      if (c) c.n++; else counts.set(rule, { n: 1, f });
    }
  }
  for (const [id, c] of counts) index.rules.push({ id, kind: 'finding', category: 'external', severity: c.f.severity, message: c.f.note || id, languages: [], source: '(SARIF report)', matches: c.n });
  return read;
}

/** A key that changes when the reports change (part of the index sync key). */
export function sarifStamp(root: string, explicit?: string): string {
  return findSarif(root, explicit).map((f) => { try { return `${f}:${fs.statSync(f).mtimeMs}`; } catch { return f; } }).join('|');
}
