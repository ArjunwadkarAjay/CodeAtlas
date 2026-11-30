/*
 * Behaviour docs: the project's business logic, terms, C4 diagrams, EARS requirements and app flows,
 * kept in the docs wiki under openwiki/behaviour/ (format: skills/codeatlas-behaviour/SKILL.md).
 *
 *   defaultBrief()     the OpenWiki brief (openwiki/INSTRUCTIONS.md) that asks for these docs
 *   checkBehaviour()   what is present, missing or incomplete (no AI)
 *   agentsBlock()      the Code Atlas block for AGENTS.md / CLAUDE.md / GEMINI.md / Copilot instructions
 *   upsertBlock()      put that block into a file, leaving the rest (OpenWiki's own block included)
 *
 * Shared by the main process, the CLI and the tests; no file access here.
 */

/** Where the behaviour docs live, relative to the repository root. */
export const BEHAVIOUR_DIR = 'openwiki/behaviour';
/** OpenWiki's user-owned brief, relative to the repository root. */
export const BRIEF_FILE = 'openwiki/INSTRUCTIONS.md';
/** The first line of the Code Atlas brief (to tell it from a custom one). */
export const BRIEF_MARK = '<!-- codeatlas:behaviour-brief v1 -->';

/** The default wiki brief: what the wiki covers and the behaviour docs it must keep. */
export function defaultBrief(): string {
  return `${BRIEF_MARK}
# OpenWiki brief

Document this repository for developers and AI assistants: how the code is organised **and what the system does**.
Besides the usual pages (quickstart, architecture, modules), keep the **behaviour docs** under \`openwiki/behaviour/\`.
The exact formats, with examples, are in the Code Atlas guide "behaviour" (skills/codeatlas-behaviour/SKILL.md).

## Behaviour docs (openwiki/behaviour/)
- \`README.md\` — an index with one line per file below.
- \`business/<domain>.md\` — for each domain: what it is for, then **Rules** (table: Rule | Detail | Where in code), **Invariants**, **Calculations**, **Edge cases and policies**. Short, factual, every rule cites its file or symbol. This is the business context assistants read before changing code.
- \`terms.md\` — two tables in this order: **Domains** (Domain | Purpose | Main folders / services | Owner) for the whole project, and **Terms (cross-repo)** (Term | Meaning | Domain | Where in code) explaining the words the codebase uses, across linked repositories.
- \`c4-context.md\` — C4 level 1 (system context): a Mermaid \`flowchart\` with the people, this system as one box, the external systems and labelled relations, then a 3–5 line **Note**.
- \`c4-containers.md\` — C4 level 2 (containers): a Mermaid \`flowchart\` with the web apps, APIs, services, workers, databases and queues, technology and protocol on each relation, then a short **Note** naming the domain each container serves.
- \`ears/<domain>.md\` — requirements engineering, one file per domain: a table ID (\`<CODE>-NNN\`) | Pattern (Ubiquitous / Event-driven / State-driven / Unwanted / Optional) | Requirement ("When …, the system shall …") | Verified by (the test, or — ).
- \`app-flows/<domain>.md\` — user stories as Cockburn fully-dressed use cases, one section per user goal: **Primary actor**, **Scope** and **Level**, **Stakeholders and interests**, **Screen / entry point**, **Preconditions**, **Trigger**, **Main success scenario** (numbered), **Extensions** (2a, 3a…), **Postconditions**, **App logic** (the files, symbols and requirement IDs that implement it).

## Rules
- A domain is a business capability (e.g. Checkout, Inventory), named the same in business/, ears/, app-flows/ and the Domains table.
- Mermaid diagrams use \`flowchart\` only (no C4Context syntax, no HTML in labels).
- Read the code's own docs (docstrings, folder READMEs) and the code; trust the code and note mismatches.
- When code changes behaviour, update the matching business rules, requirements, flows, terms and diagrams in the same change. Never reuse or delete a requirement ID; mark it Withdrawn.
`;
}

/** Is a brief the Code Atlas default (possibly edited)? */
export const isDefaultBrief = (text: string): boolean => text.trimStart().startsWith(BRIEF_MARK);

/** One item of the behaviour checklist. */
export interface BehaviourItem { id: string; label: string; status: 'ok' | 'missing' | 'incomplete'; detail: string; file?: string }

/** The markdown tables of a text: each a list of rows (cells), header first. */
function tables(text: string): string[][][] {
  const out: string[][][] = [];
  let cur: string[][] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (/^\|.*\|$/.test(t)) {
      if (/^\|[\s:|-]+\|$/.test(t)) continue;
      cur.push(t.slice(1, -1).split('|').map((c) => c.trim()));
    } else if (cur.length) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out;
}
/** The table whose header has every one of these words (case-insensitive). */
const tableWith = (text: string, words: string[]) => tables(text).find((t) => words.every((w) => t[0].some((c) => c.toLowerCase().includes(w))));
/** Domain name of a file (business/checkout.md → checkout). */
const domainOf = (f: string) => f.split('/').pop()!.replace(/\.md$/i, '').toLowerCase();

/**
 * Check the behaviour docs: `files` maps paths relative to the behaviour folder (e.g. "terms.md",
 * "ears/checkout.md") to their text. Returns one item per part, in reading order.
 */
export function checkBehaviour(files: Record<string, string>): BehaviourItem[] {
  const items: BehaviourItem[] = [];
  const names = Object.keys(files);
  /** The markdown files of a subfolder (without READMEs). */
  const under = (dir: string) => names.filter((n) => n.startsWith(dir + '/') && /\.md$/i.test(n) && !/readme\.md$/i.test(n));
  /** Add one checklist item. */
  const add = (id: string, label: string, status: BehaviourItem['status'], detail: string, file?: string) => items.push({ id, label, status, detail, file });

  // business logic
  const business = under('business');
  if (!business.length) add('business', 'Business logic', 'missing', 'No business/<domain>.md yet.');
  else {
    const thin = business.filter((f) => !/\|\s*rule\s*\|/i.test(files[f]) && !/^##\s*rules/im.test(files[f]));
    add('business', 'Business logic', thin.length ? 'incomplete' : 'ok', thin.length ? `No Rules section: ${thin.join(', ')}` : `${business.length} domain(s)`, business[0] && `business/${business[0].split('/').pop()}`);
  }

  // terms
  const terms = files['terms.md'];
  const domainsTable = terms ? tableWith(terms, ['domain', 'purpose']) : undefined;
  if (!terms) add('terms', 'Terms', 'missing', 'No terms.md yet.');
  else {
    const termsTable = tableWith(terms, ['term', 'meaning']);
    const miss = [!domainsTable && 'the Domains table', !termsTable && 'the Terms (cross-repo) table'].filter(Boolean);
    add('terms', 'Terms', miss.length ? 'incomplete' : 'ok', miss.length ? `Missing ${miss.join(' and ')}.` : `${domainsTable!.length - 1} domain(s), ${termsTable!.length - 1} term(s)`, 'terms.md');
  }

  // C4
  for (const [id, file, label] of [['c4-1', 'c4-context.md', 'C4 level 1 (context)'], ['c4-2', 'c4-containers.md', 'C4 level 2 (containers)']] as const) {
    const t = files[file];
    if (!t) add(id, label, 'missing', `No ${file} yet.`);
    else if (!/```mermaid[\s\S]*?```/.test(t)) add(id, label, 'incomplete', 'No ```mermaid diagram.', file);
    else if (/```mermaid\s*\n\s*C4(Context|Container)/.test(t)) add(id, label, 'incomplete', 'Use a Mermaid flowchart (the C4Context syntax does not render everywhere).', file);
    else add(id, label, 'ok', 'Diagram and note', file);
  }

  // EARS
  const ears = under('ears');
  if (!ears.length) add('ears', 'Requirements (EARS)', 'missing', 'No ears/<domain>.md yet.');
  else {
    const bad: string[] = [];
    let rows = 0;
    for (const f of ears) {
      const t = tableWith(files[f], ['id', 'requirement']);
      if (!t) { bad.push(`${f}: no ID | Requirement table`); continue; }
      for (const r of t.slice(1)) { rows++; if (!/^[A-Z][A-Z0-9]*-[\w-]+$/.test(r[0] || '') || !/\bshall\b/i.test(r.join(' '))) bad.push(`${f}: ${r[0] || '(no id)'}`); }
    }
    add('ears', 'Requirements (EARS)', bad.length ? 'incomplete' : 'ok', bad.length ? `Rows without an ID or "shall": ${bad.slice(0, 4).join('; ')}${bad.length > 4 ? '…' : ''}` : `${ears.length} domain(s), ${rows} requirement(s)`, `ears/${ears[0].split('/').pop()}`);
  }

  // app flows
  const flows = under('app-flows');
  if (!flows.length) add('flows', 'App flows (use cases)', 'missing', 'No app-flows/<domain>.md yet.');
  else {
    const need = ['primary actor', 'main success scenario', 'extensions', 'postconditions'];
    const bad: string[] = [];
    let count = 0;
    for (const f of flows) {
      const sections = files[f].split(/^##\s+/m).slice(1);
      if (!sections.length) { bad.push(`${f}: no flow (## heading)`); continue; }
      for (const s of sections) { count++; const low = s.toLowerCase(); const miss = need.filter((w) => !low.includes(w)); if (miss.length) bad.push(`${f} "${s.split('\n')[0].trim()}": ${miss.join(', ')}`); }
    }
    add('flows', 'App flows (use cases)', bad.length ? 'incomplete' : 'ok', bad.length ? `Missing parts: ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? '…' : ''}` : `${flows.length} domain(s), ${count} flow(s)`, `app-flows/${flows[0].split('/').pop()}`);
  }

  // coverage across the parts: every EARS domain has flows and a Domains row
  if (ears.length) {
    const flowDomains = new Set(flows.map(domainOf));
    const known = new Set((domainsTable || []).slice(1).map((r) => (r[0] || '').toLowerCase().replace(/\s+/g, '-')));
    const noFlows = ears.map(domainOf).filter((d) => !flowDomains.has(d));
    const noRow = ears.map(domainOf).filter((d) => !known.has(d) && ![...known].some((k) => k.startsWith(d) || d.startsWith(k)));
    const miss = [noFlows.length && `no app flows for ${noFlows.join(', ')}`, domainsTable && noRow.length && `not in the Domains table: ${noRow.join(', ')}`].filter(Boolean) as string[];
    add('domains', 'Every domain covered', miss.length ? 'incomplete' : 'ok', miss.length ? miss.join('; ') : 'Requirements, flows and terms agree');
  }
  return items;
}

/** Markers of the Code Atlas block in AI instruction files. */
export const AGENTS_START = '<!-- CODEATLAS:START -->';
export const AGENTS_END = '<!-- CODEATLAS:END -->';
/** AI instruction files the block is kept in: AGENTS.md is created; the others only updated when present. */
export const AI_CONTEXT_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md'];

/** The Code Atlas block for AI instruction files (`importAgents`: add "@AGENTS.md" for CLAUDE.md). */
export function agentsBlock(o: { importAgents?: boolean } = {}): string {
  return `${AGENTS_START}
## Code Atlas: behaviour docs and keeping docs in sync
${o.importAgents ? '@AGENTS.md\n\n' : ''}- **Business context first.** The behaviour docs in \`${BEHAVIOUR_DIR}/\` describe what the system does: \`business/<domain>.md\` (rules, invariants, calculations), \`terms.md\` (domains and terms), \`c4-context.md\` / \`c4-containers.md\` (C4 levels 1 and 2), \`ears/<domain>.md\` (requirements) and \`app-flows/<domain>.md\` (use cases). Read the ones for the domain you touch before changing behaviour. The docs wiki (\`openwiki/\`, brief in \`${BRIEF_FILE}\`) explains the code.
- **Change behaviour → change its docs in the same change:** the business rules, the EARS rows (new IDs, changed text, "Verified by"), the app-flow steps, new terms, and the C4 diagrams when a container or external system changes. Never reuse or delete a requirement ID; mark it Withdrawn.
- **Keep inline docs current:** every changed function, class and file keeps an accurate docstring or header.
- **Check before you finish:** \`codeatlas docs-check\` (inline docs of changed code) and \`codeatlas behaviour-check\` (behaviour docs complete); update the wiki pages that cite changed files.
- **Tools:** when the \`atlas_*\` and \`openwiki_*\` tools are available, use \`atlas_search\` / \`atlas_read\` / \`atlas_impact\` to find code and \`openwiki_search\` / \`openwiki_read\` to find docs; read \`atlas_guide "behaviour"\` for the doc formats.
${AGENTS_END}`;
}

/** Put the Code Atlas block into a file's text: replace it in place, or append it; everything else is kept. */
export function upsertBlock(text: string, block: string): string {
  const s = text.indexOf(AGENTS_START), e = text.indexOf(AGENTS_END);
  if (s >= 0 && e > s) return text.slice(0, s) + block + text.slice(e + AGENTS_END.length);
  const base = text.replace(/\s*$/, '');
  return (base ? base + '\n\n' : '') + block + '\n';
}

/** The state of the block in a file's text: none (no file), missing, outdated or current. */
export function blockState(text: string | null, block: string): 'no-file' | 'missing' | 'outdated' | 'current' {
  if (text === null) return 'no-file';
  const s = text.indexOf(AGENTS_START), e = text.indexOf(AGENTS_END);
  if (s < 0 || e < s) return 'missing';
  return text.slice(s, e + AGENTS_END.length) === block ? 'current' : 'outdated';
}

/** The behaviour docs that mention a file (by its path in Where in code / App logic): relative doc path → why. */
export function docsCiting(files: Record<string, string>, changed: string[]): { doc: string; files: string[] }[] {
  const out: { doc: string; files: string[] }[] = [];
  for (const [doc, text] of Object.entries(files)) {
    const hit = changed.filter((f) => text.includes(f));
    if (hit.length) out.push({ doc, files: hit });
  }
  return out;
}
