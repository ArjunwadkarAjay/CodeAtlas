/*
 * The code-health report as Markdown, for the agent (atlas_design), the MCP server and the CLI: the score and
 * its parts, then the riskiest functions (CRAP, cognitive complexity, estimated growth), copies, git hotspots,
 * hidden change coupling and the biggest classes — with ids the agent can open.
 */
import type { HealthReport } from './types.js';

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
