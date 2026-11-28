/*
 * Code Atlas renderer — Findings ▸ Rules ▸ Suggested: rules and health limits
 * discovered for the open repository. Every suggestion shows why it is made
 * and the evidence (the codebase's own numbers, the standard it follows); the
 * developer adopts or skips each one. Adopting writes codeatlas/design.yml or
 * codeatlas/rules/ after one confirmation, then re-indexes.
 */
import { info } from './glossary.js';
import { h, plural, toast, errText } from './util.js';
import { icon } from './icons.js';
import { state, actions, aiReady } from './context.js';
import { openFile } from './dock.js';
import type { Candidate, DiscoveryResult, LimitReport, RiskBand } from '../../shared/discover.js';

let result: DiscoveryResult | null = null;
let resultFor = '';
let running: Promise<DiscoveryResult | null> | null = null;
const picked = new Set<string>();
/** An assistant run in progress (its focus, or '' for a full run). */
let asking: string | null = null;
/** Severity chosen per rule suggestion. */
const severityOf = new Map<string, string>();

/** Where each source's suggestions come from, in words. */
const SOURCE: Record<string, [string, string]> = {
  calibrated: ['Health limits', 'Calibrated on this codebase: its own metric distribution, with the common limit as the target.'],
  convention: ['Conventions', 'What this codebase almost always does; the rare exceptions are flagged.'],
  docs: ['From your docs', 'Rules your README, AGENTS.md, ADRs or docs wiki state.'],
  commits: ['From your commits', 'Patterns in the commit history.'],
  standard: ['Industry standards', 'Rule packs for your stack, tagged with CWE / OWASP / ISO 5055.'],
  ai: ['Written by the assistant', 'From your docs, the fixes in your history and your stack; each one flags its own bad example, not its good one, and runs on the code without flagging too much.'],
};
const RISK_COLOR: Record<RiskBand['risk'], string> = { low: 'var(--added)', moderate: 'var(--sev-info, #3b82f6)', high: 'var(--sev-warning)', 'very high': 'var(--sev-error)' };

/** The number of suggestions of the last run (for the filter badge), or null before the first run. */
export const count = (): number | null => (result && resultFor === state.root ? result.candidates.length : null);

/** Run discovery on the open repository (reuses a run in progress). */
export async function run(project: string): Promise<DiscoveryResult | null> {
  if (!state.root) return null;
  if (running) return running;
  const root = state.root;
  running = window.atlas.discoverRun(root, project || undefined)
    .then((r) => { result = r; resultFor = root; picked.clear(); for (const c of r.candidates) if (c.confidence === 'high') picked.add(c.id); return r; })
    .catch((e) => { toast(errText(e), 'error'); return null; })
    .finally(() => { running = null; });
  return running;
}

/** A stacked bar of the share of code per risk band. */
function riskBar(bands: RiskBand[]): HTMLElement {
  return h('div.disc-risk', { title: bands.map((b) => `${b.label}: ${Math.round(b.share * 100)} % of the code (${b.risk} risk)`).join('\n') },
    ...bands.filter((b) => b.share > 0).map((b) => h('span', { style: `flex:${b.share};background:${RISK_COLOR[b.risk]}` })));
}

/** One limit: its name and the limit in effect, the risk profile, the numbers and what they say. With an ⓘ for the measure. */
function limitRow(l: LimitReport): HTMLElement {
  const nums = l.n && l.status !== 'few'
    ? `${l.n} ${l.unit.replace(/^per /, '').replace(/ \(.*\)$/, '')}s · ${Math.round(l.compliance * 100)} % within ${l.target} · p90 ${l.p90} (by lines ${l.weighted.p90})`
    : '';
  return h('li.disc-limit' + (l.status === 'over' ? '.over' : l.status === 'tighten' ? '.tighten' : ''), { 'data-limit': l.key, title: `Common limit ${l.target}: ${l.targetSource}` },
    h('div.disc-lhead', h('span', l.label, info(l.key)), h('span.disc-lval', { title: 'The limit in effect (design.yml or the default)' }, String(l.current))),
    ...(l.n && l.risk.length && l.status !== 'few' ? [riskBar(l.risk)] : []),
    ...(nums ? [h('div.small.muted', nums)] : []),
    h('div.small', l.summary));
}

/** One suggestion with its evidence and actions. Rules and layers show what they would flag, their YAML and (rules) a severity picker. Forbidden dependencies and commit conventions say what adopting writes; stated rules cannot be adopted without the assistant. Stated rules offer Write a rule with the assistant. A pack says it is turned on in rules.yml. */
function candidateRow(c: Candidate, project: string, rerender: () => void): HTMLElement {
  const cb = h('input', { type: 'checkbox', 'aria-label': `Select ${c.title}`, onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) picked.add(c.id); else picked.delete(c.id); rerender(); } }) as HTMLInputElement;
  cb.checked = picked.has(c.id);
  const tags = [
    ...(c.newCodeOnly ? [h('span.disc-tag.new', { title: 'Existing code is not flagged; only new and changed code must meet it' }, 'new code only')] : []),
    h('span.disc-tag', { title: 'How sure the evidence is' }, c.confidence),
    ...Object.entries(c.standards || {}).flatMap(([k, v]) => (v || []).map((x) => h('span.disc-tag.std', { title: k.toUpperCase() }, k === 'iso25010' ? `ISO 25010 ${x}` : x))),
  ];
  const ev = c.evidence;
  const evidence = ev.limit ? h('div.small.muted', `Measured ${ev.limit.n} · within ${ev.limit.target}: ${Math.round(ev.limit.compliance * 100)} % · p95 ${ev.limit.p95} · common limit: ${ev.limit.targetSource}`)
    : ev.support != null ? h('div.small.muted', `Seen ${ev.support} times · ${Math.round((ev.confidence || 0) * 100)} % consistent`) : null;
  const what = c.proposal.threshold ? h('div.small', 'Adopting sets ', h('code', `design.yml ▸ thresholds.${c.proposal.threshold.key}: ${c.proposal.threshold.value}`),
    c.proposal.threshold.target != null ? h('span', ' and ', h('code', `targets.${c.proposal.threshold.key}: ${c.proposal.threshold.target}`)) : '', '.')
    : c.proposal.ruleId ? h('div.small', 'Adopting writes ', h('code', `codeatlas/rules/${c.proposal.ruleId}.yml`), ' (checked against its own examples first).')
      : c.kind === 'forbid' ? h('div.small', 'Adopting adds a ', h('code', 'forbid:'), ' entry to design.yml; breaking it is a finding.')
        : c.proposal.design ? h('div.small', 'Adopting writes the layers and the allowed dependencies into ', h('code', 'design.yml'), '.')
          : c.proposal.pack ? h('div.small', 'Adopting turns the pack on in ', h('code', 'codeatlas/rules.yml'), ` (enable: [${c.proposal.pack}]); its rules run on every index from then on.`)
          : c.proposal.commit ? h('div.small', 'Adopting writes ', h('code', 'commitMessage'), ' into codeatlas/rules.yml; the commit box warns when a message does not fit.')
            : c.kind === 'statement' ? h('div.small.muted', 'No rule can be written for this without the assistant.') : null;
  const sev = c.kind === 'rule' ? h('label.small.rd-sev', 'Severity ', h('select.tiny.disc-sev', { 'aria-label': 'Severity', onchange: (e: Event) => severityOf.set(c.id, (e.target as HTMLSelectElement).value) },
    ...['error', 'warning', 'info', 'hint'].map((x) => h('option', { value: x, selected: x === (severityOf.get(c.id) || c.severity) }, x)))) : null;
  const pv = c.preview;
  const preview = pv && pv.matches ? h('details.small.disc-preview', h('summary', `Would flag ${plural(pv.matches, 'place')} today${pv.files ? ` in ${plural(pv.files, 'file')}` : ''}${c.newCodeOnly ? ' (existing ones can be kept as they are)' : ''}`),
    h('ul.plain-list', ...pv.sample.map((x) => h('li', h('button.link.mono', { onclick: () => { void openFile(x.file, x.line); } }, `${x.file}${x.line ? ':' + x.line : ''}`), x.text ? ` ${x.text}` : ''))))
    : pv ? h('div.small.muted', 'Flags nothing today; it keeps new code this way.') : null;
  const code = c.proposal.ruleYaml || c.proposal.design;
  return h('li.disc-row', { 'data-cand': c.id },
    c.kind === 'statement' ? h('span.disc-bullet', { 'aria-hidden': 'true' }, icon('book')) : h('label.check', cb),
    h('div.disc-body',
      h('div.disc-title', c.title, ...tags),
      h('div.small', c.why),
      ...(evidence ? [evidence] : []),
      ...(c.cites && c.cites.length ? [h('div.small.muted', 'From ', ...c.cites.slice(0, 3).map((x, i) => h('span', i ? ' · ' : '', h('code', `${x.file}${x.line ? ':' + x.line : ''}`), ` "${x.text.slice(0, 120)}"`)))] : []),
      ...(preview ? [preview] : []),
      ...(what ? [what] : []),
      ...(code ? [h('details.small', h('summary', c.proposal.ruleYaml ? 'The rule (YAML)' : 'The layers (design.yml)'), h('pre.rule-yaml', code))] : []),
      h('div.rule-actions',
        ...(sev ? [sev] : []),
        ...(c.kind !== 'statement' ? [h('button.tiny.primary.disc-adopt', { onclick: () => { void adopt([c.id], project, rerender); } }, 'Adopt')] : [
          h('button.tiny.disc-ask', { disabled: asking != null, title: 'The assistant writes a rule that checks this, tested on its own examples and on the code', onclick: () => { void ask(project, rerender, focusOf(c)); } }, icon('sparkle'), asking === focusOf(c) ? 'Writing…' : 'Write a rule with the assistant')]),
        h('button.tiny.ghost.disc-skip', { title: 'Hide it; it will not be suggested again (Show skipped brings it back)', onclick: () => { void skip([c.id], project, rerender); } }, 'Skip'))));
}

/** Adopt suggestions after one confirmation that lists what is written; then re-index and run again. Passes the chosen severities. Names codeatlas/rules.yml for the commit convention. Names rules.yml for packs. New code only: baselines what the adopted rules flag today. */
async function adopt(ids: string[], project: string, rerender: () => void): Promise<void> {
  if (!state.root || !result || !ids.length) return;
  const list = result.candidates.filter((c) => ids.includes(c.id));
  const files = new Set(list.map((c) => (c.kind === 'rule' ? 'codeatlas/rules/' : c.kind === 'commit' || c.kind === 'pack' ? 'codeatlas/rules.yml' : 'codeatlas/design.yml')));
  if (!window.confirm(`Adopt ${plural(list.length, 'suggestion')}?\n\n${list.map((c) => '• ' + c.title).join('\n')}\n\nWrites ${[...files].join(' and ')} in the project. Review it in Source control before you commit.`)) return;
  try {
    const choices: Record<string, { severity?: string }> = {};
    for (const id of ids) if (severityOf.has(id)) choices[id] = { severity: severityOf.get(id) };
    const r = await window.atlas.discoverAdopt(state.root, project, ids, choices);
    toast(`Adopted ${plural(r.adopted.length, 'suggestion')}${r.written.length ? ` — wrote ${r.written.join(', ')}` : ''}; re-indexing…`);
    for (const id of ids) picked.delete(id);
    try { await actions.reindex(); } catch (e) { toast(errText(e), 'error'); }
    // new code only: what the adopted rules flag today goes into codeatlas/baseline.json, then re-check
    if (r.baseline.length) {
      try {
        const b = await window.atlas.baselineWrite(state.root, project, r.baseline);
        if (b.added) { toast(`${plural(b.added, 'existing finding')} recorded in ${b.file} — only new ones will show`); await actions.reindex(); }
      } catch (e) { toast(errText(e), 'error'); }
    }
    await run(project);
  } catch (e) { toast(errText(e), 'error'); }
  rerender();
}

/** What the assistant is asked to enforce for a stated rule: the doc line and its text. */
const focusOf = (c: Candidate) => (c.cites && c.cites[0] ? `${c.cites[0].file}:${c.cites[0].line} says: ${c.cites[0].text}` : c.title);

/** Ask the assistant to write rules (from the docs, the fix history, the stack); each is checked before it is listed. */
async function ask(project: string, rerender: () => void, focus = ''): Promise<void> {
  if (!state.root || asking != null) return;
  if (!aiReady()) { toast('Set up an AI provider in Settings ▸ AI assistant'); void actions.openSettings('ai'); return; }
  asking = focus;
  rerender();
  toast(focus ? 'The assistant is writing a rule for it…' : 'The assistant is reading the docs, the fix history and the stack…', 'info', 8000);
  try {
    const before = new Set((result ? result.candidates : []).map((c) => c.id));
    const r = await window.atlas.discoverAsk(state.root, project, focus || undefined);
    result = r; resultFor = state.root;
    const added = r.candidates.filter((c) => c.source === 'ai' && !before.has(c.id)).length;
    toast(added ? `The assistant wrote ${plural(added, 'rule')}; each was checked against its examples and the code` : 'The assistant found no rule that passed the checks', added ? 'info' : 'error');
  } catch (e) { toast(errText(e), 'error'); }
  asking = null;
  rerender();
}

/** Ask the assistant for rules on a topic the developer named (the setup flow's "Rules for this repository"); they are listed under Rules ▸ Suggested. */
export function askRules(focus: string, rerender: () => void): Promise<void> { return ask('', rerender, focus); }

/** Skip suggestions (remembered for this repository in your user data). */
async function skip(ids: string[], project: string, rerender: () => void): Promise<void> {
  if (!state.root) return;
  try { await window.atlas.discoverSkip(state.root, project, ids); await run(project); } catch (e) { toast(errText(e), 'error'); }
  rerender();
}

/** Render the Suggested list into a box (runs discovery the first time). Shows what the docs and the history say. Has Ask the assistant. */
export function render(box: HTMLElement, project: string, onRun?: () => void): void {
  /** Draw the list again (after a run, an adopt or a skip). */
  const rerender = () => render(box, project, onRun);
  box.textContent = '';
  if (!state.root) return;
  if (!result || resultFor !== state.root) {
    box.appendChild(h('div.empty-state', icon('sparkle'), h('span', 'Finding rules and limits that fit this codebase…')));
    void run(project).then((r) => { if (r) { if (onRun) onRun(); else rerender(); } });
    return;
  }
  const r = result;
  const st = r.stack;
  const cands = r.candidates;
  const groups = new Map<string, Candidate[]>();
  for (const c of cands) (groups.get(c.source) || groups.set(c.source, []).get(c.source)!).push(c);
  box.append(
    h('div.rules-intro.small', 'Suggestions fitted to this codebase: limits calibrated on its own numbers, conventions it already follows, and rules from the standards for its stack. ', h('span.muted', 'Nothing changes until you adopt one; adopting writes design.yml or codeatlas/rules/.')),
    h('div.disc-stack.small', h('b', 'Stack '),
      st.languages.slice(0, 6).map((l) => `${l.name} (${plural(l.files, 'file')})`).join(', ') || 'unknown',
      st.frameworks.length ? ` · ${st.frameworks.map((f) => f.name).join(', ')}` : '',
      st.testRunners.length ? ` · tests: ${st.testRunners.join(', ')}` : '',
      st.linters.length ? ` · already checked by ${st.linters.map((l) => l.name).join(', ')}` : '',
      st.docStyle ? ` · docs: ${st.docStyle}` : ''),
    ...(r.docs ? [h('div.disc-stack.small', h('b', 'Docs '), `${plural(r.docs.files, 'file')} read${r.docs.wikiPages ? ` and ${plural(r.docs.wikiPages, 'wiki page')}` : ''} · ${plural(r.docs.statements, 'rule-like statement')}${r.docs.requirements ? ` (${r.docs.requirements} requirements)` : ''}`)] : []),
    ...(r.history ? [h('div.disc-stack.small', h('b', 'History '), `${plural(r.history.commits, 'commit')} in the last year`,
      r.history.shape ? ` · messages: ${r.history.shape.name} (${Math.round(r.history.shape.share * 100)} %)` : ' · no single message style',
      ` · ${plural(r.history.fixes, 'fix')}, ${plural(r.history.reverts, 'revert')}`,
      r.history.fixFiles.length ? h('span', ' · fixes land most in ', ...r.history.fixFiles.slice(0, 3).map((f, i) => h('span', i ? ', ' : '', h('button.link.mono', { onclick: () => { void openFile(f.file); } }, f.file), ` (${f.fixes})`))) : '')] : []),
    ...r.notes.map((n) => h('div.small.muted', n)),
    h('div.find-tools',
      h('button.tiny#discoverRun', { onclick: () => { result = null; rerender(); } }, icon('refresh'), 'Run again'),
      h('button.tiny#discoverAsk', { disabled: asking != null, title: 'The assistant writes rules from your docs, the fixes in your history and your stack; each is checked before it is listed', onclick: () => { void ask(project, rerender); } }, icon('sparkle'), asking === '' ? 'Asking…' : 'Ask the assistant'),
      h('button.tiny.primary#discoverAdoptSel', { disabled: !picked.size, onclick: () => { void adopt([...picked], project, rerender); } }, `Adopt selected (${picked.size})`),
      ...(r.skipped ? [h('button.link.small', { onclick: () => { if (state.root) void window.atlas.discoverSkip(state.root, project, [], true).then(() => { result = null; rerender(); }); } }, `Show ${plural(r.skipped, 'skipped suggestion')}`)] : [])));
  if (!cands.length) box.appendChild(h('div.empty-state', icon('check'), h('span', 'Nothing new to suggest: the limits in effect fit this codebase.')));
  for (const [src, items] of groups) {
    const [label, desc] = SOURCE[src] || [src, ''];
    box.append(h('div.sec-label', `${label} · ${items.length}`), h('div.small.muted', desc), h('ul.disc-rows', ...items.map((c) => candidateRow(c, project, rerender))));
  }
  box.append(
    h('div.sec-label', 'Health limits on this codebase'),
    h('div.small.muted', 'The bar is the share of code (lines) per risk band, green (low) to red (very high). The number on the right is the limit in effect.'),
    h('ul.disc-limits', ...r.limits.map(limitRow)));
}

/** Forget the last run (e.g. after re-indexing). */
export function invalidate(): void { result = null; resultFor = ''; }
