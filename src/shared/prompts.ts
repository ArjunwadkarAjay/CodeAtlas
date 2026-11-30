/*
 * Instructions sent to the AI agent (never shown as UI text): kept here so the
 * renderer only holds user-facing wording.
 */

/** Generate or update the repository wiki through OpenWiki's page-job lifecycle (root only for begin, repository-relative page files, the init plan's quickstart), building pages on the code's own docs and listing undocumented symbols. */
export function wikiGeneratePrompt(kind: 'init' | 'update'): string {
  return `${kind === 'init' ? 'Generate' : 'Update'} this repository's wiki (OpenWiki). First read atlas_guide "openwiki" and follow its Required sequence exactly: openwiki_begin with mode "${kind}" (root is filled in for you; the other lifecycle tools take only runId / jobId — never pass root to them); if it returns "noop", say no update is needed and stop; otherwise plan with openwiki_submit_plan, then loop openwiki_next_page → research the page with the atlas_* graph tools (atlas_search, atlas_read, atlas_impact, atlas_design) and the source → write exactly the assigned page file (page paths such as /openwiki/quickstart.md are relative to the repository root: write <repository>/openwiki/quickstart.md, never a path at the filesystem root) → openwiki_submit_page with its runId and jobId, and end with openwiki_finish. An init plan must include /openwiki/quickstart.md. If a tool returns invalid_input or invalid_state, read its message and correct the call (do not retry it unchanged). Report success only after openwiki_finish returns complete, and list the pages written. Build each page on the code's own documentation: atlas_read returns each symbol's docstring and each folder's README — use them as the stated purpose, check them against the code (trust the code and note the mismatch when they disagree), and cite the source files. Where code has no docs, describe what the code does and list those symbols at the end of your reply so they can be documented (atlas_findings category=docs).`;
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
