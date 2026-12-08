/*
 * Instructions sent to the AI agent (never shown as UI text): kept here so the
 * renderer only holds user-facing wording.
 */

/** Generate or update the repository wiki through OpenWiki's page-job lifecycle (root only for begin, repository-relative page files, the init plan's quickstart), building pages on the code's own docs and listing undocumented symbols. Follows openwiki/INSTRUCTIONS.md, including the behaviour docs it asks for. */
export function wikiGeneratePrompt(kind: 'init' | 'update'): string {
  return `${kind === 'init' ? 'Generate' : 'Update'} this repository's wiki (OpenWiki). First read atlas_guide "openwiki" and follow its Required sequence exactly: openwiki_begin with mode "${kind}" (root is filled in for you; the other lifecycle tools take only runId / jobId — never pass root to them); if it returns "noop", say no update is needed and stop; otherwise plan with openwiki_submit_plan, then loop openwiki_next_page → research the page with the atlas_* graph tools (atlas_search, atlas_read, atlas_impact, atlas_design) and the source → write exactly the assigned page file (page paths such as /openwiki/quickstart.md are relative to the repository root: write <repository>/openwiki/quickstart.md, never a path at the filesystem root) → openwiki_submit_page with its runId and jobId, and end with openwiki_finish. An init plan must include /openwiki/quickstart.md. If a tool returns invalid_input or invalid_state, read its message and correct the call (do not retry it unchanged). Report success only after openwiki_finish returns complete, and list the pages written. Build each page on the code's own documentation: atlas_read returns each symbol's docstring and each folder's README — use them as the stated purpose, check them against the code (trust the code and note the mismatch when they disagree), and cite the source files. Where code has no docs, describe what the code does and list those symbols at the end of your reply so they can be documented (atlas_findings category=docs).\n\nThe brief: read openwiki/INSTRUCTIONS.md first (it is the user's brief; never edit it) and follow it. When it asks for behaviour docs, plan them as pages under /openwiki/behaviour/ (business/<domain>.md, terms.md, c4-context.md, c4-containers.md, ears/<domain>.md, app-flows/<domain>.md, README.md) and read atlas_guide "behaviour" for their exact formats.`;
}

/** Answer a question from the wiki, verified against the code. */
export function wikiAskPrompt(q: string): string {
  return `Answer from the repository wiki: call openwiki_search for the question, then openwiki_read for the relevant sections (refs like openwiki/x.md#section); verify the key points against the source with atlas_read; cite the wiki pages you used. If the wiki has nothing, say so and answer from the code. Do not call atlas_propose and do not change files.\n\nQuestion: ${q}`;
}

/** A finding as the fix prompt lists it. */
export interface FixItem { rule: string; severity: string; message: string; note?: string; file: string; line: number; node?: string; fix?: string }

/** Findings grouped by rule, in first-seen order (each rule's note shown once). */
export function groupByRule<T extends { rule: string }>(items: T[]): { rule: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const f of items) { const g = groups.get(f.rule); if (g) g.push(f); else groups.set(f.rule, [f]); }
  return [...groups].map(([rule, list]) => ({ rule, items: list }));
}

/** Fix rule findings (design smells, project rules…) without changing anything else; the findings are grouped by rule so one kind of fix is made consistently. A false positive is reported as a FALSE POSITIVE line. */
export function fixFindingsPrompt(items: FixItem[], total: number): string {
  const groups = groupByRule(items);
  const list = groups.map((g) => {
    const f0 = g.items[0];
    const head = `### ${g.rule} [${f0.severity}] — ${g.items.length} finding${g.items.length === 1 ? '' : 's'}${f0.note ? `\nwhy: ${f0.note}` : ''}`;
    const rows = g.items.map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` (in ${f.node})` : ''}${f.fix ? `\n  suggested fix: ${f.fix.split('\n')[0].slice(0, 200)}` : ''}`);
    return `${head}\n${rows.join('\n')}`;
  }).join('\n\n');
  return `Fix these code findings${total > items.length ? ` (first ${items.length} of ${total}; then call atlas_findings for the rest)` : ''}, grouped by rule (${groups.length} rule${groups.length === 1 ? '' : 's'}): fix every finding of a rule the same way. For each: read the code (atlas_read / read) and its callers (atlas_impact) first; make the smallest change that resolves it and keeps behaviour, applying the suggested fix when there is one; for design findings (cycles, layers, large or long code) apply the named refactoring and say which principle it follows. Update the documentation of changed symbols. Run the affected tests with atlas_run_tests. Then call atlas_findings for the files you changed and confirm each finding is gone. If a finding is a false positive (the code is right and the rule is wrong here), leave the code and write one line for it exactly as \`FALSE POSITIVE: <file>:<line> — <why>\`, so the developer can mark it and the rule can be improved. If it should not be fixed for another reason, leave it and say why.\n\n${list}`;
}


/** After the agent's edits: fix what they added against the project's standards (rules and design.yml), grouped by rule. */
export function standardsFixPrompt(items: FixItem[], total: number): string {
  return `Your last changes added findings against this project's standards: its ast-grep rules (atlas_rules) and codeatlas/design.yml (layers, allowed dependencies and limits; atlas_design). Fix them in the code you changed, keeping behaviour and the change you were asked for; do not touch unrelated code. If a finding is intended (the rule does not fit this case), leave it and say why.\n\n${fixFindingsPrompt(items, total)}`;
}

/** Revise a proposal so that it meets the standards: the same goal, changes whose code passes the rules and design.yml. */
export function reviseProposalPrompt(proposal: unknown, items: FixItem[]): string {
  return `This proposal breaks the project's standards (its ast-grep rules and codeatlas/design.yml). Write a revised proposal with atlas_propose that keeps its goal and its change ids where they still apply, and changes the code (and structure: layers, dependencies, sizes) so none of these findings remain. Check the rules with atlas_rules and the design with atlas_design. Give every code change its exact code (a unified diff against the current file).\n\nFindings, grouped by rule:\n${fixFindingsPrompt(items, items.length).split('\n\n').slice(1).join('\n\n')}\n\nProposal:\n${JSON.stringify(proposal, null, 2)}`;
}

/** Improve a rule from the places it flagged wrongly: a project rule with the same id that no longer matches them (they become examples.good) and still matches its bad example. */
export function improveRulePrompt(rule: { id: string; yaml: string; file: string; origin: string }, fps: { file: string; line: number; code: string; reason: string }[]): string {
  const list = fps.slice(0, 12).map((x, i) => `${i + 1}. ${x.file}:${x.line}${x.reason ? ` — the developer says: ${x.reason}` : ''}\n\`\`\`\n${x.code}\n\`\`\``).join('\n\n');
  const target = rule.origin === 'project' ? rule.file : `codeatlas/rules/${rule.id}.yml`;
  return `The ast-grep rule \`${rule.id}\` flags code that is fine: ${fps.length} false positive${fps.length === 1 ? '' : 's'} in this repository (below). Improve the rule so it no longer matches them, while it still matches what it is meant to catch.\n\nSteps: read each place (atlas_read) to see why it is fine; narrow the rule (add \`not\`, \`inside\`, \`has\`, a \`constraints\` regex, or a more specific pattern) rather than turning it off; add the false positives' code as \`examples.good\` (keep \`examples.bad\`); write it to ${target}${rule.origin === 'project' ? '' : ' (a project rule with the same id replaces the bundled one)'}; then check it with atlas_rules / atlas_findings that the false positives are gone and the bad example is still flagged. Say in one line what you changed and why.\n\nCurrent rule (${rule.file}):\n\`\`\`yaml\n${rule.yaml.slice(0, 4000)}\n\`\`\`\n\nFalse positives:\n${list}`;
}

/** Write tests for files (or the whole project with none): business rules first, from the index, inline docs, requirements and the docs wiki, following the tests skill; `setup` when the repository has no tests yet. With `focus` (a plain-words description) or `scenarios` (picked in Suggested) it writes those. */
export function writeTestsPrompt(files: string[], opts: { setup?: boolean; changed?: boolean; focus?: string; scenarios?: { title: string; target: string; given?: string; when?: string; then?: string; why?: string }[] } = {}): string {
  if (opts.scenarios && opts.scenarios.length) {
    const list = opts.scenarios.slice(0, 40).map((c, i) => `${i + 1}. ${c.title} — in ${c.target}${c.given || c.when || c.then ? `\n   given ${c.given || '…'}; when ${c.when || '…'}; then ${c.then || '…'}` : ''}${c.why ? `\n   why: ${c.why}` : ''}`).join('\n');
    return `Write a test for each of these scenarios (the developer picked them):\n${list}\n\nRead atlas_guide "tests" first and follow it: atlas_tests for the framework and layout to follow, the symbol's docs (atlas_read), the requirements and the docs wiki for the exact rule. One test per scenario, named after it, with a doc comment saying what it checks. Run them with atlas_run_tests and fix the tests until they pass; do not change production code — if a scenario shows a bug, keep its test failing and report it. Finish with the scenarios and the tests that check them.`;
  }
  if (opts.focus) return `Write tests for this, as the developer describes it: "${opts.focus}"\n\nRead atlas_guide "tests" first and follow it. Find the code that does it (atlas_search, atlas_read, atlas_impact), the rules the docs, requirements and docs wiki state about it, and what is tested already (atlas_tests). Write the tests for its business rules and edge cases, each described; run them with atlas_run_tests; do not change production code. Finish with each test and what it checks.`;
  const what = files.length
    ? `${opts.changed ? 'the code just changed' : 'these files'}:\n${files.slice(0, 40).map((f) => `- ${f}`).join('\n')}${files.length > 40 ? `\n… and ${files.length - 40} more (atlas_tests lists them)` : ''}`
    : 'the untested code of the whole project — module by module, the business logic and the most complex files first (atlas_tests lists them)';
  return `Write tests for ${what}

Read atlas_guide "tests" first and follow it. In short:
1. atlas_tests${files.length === 1 ? ` scoped to ${files[0]}` : ''} — what is tested already, the framework, file layout and naming to follow.${opts.setup ? ' This repository has no tests yet: set up the stack\'s standard runner with the minimal config and a test script first, and say what you added.' : ''}
2. Find what the code is for: each symbol's docs (atlas_read: summary, inputs, output, errors, examples), the requirements and decisions (EARS "shall" rows, ADRs, README rules), the docs wiki (openwiki_search / atlas_wiki) for the business rules, and the callers (atlas_impact).
3. Write tests for the business rules first, then the edges and error paths; one behaviour per test, a clear name and a doc comment saying what it checks; real assertions.
4. Run them with atlas_run_tests and fix the tests until they pass. Do not change production code; if a test shows a bug, keep it failing and report it.
Finish with each test file and the behaviours it checks.`;
}

/** Run the tests with the assistant deciding which: what the uncommitted changes affect, the tests of a selection, or all of them; report failures with their likely cause. No edits. */
export function runTestsPrompt(scope: 'changes' | 'selection' | 'all', target?: string): string {
  const which = scope === 'changes'
    ? 'the tests that the uncommitted changes affect: find the changed files and symbols (atlas_doc_check lists the changes; or git status / diff), follow them with atlas_impact to the tests that reach them, and run those'
    : scope === 'selection' && target ? `the tests of ${target}: atlas_tests scoped to it lists them; add the tests atlas_impact finds for its symbols`
      : 'all the tests, module by module (atlas_tests lists them); stop early and report if a whole module fails to start';
  return `Run ${which}.\n\nSay first which test files you will run and why (one line each). Run them with atlas_run_tests. Do not edit any file. Then report: how many passed and failed; for each failure the test, the assertion that failed, the likely cause (read the test and the code it tests with atlas_read) and the fix you suggest. If something cannot run (missing runner, config, dependencies), say what is missing and how to fix it.`;
}

/** Ask the assistant for test scenarios the repository is missing (or on a topic), each submitted with atlas_submit_tests; nothing is edited. */
export function testScenariosPrompt(focus: string): string {
  return `Suggest test scenarios this repository is missing${focus ? ` for this: "${focus}"` : ''}, and submit them with atlas_submit_tests. Do not edit files.

1. atlas_tests: what is tested already, and the untested files (most complex first).
2. Find the business rules: each symbol's docs (atlas_read — inputs, outputs, errors, examples), the requirements and decisions (atlas_doc_statements: EARS "shall" rows, ADRs, README rules), and the docs wiki (openwiki_search / atlas_wiki).
3. For the code ${focus ? 'that does this (atlas_search, atlas_impact)' : 'that matters most (business logic first, then complex or bug-prone code: atlas_history)'}, write scenarios a good test suite would check and does not yet: one behaviour each, with given / when / then, the target (a repo-relative file path or a node id), why it matters, and cites (doc file and line) when a doc states the rule. Priority high for business rules and documented errors.

Submit 5–15 scenarios in one or two calls; fix any that are rejected and submit them again.`;
}

/** The line that asks the assistant to answer in the UI's language (empty for English). Code, docstrings and repository docs keep the repository's own language. */
export function replyLanguage(language: string | undefined): string {
  if (!language || /^english$/i.test(language)) return '';
  return `\n\n(Reply to the user in ${language}. Keep code, identifiers, commit messages, docstrings and files in the repository in the language the repository already uses.)`;
}

/** Write the behaviour docs (openwiki/behaviour/): all of them, or only the parts listed as missing / incomplete. */
export function behaviourDocsPrompt(gaps: { label: string; detail: string }[], wikiExists: boolean): string {
  const what = gaps.length ? `Only these parts are missing or incomplete — fix them and keep what is already right:\n${gaps.map((g) => `- ${g.label}: ${g.detail}`).join('\n')}` : 'Write all of them.';
  const how = wikiExists
    ? 'Write them through the wiki: read atlas_guide "openwiki" and run its update lifecycle (openwiki_begin mode "update", plan the behaviour pages, write each assigned page, submit, finish). If the lifecycle reports nothing to do, write the files directly.'
    : 'Write the files directly under openwiki/behaviour/ (no wiki is needed for them).';
  return `Write the behaviour docs of this repository in openwiki/behaviour/. First read atlas_guide "behaviour" (the exact formats) and openwiki/INSTRUCTIONS.md if it exists. Find the domains (business capabilities) from the folders, services, routes and READMEs (atlas_search, atlas_design, atlas_read), then write: business/<domain>.md (rules, invariants, calculations — each citing its file or symbol), terms.md (the Domains table, then the Terms (cross-repo) table), c4-context.md and c4-containers.md (Mermaid flowchart diagrams + a short note), ears/<domain>.md (EARS requirements; Verified by = the test that checks it, from atlas_tests, or —) and app-flows/<domain>.md (Cockburn use cases with actor, screen, trigger, main success scenario, extensions, postconditions and app logic), and README.md as the index. Describe what the code really does; cite files. Do not change code.\n\n${what}\n\n${how}\n\nWhen done, list the files written.`;
}

/** After code changes: update the wiki pages and behaviour docs that cite the changed files. */
export function wikiSyncPrompt(files: string[], pages: { page: string; title: string }[], behaviour: { doc: string; files: string[] }[]): string {
  const list = [...behaviour.map((b) => `- ${b.doc} (mentions ${b.files.join(', ')})`), ...pages.map((p) => `- ${p.page} — ${p.title}`)].join('\n');
  return `The code changed in: ${files.join(', ')}. Bring the docs that describe it up to date, so they say what the code now does:\n${list}\n\nRead each doc and the changed code (atlas_read, and the diff of your earlier edits). Behaviour docs (openwiki/behaviour/): update the business rules, the EARS rows (add rows with new IDs for new behaviour, edit changed ones, never reuse or delete an ID — mark it Withdrawn), the app-flow steps and extensions, new terms, and the C4 diagrams if a container or external system changed; follow atlas_guide "behaviour". Wiki pages: edit only the sections about the changed code, keep their front matter. Do not change code. Then list what you updated.`;
}

/** The line added to Agent and Propose prompts when the repository has behaviour docs. */
export const BEHAVIOUR_CONTEXT = '\n\n(Behaviour docs: openwiki/behaviour/ holds the business rules, terms, requirements (EARS) and app flows. Before changing behaviour, read the ones for the domain you touch (openwiki_read or read). If your change alters behaviour, update those docs in the same turn as atlas_guide "behaviour" describes.)';

/** A change described in the Flow view: ask clarifying questions first when the request is ambiguous, then plan or make it. */
export function clarifyFirstPrompt(request: string, mode: 'plan' | 'auto'): string {
  return `${request}\n\n(Before you start: if anything that changes the result is unclear — scope, behaviour in edge cases, where it belongs — ask at most 3 short questions, each with the default you would pick, as lines starting with "Q:" and stop. If it is clear, say "No questions." and ${mode === 'plan' ? 'write the proposal' : 'make the change'}. Read the behaviour docs of the domain first when the repository has them.)`;
}

/** The workspace graph facts a cross-repo links request needs (an index's link sites, ambiguous and unresolved imports, and existing cross-repo edges). */
export interface LinksSource {
  sites?: { role: string; method?: string; path?: string; topic?: string; file: string; line: number; handler?: string }[];
  nodes: { id: string; ambiguousLinks?: { relation: string; detail: string; candidates: string[] }[]; unresolvedImports?: string[] }[];
  edges: { from: string; to: string; relation: string; crossProject?: boolean }[];
}

/** Ask the agent (Plan mode) for cross-repository links the rule-based linker missed in a workspace graph; it submits them with atlas_propose_links for the developer to review. */
export function suggestLinksPrompt(base: LinksSource): string {
  const sites = (base.sites || []).slice(0, 300).map((s) => `${s.role} ${s.method || ''} ${s.path || s.topic || ''} @ ${s.file}:${s.line}${s.handler ? ' → ' + s.handler : ''}`.replace(/\s+/g, ' '));
  const ambiguous = base.nodes.filter((n) => n.ambiguousLinks && n.ambiguousLinks.length).slice(0, 60)
    .map((n) => `${n.id}: ${n.ambiguousLinks!.map((a) => `${a.relation} ${a.detail} → ${a.candidates.slice(0, 4).join(' | ')}`).join('; ')}`);
  const unresolved = base.nodes.filter((n) => n.unresolvedImports && n.unresolvedImports.length).slice(0, 60).map((n) => `${n.id}: ${n.unresolvedImports!.slice(0, 6).join(', ')}`);
  const existing = base.edges.filter((e) => e.crossProject).slice(0, 80).map((e) => `${e.from} -${e.relation}-> ${e.to}`);
  return `Find cross-repository links in this workspace that the rule-based linker missed: HTTP clients → route handlers (method + normalized path, base URLs from config/env), message producers → consumers (topic names, constants), package/library dependencies. Verify each with atlas_read / read / atlas_grep and submit them with atlas_propose_links (node ids from this workspace graph, evidence "repo/file:line" on both sides). Do not repeat existing links.\n\nLink sites:\n${sites.join('\n')}\n\nAmbiguous matches (not drawn):\n${ambiguous.join('\n') || '(none)'}\n\nUnresolved imports:\n${unresolved.join('\n') || '(none)'}\n\nExisting cross-repo links:\n${existing.join('\n') || '(none)'}`;
}

/** How docs are written (the codeatlas-docs skill): told to the agent with every docs request. */
export const DOC_RULES = 'Follow the codeatlas-docs skill: house standard (summary, purpose, how in 1-3 lines, inputs, output, errors, side effects, example) in the language\'s native doc format, from references/languages. Never change behaviour; docs-only edits.';

/** A finding as the fix prompts take it (fields of src/shared/types.ts Finding). */
export interface FixFinding extends FixItem { category?: string; text?: string }

/** The prompt for a mix of code findings (fixed, grouped by rule) and missing-docs findings (documented). */
export function mixedFixPrompt(items: FixFinding[]): string {
  const code = items.filter((f) => f.category !== 'docs');
  const docs = items.filter((f) => f.category === 'docs');
  const parts: string[] = [];
  if (code.length) parts.push(fixFindingsPrompt(code.slice(0, 40).map((f) => ({ rule: f.rule, severity: f.severity, message: f.message, note: f.note, file: f.file, line: f.line, node: f.node, fix: f.fix })), code.length));
  if (docs.length) {
    const list = docs.slice(0, 60).map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` [${f.node}]` : ''}`).join('\n');
    parts.push(`${code.length ? 'Also write' : 'Write'} the missing documentation for these${docs.length > 60 ? ` (first 60 of ${docs.length})` : ''}. Read each with atlas_read first. ${DOC_RULES} Then run atlas_doc_check.\n\n${list}`);
  }
  return parts.join('\n\n');
}

/** Is a finding (from before a fix) still among the findings? Lines move, so it matches by rule, file and node or text. Used by the fix-one-by-one queue to mark fixed / not fixed. */
export function findingStillThere(f: FixFinding, findings: FixFinding[]): boolean {
  return findings.some((g) => g.rule === f.rule && g.file === f.file
    && ((f.node && g.node === f.node && (!f.text || g.text === f.text)) || (!!f.text && g.text === f.text) || (!f.node && !f.text && g.line === f.line)));
}

/** Implement the accepted changes of a reviewed proposal (Agent mode), naming the changes already applied so they are not redone. */
export function implementPrompt(p: { id: string; title: string; plan?: unknown }, accepted: unknown[], applied?: string[]): string {
  return `Implement these accepted changes of the reviewed proposal exactly (code snippets are guidance; keep the codebase compiling and tests passing):${applied && applied.length ? `\n\nThese changes of the same proposal are already applied in the files (do not redo them): ${applied.join(', ')}.` : ''}\n\n${JSON.stringify({ id: p.id, title: p.title, plan: p.plan, changes: accepted }, null, 2)}`;
}

/** A level of Document Everything: folders first, then files, then symbols. */
export type DocPhase = 'folders' | 'files' | 'symbols';
/** A missing-docs finding as the docs loop uses it. */
export interface DocGap { category?: string; node?: string; file: string; line: number; message: string }

/** Missing-docs findings by level, in the order Document Everything works through them (findings whose node is unknown are left out). */
export function docGapPhases<T extends DocGap>(findings: T[], kindOf: (id: string) => string | undefined): { phase: DocPhase; findings: T[] }[] {
  const list = findings.filter((f) => f.category === 'docs' && f.node && kindOf(f.node));
  /** The kind of a gap's node. */
  const kind = (f: T) => kindOf(f.node!)!;
  const folders = list.filter((f) => ['dir', 'package', 'repository'].includes(kind(f)));
  const files = list.filter((f) => kind(f) === 'file');
  const symbols = list.filter((f) => !['dir', 'package', 'repository', 'file'].includes(kind(f)));
  return [{ phase: 'folders' as const, findings: folders }, { phase: 'files' as const, findings: files }, { phase: 'symbols' as const, findings: symbols }].filter((g) => g.findings.length);
}

/** How many gaps of a level one Document Everything turn takes. */
export const docBatchSize = (phase: DocPhase): number => (phase === 'symbols' ? 15 : 8);

/** One Document Everything turn: write the docs of a batch of one level (README per folder, file headers, or docstrings). */
export function docBatchPrompt(phase: DocPhase, batch: DocGap[]): string {
  const list = batch.map((f) => `- ${f.file}:${f.line} ${f.message}${f.node ? ` [${f.node}]` : ''}`).join('\n');
  return `Write the missing documentation for these ${phase} (${phase === 'folders' ? "a README.md per folder, from the folder's real contents" : phase === 'files' ? 'a file header comment: purpose, main exports, dependencies' : 'docstrings in the language convention'}). Read each with atlas_read first. ${DOC_RULES} Then run atlas_findings category=docs and atlas_doc_check.\n\n${list}`;
}
