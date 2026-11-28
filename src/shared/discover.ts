/*
 * Discovery of rules and health limits for the repository at hand: the shared
 * candidate model and the calibration of health limits from the codebase's own
 * metric distributions. Pure: no I/O (the main process adds the stack profile,
 * reads files and writes what the developer adopts).
 *
 * Calibration follows the literature on metric thresholds:
 *   - quantiles weighted by code volume (Alves, Ypma & Visser, "Deriving Metric
 *     Thresholds from Benchmark Data", ICSM 2010) and risk profiles: the share of
 *     code in each risk band (SIG maintainability model, Heitlager et al. 2007);
 *   - relative thresholds, "p % of the functions have M ≤ k" (Oliveira, Valente
 *     et al., CSMR-WCRE / ICSME 2014);
 *   - the common limit of each metric as the target (McCabe 10, SonarSource
 *     cognitive 15, crap4j 30, Visual Studio Maintainability Index 10 …), and a
 *     gate the code already meets, so nothing gets worse (Clean as You Code).
 */
import { DEFAULT_THRESHOLDS, CALLABLE, TYPE_KINDS, paramCount, type Thresholds } from './design.js';
import type { CodeAtlasIndex, IndexNode } from './types.js';

/** Where a candidate comes from. */
export type CandidateSource = 'standard' | 'calibrated' | 'convention' | 'docs' | 'commits' | 'ai';

/** A share of code in one risk band, e.g. { label: '11–20', share: 0.12 }. */
export interface RiskBand { label: string; share: number; risk: 'low' | 'moderate' | 'high' | 'very high' }

/** The distribution of one metric over the codebase and what calibration makes of it. */
export interface LimitReport {
  key: keyof Thresholds;
  label: string;
  /** what one value measures, e.g. "per function" */
  unit: string;
  /** how many functions, classes or files were measured */
  n: number;
  /** lower values are worse (Maintainability Index) */
  lowerIsWorse?: boolean;
  /** the common limit (the default) and where it comes from */
  target: number;
  targetSource: string;
  /** the limit in effect now (design.yml or the default) */
  current: number;
  /** share of measured items within the target (0..1) */
  compliance: number;
  /** plain quantiles (by count) */
  p50: number; p90: number; p95: number; p98: number;
  /** quantiles weighted by lines of code (Alves et al.) */
  weighted: { p70: number; p80: number; p90: number };
  /** share of code (lines) per risk band */
  risk: RiskBand[];
  status: 'meets' | 'tighten' | 'over' | 'few';
  /** one sentence on what the numbers say */
  summary: string;
}

/** One suggestion: a rule, a limit or layers, with the evidence behind it and what adopting it writes. Kinds include forbid, commit and statement. A pack candidate turns on a standards pack. */
export interface Candidate {
  /** stable id (the same suggestion keeps its id between runs) */
  id: string;
  source: CandidateSource;
  kind: 'rule' | 'limit' | 'layers' | 'forbid' | 'commit' | 'statement' | 'pack';
  title: string;
  /** why it is suggested, in one or two sentences */
  why: string;
  standards?: { cwe?: string[]; owasp?: string[]; iso5055?: string[]; iso25010?: string[] };
  /** the doc or wiki statements, or commits, it comes from */
  cites?: { file: string; line?: number; text: string }[];
  evidence: { support?: number; confidence?: number; examples?: { file: string; line?: number; text?: string }[]; limit?: LimitReport };
  /** what it would flag today */
  preview?: { matches: number; files: number; sample: { file: string; line?: number; text?: string }[] };
  proposal: {
    threshold?: { key: keyof Thresholds; value: number; target?: number; reason: string };
    ruleYaml?: string;
    ruleId?: string;
    /** a design.yml snippet (layers / allow, or forbid) */
    design?: string;
    /** a standards pack to turn on (codeatlas/rules.yml `enable`) */
    pack?: string;
    /** a commit-message convention for codeatlas/rules.yml */
    commit?: { pattern: string; example: string; name: string };
  };
  severity: 'error' | 'warning' | 'info' | 'hint';
  /** apply to new code only (existing matches are recorded in the baseline) */
  newCodeOnly: boolean;
  confidence: 'high' | 'medium';
}

/** What a discovery run returns. `docs` and `history` summarise what the docs and the commits say. */
export interface DiscoveryResult {
  stack: StackProfile;
  limits: LimitReport[];
  candidates: Candidate[];
  /** candidates hidden because the developer skipped them before */
  skipped: number;
  /** sources that did not run, with the reason (e.g. no wiki, no git) */
  notes: string[];
  /** what the docs and the wiki state: files read, normative statements, EARS requirements */
  docs?: { files: number; wikiPages: number; statements: number; requirements: number };
  /** what the commit history says */
  history?: { commits: number; shape?: { name: string; share: number }; fixes: number; reverts: number; fixFiles: { file: string; fixes: number }[] };
}

/** The languages, frameworks, test runners and tools of a repository. */
export interface StackProfile {
  languages: { name: string; files: number; loc: number }[];
  frameworks: { name: string; via: string }[];
  testRunners: string[];
  linters: { name: string; file: string }[];
  /** the docstring style most docs use, when one dominates */
  docStyle?: string;
}

// ------------------------------------------------------------ statistics

/** The q-quantile (0..1) of numbers: the smallest value with at least q of the items at or below it. */
export function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1));
  return s[i];
}

/** The q-quantile weighted by `weights` (e.g. lines of code): the smallest value with at least q of the total weight at or below it. */
export function weightedQuantile(values: number[], weights: number[], q: number): number {
  if (!values.length) return 0;
  const idx = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const total = idx.reduce((t, i) => t + Math.max(0, weights[i] || 0), 0);
  if (!(total > 0)) return quantile(values, q);
  let cum = 0;
  for (const i of idx) { cum += Math.max(0, weights[i] || 0); if (cum >= q * total - 1e-9) return values[i]; }
  return values[idx[idx.length - 1]];
}

/** The largest value with at least p of the items at or above it (the quantile for metrics where lower is worse). */
export function lowerQuantile(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, s.length - Math.ceil(p * s.length)))];
}

/** The relative threshold of Oliveira et al.: the smallest k with at least p of the items ≤ k (the largest k with p ≥ k when lower is worse). */
export function relativeThreshold(values: number[], p: number, lowerIsWorse = false): number {
  return lowerIsWorse ? lowerQuantile(values, p) : quantile(values, p);
}

/** Share of weight (code lines) per band. `edges` are the upper bounds of the low, moderate and high bands (descending when lower is worse). */
export function riskProfile(values: number[], weights: number[], edges: [number, number, number], lowerIsWorse = false): RiskBand[] {
  const total = values.reduce((t, _, i) => t + Math.max(0, weights[i] || 0), 0) || 1;
  const sum = [0, 0, 0, 0];
  values.forEach((v, i) => {
    const b = lowerIsWorse ? (v >= edges[0] ? 0 : v >= edges[1] ? 1 : v >= edges[2] ? 2 : 3) : (v <= edges[0] ? 0 : v <= edges[1] ? 1 : v <= edges[2] ? 2 : 3);
    sum[b] += Math.max(0, weights[i] || 0);
  });
  const labels = lowerIsWorse
    ? [`≥ ${edges[0]}`, `${edges[1]}–${edges[0] - 1}`, `${edges[2]}–${edges[1] - 1}`, `< ${edges[2]}`]
    : [`≤ ${edges[0]}`, `${edges[0] + 1}–${edges[1]}`, `${edges[1] + 1}–${edges[2]}`, `> ${edges[2]}`];
  const risks: RiskBand['risk'][] = ['low', 'moderate', 'high', 'very high'];
  return labels.map((label, i) => ({ label, share: Math.round((sum[i] / total) * 1000) / 1000, risk: risks[i] }));
}

// ------------------------------------------------------------ calibration

/** How each limit is measured, its common value with the source, its risk bands and the lowest limit worth suggesting. */
interface LimitSpec {
  key: keyof Thresholds; label: string; unit: string; source: string;
  bands: [number, number, number]; floor: number; lowerIsWorse?: boolean;
}
const SPECS: LimitSpec[] = [
  { key: 'cyclomatic', label: 'Cyclomatic complexity', unit: 'per function', source: 'McCabe (1976): 10', bands: [10, 20, 50], floor: 5 },
  { key: 'cognitive', label: 'Cognitive complexity', unit: 'per function', source: 'SonarSource: 15', bands: [15, 25, 40], floor: 8 },
  { key: 'functionLines', label: 'Function length (lines)', unit: 'per function', source: 'Code Atlas default 60; SIG unit size bands 15 / 30 / 60', bands: [15, 30, 60], floor: 30 },
  { key: 'params', label: 'Parameters', unit: 'per function', source: 'Code Atlas default 5; SIG unit interfacing bands 2 / 4 / 6', bands: [2, 4, 6], floor: 4 },
  { key: 'fanOut', label: 'Functions called', unit: 'per function', source: 'Code Atlas default 15', bands: [7, 15, 30], floor: 7 },
  { key: 'maintainability', label: 'Maintainability Index', unit: 'per function', source: 'Visual Studio: below 10 is low, 10–19 moderate', bands: [20, 10, 5], floor: 10, lowerIsWorse: true },
  { key: 'crap', label: 'CRAP score', unit: 'per function (with coverage)', source: 'crap4j (Savoia & Evans 2007): 30', bands: [15, 30, 60], floor: 15 },
  { key: 'classMembers', label: 'Members per class', unit: 'per class', source: 'Code Atlas default 25', bands: [10, 25, 50], floor: 10 },
  { key: 'fileSymbols', label: 'Functions and types per file', unit: 'per file', source: 'Code Atlas default 40', bands: [15, 40, 80], floor: 15 },
];

/** Fewer measured items than this and a limit is not calibrated. */
export const MIN_SAMPLE = 30;

/** The value of each metric per measured item (with its weight, lines of code) from the index. */
export function measurements(index: CodeAtlasIndex): Map<keyof Thresholds, { v: number[]; w: number[] }> {
  const out = new Map<keyof Thresholds, { v: number[]; w: number[] }>();
  /** Add one measurement with its weight. */
  const put = (k: keyof Thresholds, v: number, w: number) => { let m = out.get(k); if (!m) out.set(k, (m = { v: [], w: [] })); m.v.push(v); m.w.push(Math.max(1, w)); };
  const kids = new Map<string, IndexNode[]>();
  for (const n of index.nodes) if (n.parent) { const l = kids.get(n.parent); if (l) l.push(n); else kids.set(n.parent, [n]); }
  const fanOut = new Map<string, Set<string>>();
  for (const e of index.edges) if (e.relation === 'calls' && e.from !== e.to && e.confidence !== 'ambiguous') { let s = fanOut.get(e.from); if (!s) fanOut.set(e.from, (s = new Set())); s.add(e.to); }
  /** Lines a symbol spans. */
  const linesOf = (n: IndexNode) => (n.line && n.endLine ? n.endLine - n.line + 1 : 0);
  for (const n of index.nodes) {
    if (n.test || n.proposed) continue;
    if (CALLABLE.has(n.kind)) {
      const lines = linesOf(n);
      if (!lines) continue;
      const m = n.metrics;
      put('functionLines', lines, lines);
      put('params', paramCount(n.signature), lines);
      put('fanOut', fanOut.get(n.id)?.size || 0, lines);
      if (m) {
        put('cyclomatic', m.cc, m.loc || lines);
        put('cognitive', m.cog, m.loc || lines);
        put('maintainability', m.mi, m.loc || lines);
        if (m.crap != null) put('crap', m.crap, m.loc || lines);
      }
    } else if (TYPE_KINDS.has(n.kind) && n.kind !== 'type' && n.kind !== 'union') {
      put('classMembers', (kids.get(n.id) || []).length, linesOf(n));
    } else if (n.kind === 'file') {
      let s = 0;
      /** Count the functions and types under a node. */
      const walk = (id: string) => { for (const k of kids.get(id) || []) { if (CALLABLE.has(k.kind) || TYPE_KINDS.has(k.kind)) s++; walk(k.id); } };
      walk(n.id);
      if (s) put('fileSymbols', s, n.fileMetrics ? n.fileMetrics.loc : linesOf(n));
    }
  }
  return out;
}

/** Round a suggested limit: whole numbers, and up to a round number above 20. */
const roundUp = (x: number) => (x > 20 ? Math.ceil(x / 5) * 5 : Math.ceil(x));
/** Round a suggested lower limit down (to 5 above 20). */
const roundDown = (x: number) => (x > 20 ? Math.floor(x / 5) * 5 : Math.floor(x));
/** A share as a percentage. */
const pctText = (x: number) => `${Math.round(x * 100)} %`;

/**
 * Calibrate every health limit on the codebase.
 * For each metric: its distribution, risk profile and compliance with the common limit; and a candidate when
 *   - the code is well within the limit (98 % at or below 70 % of it): tighten to what the code already meets, or
 *   - fewer than 90 % meet the common limit: a gate at today's 95th percentile for new code, the common limit kept as the target.
 * `current` is the limit in effect now (design.yml or the default).
 */
export function calibrate(index: CodeAtlasIndex, current: Thresholds = DEFAULT_THRESHOLDS): { limits: LimitReport[]; candidates: Candidate[] } {
  const data = measurements(index);
  const limits: LimitReport[] = [];
  const candidates: Candidate[] = [];
  for (const s of SPECS) {
    const d = data.get(s.key) || { v: [], w: [] };
    const target = DEFAULT_THRESHOLDS[s.key];
    const n = d.v.length;
    const lw = !!s.lowerIsWorse;
    const within = n ? d.v.filter((x) => (lw ? x >= target : x <= target)).length / n : 1;
    /** A percentile in the metric's direction (lower is worse for MI). */
    const q = (p: number) => (lw ? lowerQuantile(d.v, p) : quantile(d.v, p));
    /** A line-weighted percentile in the metric's direction. */
    const wq = (p: number) => weightedQuantile(d.v, d.w, lw ? 1 - p : p);
    const rep: LimitReport = {
      key: s.key, label: s.label, unit: s.unit, n, lowerIsWorse: lw || undefined, target, targetSource: s.source, current: current[s.key],
      compliance: Math.round(within * 1000) / 1000,
      p50: q(0.5), p90: q(0.9), p95: q(0.95), p98: q(0.98),
      weighted: { p70: wq(0.7), p80: wq(0.8), p90: wq(0.9) },
      risk: n ? riskProfile(d.v, d.w, s.bands, lw) : [], status: 'meets', summary: '',
    };
    if (n < MIN_SAMPLE) {
      rep.status = 'few';
      rep.summary = n ? `Only ${n} measured; at least ${MIN_SAMPLE} are needed to calibrate.` : s.key === 'crap' ? 'No coverage report, so no CRAP scores.' : 'Nothing measured.';
      limits.push(rep);
      continue;
    }
    let value: number | null = null, reason = '', newCodeOnly = false, title = '';
    if (within < 0.9) {
      const gate = lw ? roundDown(relativeThreshold(d.v, 0.95, true)) : roundUp(relativeThreshold(d.v, 0.95));
      rep.status = 'over';
      rep.summary = `${pctText(within)} of ${s.unit.replace('per ', '')}s meet the common limit of ${target}; 95 % are ${lw ? 'at or above' : 'at or below'} ${gate}.`;
      if (gate !== current[s.key] && gate !== target) {
        value = gate; newCodeOnly = true;
        title = `${s.label}: gate at ${gate}, target ${target}`;
        reason = `Only ${pctText(within)} meet the common limit (${s.source}). A limit at ${gate}, which 95 % of today's code meets, stops it getting worse; ${target} stays the target for new and changed code.`;
      }
    } else {
      const tight = lw ? null : roundUp(Math.max(s.floor, rep.p98));
      if (tight != null && rep.p98 <= 0.7 * target && tight < current[s.key]) {
        rep.status = 'tighten';
        value = tight;
        title = `${s.label}: tighten to ${tight}`;
        reason = `98 % of ${s.unit.replace('per ', '')}s are at or below ${rep.p98}, well under the common limit of ${target} (${s.source}). A limit of ${tight} keeps the code as simple as it is now.`;
        rep.summary = `Well within the common limit: 98 % at or below ${rep.p98}.`;
      } else {
        rep.summary = `${pctText(within)} meet the common limit of ${target}.`;
      }
    }
    limits.push(rep);
    if (value != null) {
      candidates.push({
        id: `limit:${s.key}:${value}`, source: 'calibrated', kind: 'limit', title, why: reason,
        standards: { iso25010: [s.key === 'crap' ? 'testability' : s.key === 'fanOut' || s.key === 'classMembers' || s.key === 'fileSymbols' ? 'modularity' : 'analysability'] },
        evidence: { limit: rep },
        proposal: { threshold: { key: s.key, value, target: newCodeOnly ? target : undefined, reason } },
        severity: 'warning', newCodeOnly, confidence: n >= 200 ? 'high' : 'medium',
      });
    }
  }
  return { limits, candidates };
}

/** The discovery result as markdown (for the agent, the MCP tool and the CLI). Each suggestion shows its kind, the lines it cites and what it flags today. */
export function discoveryMarkdown(r: DiscoveryResult): string {
  const out: string[] = ['# Discovered rules and limits', ''];
  const st = r.stack;
  out.push(`**Stack:** ${st.languages.map((l) => `${l.name} (${l.files} files)`).join(', ') || 'unknown'}${st.frameworks.length ? ` · ${st.frameworks.map((f) => f.name).join(', ')}` : ''}${st.testRunners.length ? ` · tests: ${st.testRunners.join(', ')}` : ''}${st.linters.length ? ` · linters: ${st.linters.map((l) => l.name).join(', ')}` : ''}`, '');
  out.push('## Health limits', '', '| Limit | Measured | Target | In effect | Within target | p90 | Status |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const l of r.limits) out.push(`| ${l.label} | ${l.n} | ${l.target} | ${l.current} | ${l.n ? pctText(l.compliance) : '—'} | ${l.n ? l.p90 : '—'} | ${l.summary} |`);
  out.push('', `## Suggestions (${r.candidates.length})`, '');
  for (const c of r.candidates) out.push(`- **${c.title}** [${c.source} · ${c.kind}${c.newCodeOnly ? ', new code only' : ''}] — ${c.why}${c.cites && c.cites.length ? ` (from ${c.cites.map((x) => `${x.file}${x.line ? ':' + x.line : ''}`).join(', ')}: "${c.cites[0].text.slice(0, 300)}")` : ''}${c.preview && c.preview.matches ? ` — flags ${c.preview.matches} today` : ''}`);
  if (!r.candidates.length) out.push('Nothing new to suggest.');
  if (r.skipped) out.push('', `${r.skipped} skipped before.`);
  if (r.notes.length) out.push('', ...r.notes.map((n) => `> ${n}`));
  return out.join('\n');
}
