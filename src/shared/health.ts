/*
 * The code-health report as Markdown, for the agent (atlas_design), the MCP server and the CLI: the score and
 * its parts, then the riskiest functions (CRAP, cognitive complexity, estimated growth), copies, git hotspots,
 * hidden change coupling and the biggest classes — with ids the agent can open. Also the same scores grouped by
 * the ISO/IEC 25010:2023 maintainability sub-characteristics (iso25010), shown by the app and the IDE.
 */
import type { HealthReport } from './types.js';

/** One ISO/IEC 25010 maintainability sub-characteristic: the share of points kept by the parts that measure it (null: not measured). */
export interface IsoRow { name: string; description: string; kept: number | null; parts: { label: string; lost: number; max: number }[] }

/**
 * The health and design scores grouped by the five maintainability sub-characteristics of ISO/IEC 25010:2023
 * (analysability, modifiability, testability, modularity, reusability), each with the parts that measure it and the
 * share of their points kept. Same numbers as the scores, another grouping. Testability is not measured (kept null)
 * without a coverage report.
 */
export function iso25010(hr: HealthReport, design: { breakdown: { cycles: number; layers: number; hotspots: number; smells: number } }): IsoRow[] {
  /** A health part as label, points lost and maximum. */
  const hp = (id: string) => { const p = hr.parts.find((x) => x.id === id); return p ? { label: p.label, lost: p.lost, max: p.max } : null; };
  const b = design.breakdown;
  const rows: [string, string, ({ label: string; lost: number; max: number } | null)[]][] = [
    ['Analysability', 'How easily a defect or the effect of a change can be found', [hp('complexity'), hp('maintainability')]],
    ['Modifiability', 'How safely code can be changed without new defects', [hp('hotspots'), { label: 'Hotspots (size)', lost: b.hotspots, max: 20 }]],
    ['Testability', 'How easily tests can be set up and run against it', [hp('coverage')]],
    ['Modularity', 'How well changes stay inside one part', [{ label: 'Cycles', lost: b.cycles, max: 35 }, { label: 'Layers', lost: b.layers, max: 30 }]],
    ['Reusability', 'How readily parts can be used elsewhere', [hp('duplication'), { label: 'Design smells', lost: b.smells, max: 15 }]],
  ];
  return rows.map(([name, description, ps]) => {
    const parts = ps.filter((x): x is { label: string; lost: number; max: number } => !!x);
    const lost = parts.reduce((t, x) => t + x.lost, 0), max = parts.reduce((t, x) => t + x.max, 0);
    const unmeasured = name === 'Testability' && !hr.coverage && !((hr.top && hr.top.crap) || []).length;
    return { name, description, kept: unmeasured ? null : max ? Math.max(0, 1 - lost / max) : 1, parts };
  });
}

/** Code health as Markdown (empty when there is none). */
export function healthMarkdown(h: HealthReport | undefined): string {
  if (!h) return '';
  const L: string[] = ['', `## Code health: ${h.score}/100 (${h.grade}) · ${h.functions} functions`];
  for (const p of h.parts) L.push(`- ${p.label}: −${p.lost}/${p.max} — ${p.value}`);
  /** A markdown list of the worst functions. */
  const list = (title: string, rows: string[]) => { if (rows.length) { L.push('', `### ${title}`); L.push(...rows.slice(0, 10).map((r) => `- ${r}`)); } };
  list('Riskiest to change (CRAP = cc² · (1 − coverage)³ + cc)', h.top.crap.map((r) => `${r.id} — CRAP ${r.value}`));
  list('Hardest to understand (cognitive complexity)', h.top.cognitive.filter((r) => r.value > 0).map((r) => `${r.id} — ${r.value}`));
  list('Fastest growth (estimated from loops, sorting, recursion)', h.top.bigO.filter((r) => r.value >= 20).map((r) => `${r.id} — ${r.label}`));
  list('Copies', h.duplication.clones.map((c) => `${c.a.file}:${c.a.from}-${c.a.to} ↔ ${c.b.file}:${c.b.from}-${c.b.to} (${c.lines} lines)`));
  if (h.history) {
    list(`Hotspots (git, ${h.history.months} months; truck factor ${h.history.truckFactor})`, h.history.hotspots.map((x) => `${x.file} — ${x.commits} commits, complexity ${x.cc}`));
    list('Change together without a dependency (hidden coupling)', h.history.coupling.filter((c) => !c.dependent).map((c) => `${c.a} ↔ ${c.b} — ${Math.round(c.degree * 100)}% of commits`));
  }
  list('Largest classes (WMC, CBO, RFC)', h.classes.map((c) => `${c.id} — WMC ${c.wmc}, CBO ${c.cbo}, RFC ${c.rfc}, DIT ${c.dit}`));
  if (!h.coverage) L.push('', 'No coverage report: CRAP and per-function coverage need one (lcov, Istanbul, Cobertura, coverage.py, JaCoCo, Go).');
  return L.join('\n');
}
