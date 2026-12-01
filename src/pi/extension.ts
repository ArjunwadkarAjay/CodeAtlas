/*
 * pi coding-agent extension: Code Atlas tools for the agent.
 *
 * Loaded by `pi --mode rpc -e dist/node/pi/extension.js` (see main/pi.ts).
 * The tools run in pi's process with Code Atlas' own modules, so the agent
 * gets the same graph, ast-grep engine and findings the app shows.
 *
 * Environment (set by the app, never by prompts):
 *   CODEATLAS_ROOT        repository (or folder of projects) the agent works in
 *   CODEATLAS_WORKSPACE   OpenWiki workspace scope, if a workspace graph is open
 *   CODEATLAS_MODE        plan | auto   (plan: read-only tools + atlas_propose)
 *   CODEATLAS_OUT         folder for proposals, link suggestions and edit snapshots
 *
 * In auto mode every file is snapshotted before its first edit (edit / write /
 * atlas_rewrite) so the app can show a diff and revert.
 */
import * as fs from 'fs';
import * as path from 'path';
import { loadScope, search, describe, resolveId, impact, impactMarkdown } from '../cli/query.js';
import * as ast from '../cli/ast.js';
import { validate } from '../shared/proposal.js';
import * as ow from '../main/openwiki.js';
import { checkChanges, formatDocsCheck } from '../main/docscheck.js';
import { validateQuery } from '../main/query.js';
import * as ruleset from '../main/ruleset.js';
import { analyzeDesign, designMarkdown } from '../shared/design.js';
import { healthMarkdown } from '../shared/health.js';
import { parseDesignConfig } from '../main/design.js';
import { planTests, runJobs } from '../main/tests/runner.js';
import { testReport, testsMarkdown } from '../main/testsuite.js';
import { checkScenario, saveScenarios, type SubmittedScenario } from '../main/discover/tests.js';
import type { TestCandidateIpc } from '../shared/ipc.js';
import { snapshotFile } from '../main/snapshots.js';
import { McpClient, type McpLaunch, type McpTool } from '../main/mcp-client.js';
import { OPENWIKI_RETRIEVAL } from '../main/openwiki-tools.js';
import { execFileSync } from 'child_process';
import { discoverAll } from '../main/discover/index.js';
import { discoveryMarkdown } from '../shared/discover.js';
import { fixDiffs } from '../main/discover/commits.js';
import { checkSubmitted, saveAccepted, type SubmittedRule } from '../main/discover/ai.js';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
// pi maps `typebox` to its own copy for extensions. Served over MCP (agent-mcp.ts) there is no
// typebox: a tiny shim builds the same JSON Schema.
const OPTIONAL = Symbol('optional');
const shim = {
  String: (o: object = {}) => ({ type: 'string', ...o }),
  Number: (o: object = {}) => ({ type: 'number', ...o }),
  Boolean: (o: object = {}) => ({ type: 'boolean', ...o }),
  Array: (items: object, o: object = {}) => ({ type: 'array', items, ...o }),
  Optional: (s: object) => ({ ...s, [OPTIONAL]: true }),
  Object: (props: Record<string, any>, o: object = {}) => ({ type: 'object', properties: props, required: Object.keys(props).filter((k) => !props[k][OPTIONAL]), ...o }),
};
const Type: any = (() => { try { return (require('typebox') as { Type: any }).Type; } catch { return shim; } })();

/** Result of a tool call. */
interface ToolResult { content: { type: 'text'; text: string }[]; details: Record<string, unknown>; isError?: boolean }
/** The part of the agent's extension API the tools use. */
interface ExtensionAPI {
  registerTool(def: { name: string; label: string; description: string; promptSnippet?: string; promptGuidelines?: string[]; parameters: unknown;
    execute(id: string, params: any, signal?: AbortSignal): Promise<ToolResult> }): void;
  on(event: string, fn: (event: any, ctx: any) => unknown): void;
}

const ROOT = path.resolve(process.env.CODEATLAS_ROOT || process.cwd());
const WORKSPACE = process.env.CODEATLAS_WORKSPACE || undefined;
const MODE = process.env.CODEATLAS_MODE === 'auto' ? 'auto' : process.env.CODEATLAS_MODE === 'query' ? 'query' : 'plan';
const OUT = process.env.CODEATLAS_OUT || path.join(ROOT, '.codeatlas-ai');

/** Build a successful tool result. */
const ok = (text: string, details: Record<string, unknown> = {}): ToolResult => ({ content: [{ type: 'text', text }], details });
/** Build a failed tool result. */
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], details: {}, isError: true });
const MAX = 24000;
/** Cap long tool output. */
const cap = (t: string) => (t.length > MAX ? t.slice(0, MAX) + `\n… (${t.length - MAX} more characters)` : t);

/** Copy a file's original content once, before the agent first changes it. */
export function snapshot(file: string): void { snapshotFile(ROOT, OUT, file); }

/** Run a tool body and turn a thrown error into a failed result. */
const guard = async (fn: () => Promise<ToolResult> | ToolResult): Promise<ToolResult> => {
  try { return await fn(); } catch (e) { return fail((e as Error).message); }
};

/** Register the Code Atlas tools with the agent; atlas_propose asks for the code of every change (search, read, impact, findings, rules, design, grep, docs check, proposals; plus the query and design submit tools in query mode, rewrite and tests in auto mode). `atlas_design` also returns the code-health report. Includes atlas_discover, atlas_history and (query mode) atlas_submit_rules. atlas_discover previews the standards packs too. Includes atlas_tests and the "tests" guide. Query mode adds atlas_submit_tests. atlas_guide also serves "behaviour" (the behaviour-docs format). atlas_propose takes the simple op form (add_function, update_method, add_calls) and asks for compact proposals. */
export default function codeAtlas(pi: ExtensionAPI): void {
  const S = Type.String, O = Type.Optional, N = Type.Number;

  pi.registerTool({
    name: 'atlas_search',
    label: 'Atlas search',
    description: 'Search the Code Atlas code graph (symbols, files, folders) by name, id, docstring, signature or HTTP route. Returns node ids for atlas_read / atlas_impact.',
    promptSnippet: 'Find symbols and files in the code graph',
    promptGuidelines: ['Use atlas_search before reading files to locate the right symbols; then atlas_read for relations and source location.'],
    parameters: Type.Object({ query: S(), kind: O(S({ description: 'function, method, class, interface, file, …' })), limit: O(N()) }),
    execute: (_id, p) => guard(async () => {
      const { model, scope } = await loadScope(ROOT, WORKSPACE, { build: true });
      const hits = search(model, String(p.query), { limit: Number(p.limit) || 15, kind: p.kind });
      return ok(cap(JSON.stringify({ scope, results: hits }, null, 2)), { ids: hits.map((h) => h.id) });
    }),
  });

  pi.registerTool({
    name: 'atlas_read',
    label: 'Atlas read',
    description: 'Describe one graph node: file and line range, signature, docstring, members, and every relation in and out (calls, imports, extends, http_calls, tested_by, …).',
    parameters: Type.Object({ id: S({ description: 'node id (e.g. web/lib/pricing.ts::quote) or unique name' }) }),
    execute: (_id, p) => guard(async () => {
      const { model } = await loadScope(ROOT, WORKSPACE, { build: true });
      const r = resolveId(model, String(p.id));
      if (!r.id) return fail(`No unique match. Candidates:\n${(r.candidates || []).join('\n')}`);
      return ok(cap(describe(model, r.id)), { ids: [r.id] });
    }),
  });

  pi.registerTool({
    name: 'atlas_impact',
    label: 'Atlas impact',
    description: 'Blast radius of changing a symbol: transitive dependents by depth, affected files, risk and the tests to run.',
    parameters: Type.Object({ id: S(), depth: O(N()) }),
    execute: (_id, p) => guard(async () => {
      const { model } = await loadScope(ROOT, WORKSPACE, { build: true });
      const r = resolveId(model, String(p.id));
      if (!r.id) return fail(`No unique match. Candidates:\n${(r.candidates || []).join('\n')}`);
      const s = impact(model, r.id, Number(p.depth) || 3);
      return ok(cap(impactMarkdown(s)), { ids: [r.id] });
    }),
  });

  pi.registerTool({
    name: 'atlas_findings',
    label: 'Atlas findings',
    description: 'Rule findings from ast-grep scans: missing documentation (category "docs") and project rules, with file:line, enclosing node id and suggested fix.',
    parameters: Type.Object({ category: O(S()), rule: O(S()), path: O(S()), node: O(S()), limit: O(N()) }),
    execute: (_id, p) => guard(async () => {
      const r = await ast.findings(ROOT, { category: p.category, rule: p.rule, path: p.path, node: p.node, limit: Number(p.limit) || 100 });
      return ok(cap(ast.findingsMarkdown(r)), { ids: [...new Set(r.findings.map((f) => f.node).filter(Boolean))] });
    }),
  });

  pi.registerTool({
    name: 'atlas_rules',
    label: 'Atlas rules',
    description: 'The rules that produce findings in this project: default (bundled), project (codeatlas/rules/, same id replaces a default), built-in checks, and what codeatlas/rules.yml turns off or re-grades. With id: that rule\'s YAML and settings.',
    parameters: Type.Object({ id: O(S()) }),
    execute: (_id, p) => guard(async () => ok(cap(ruleset.rulesMarkdown(ruleset.listRules(ROOT), p.id)), {})),
  });

  pi.registerTool({
    name: 'atlas_grep',
    label: 'ast-grep search',
    description: 'Structural code search with an ast-grep pattern (code with $VAR / $$$ARGS metavariables), e.g. "fetch($URL, $$$)". With rewrite, returns a diff preview (does not write).',
    promptGuidelines: ['Prefer atlas_grep over text grep for code structure (calls, definitions, argument shapes).'],
    parameters: Type.Object({ pattern: S(), lang: O(S()), rewrite: O(S()), paths: O(Type.Array(S())), limit: O(N()) }),
    execute: (_id, p) => guard(async () => {
      const res = await ast.grep(ROOT, { pattern: p.pattern, lang: p.lang, rewrite: p.rewrite, paths: p.paths, limit: Number(p.limit) || 100 }, false);
      return ok(cap(ast.matchesMarkdown(res, ROOT, !!p.rewrite)), { files: [...new Set(res.matches.map((m) => m.file))] });
    }),
  });

  pi.registerTool({
    name: 'atlas_rule_search',
    label: 'ast-grep rule',
    description: 'Search with a full ast-grep YAML rule (id, language, rule with kind/pattern/has/inside/not/all/any, constraints, fix). Use atlas_test_rule to iterate on a snippet first.',
    parameters: Type.Object({ rule: S({ description: 'YAML' }), paths: O(Type.Array(S())), limit: O(N()) }),
    execute: (_id, p) => guard(async () => {
      const res = await ast.grep(ROOT, { rule: p.rule, paths: p.paths, limit: Number(p.limit) || 100 }, false);
      return ok(cap(ast.matchesMarkdown(res, ROOT, false)), { files: [...new Set(res.matches.map((m) => m.file))] });
    }),
  });

  pi.registerTool({
    name: 'atlas_test_rule',
    label: 'ast-grep test',
    description: 'Run an ast-grep pattern or YAML rule against a code snippet; or with tree=true print the snippet\'s syntax tree (node kinds, fields).',
    parameters: Type.Object({ lang: S(), snippet: S(), pattern: O(S()), rule: O(S()), rewrite: O(S()), tree: O(Type.Boolean()) }),
    execute: (_id, p) => guard(() => (p.tree ? ok(cap(ast.syntaxTree(p.lang, p.snippet))) : ok(cap(JSON.stringify(ast.testRule(p.lang, p.snippet, { pattern: p.pattern, rule: p.rule, rewrite: p.rewrite }), null, 2))))),
  });

  // OpenWiki's own tools (search, read, page-job lifecycle) from its MCP server, when the app passed it.
  registerOpenWiki(pi);

  pi.registerTool({
    name: 'atlas_guide',
    label: 'Code Atlas guide',
    description: 'Read the Code Atlas working guides: "codeatlas" (how to use these tools, proposals, queries, design reviews), "openwiki" (searching, reading and generating / updating the repository wiki with the openwiki_* tools), "docs" (the house documentation standard and workflow), "tests" (writing tests for business rules and coverage from the index, docs, wiki and requirements), "docs-standard", "folder-readme", or a language reference such as "lang:python" / "lang:typescript" for documentation conventions. "behaviour" (the behaviour docs in openwiki/behaviour: business logic, terms, C4 diagrams, EARS requirements, app flows — formats and when to update them).',
    promptGuidelines: ['Read atlas_guide "codeatlas" once at the start; read "docs" and the matching "lang:<language>" reference before writing documentation; read "tests" before writing tests; read "behaviour" before writing or updating the behaviour docs (openwiki/behaviour: business logic, terms, C4, EARS, app flows).'],
    parameters: Type.Object({ name: S({ description: 'codeatlas | openwiki | docs | tests | behaviour | docs-standard | folder-readme | lang:<language>' }) }),
    execute: (_id, p) => guard(() => {
      const skills = path.resolve(__dirname, '..', '..', '..', 'skills');
      const n = String(p.name || 'codeatlas').trim();
      const file = n === 'codeatlas' ? path.join(skills, 'codeatlas', 'SKILL.md')
        : n === 'openwiki' || n === 'wiki' ? path.join(skills, 'openwiki', 'SKILL.md')
        : n === 'docs' ? path.join(skills, 'codeatlas-docs', 'SKILL.md')
        : n === 'tests' ? path.join(skills, 'codeatlas-tests', 'SKILL.md')
        : n === 'behaviour' || n === 'behavior' ? path.join(skills, 'codeatlas-behaviour', 'SKILL.md')
          : n === 'docs-standard' ? path.join(skills, 'codeatlas-docs', 'references', 'doc-standard.md')
            : n === 'folder-readme' ? path.join(skills, 'codeatlas-docs', 'references', 'folder-readme.md')
              : n.startsWith('lang:') ? path.join(skills, 'codeatlas-docs', 'references', 'languages', `${n.slice(5).toLowerCase().replace(/[^a-z+#]/g, '').replace('tsx', 'typescript').replace('javascript', 'typescript').replace('c#', 'csharp').replace('c++', 'cpp')}.md`) : '';
      if (!file || !fs.existsSync(file)) {
        const langs = fs.existsSync(path.join(skills, 'codeatlas-docs', 'references', 'languages')) ? fs.readdirSync(path.join(skills, 'codeatlas-docs', 'references', 'languages')).map((f) => 'lang:' + f.replace(/\.md$/, '')) : [];
        return fail(`Unknown guide "${n}". Available: codeatlas, openwiki, docs, tests, docs-standard, folder-readme, ${langs.join(', ')}`);
      }
      return ok(cap(fs.readFileSync(file, 'utf8')));
    }),
  });

  pi.registerTool({
    name: 'atlas_design',
    label: 'Design review',
    description: 'Architecture and code health of the repository or a folder. Code health (whole repository): score from complexity, CRAP (with coverage), duplication, maintainability and git hotspots, with the riskiest functions, copies, hotspots, hidden change coupling and class metrics. Architecture: score, dependency cycles, layer violations (codeatlas/design.yml), coupling per folder (Ca, Ce, instability, abstractness, distance), hotspots (long functions, many parameters, large classes/files, high fan-out) and recognised design patterns with their participants.',
    promptGuidelines: ['For design or architecture questions, refactoring plans and reviews, start with atlas_design (optionally scoped to a folder) and cite its numbers; check design findings with atlas_findings category=design.'],
    parameters: Type.Object({ scope: O(S({ description: 'folder or file id to focus on (default: whole repository)' })) }),
    execute: (_id, p) => guard(async () => {
      const { index } = await loadScope(ROOT, WORKSPACE, { build: true });
      const r = index.design || analyzeDesign(index);
      return ok(cap(designMarkdown(r, p.scope ? String(p.scope) : null) + (p.scope ? '' : healthMarkdown(index.health))), { ids: p.scope ? [String(p.scope)] : [] });
    }),
  });

  pi.registerTool({
    name: 'atlas_discover',
    label: 'Discover rules',
    description: 'What fits this codebase (read-only): its stack (languages, frameworks, test runners, linters), health limits calibrated on its own numbers, conventions it already follows (names, call pairs, layers), the rules its docs and docs wiki state — including the ones no rule checks yet ("statement"), with the file and line they come from — and its commit conventions.',
    promptGuidelines: ['To suggest or write rules for this project, start with atlas_discover; cite the doc lines and numbers it gives.'],
    parameters: Type.Object({}),
    execute: () => guard(async () => {
      const { index } = await loadScope(ROOT, undefined, { build: true });
      return ok(cap(discoveryMarkdown(await discoverAll(ROOT, index, { stateDir: path.join(OUT, 'state') }))), {});
    }),
  });

  pi.registerTool({
    name: 'atlas_history',
    label: 'Fix history',
    description: 'Commits whose subject says fix / bug / hotfix / regression / crash, newest first, with their files and a trimmed diff (read-only). Use it to find a mistake the team fixed more than once: the removed code is what a rule should flag, the added code what it should accept.',
    parameters: Type.Object({ limit: O(N({ description: 'how many commits (default 15, max 40)' })), filter: O(S({ description: 'only commits touching a path containing this, or with it in the subject' })) }),
    execute: (_id, p) => guard(() => ok(cap(fixDiffs(ROOT, Number(p.limit) || 15, 2500, p.filter ? String(p.filter) : undefined)), {})),
  });

  pi.registerTool({
    name: 'atlas_doc_check',
    label: 'Docs check',
    description: 'Check that the documentation of changed code was updated. Compares each changed symbol before/after (your edits in auto mode, otherwise uncommitted changes vs git HEAD) on signature, logic and doc. Verdicts: DOCS REQUIRED (update or add the doc), docs updated, and "no logical change" (formatting, comments, local renames: do NOT edit the docs; say "No docs change: no logical change, small refactor" in your summary).',
    promptGuidelines: ['Before finishing any change that edits code, call atlas_doc_check, fix every DOCS REQUIRED item following the codeatlas-docs skill, and mention no-logical-change items in your summary instead of editing their docs.'],
    parameters: Type.Object({ base: O(S({ description: 'git revision to compare with (default HEAD); in auto mode your own edits are used' })), files: O(Type.Array(S())) }),
    execute: (_id, p) => guard(async () => {
      const hasSnaps = fs.existsSync(path.join(OUT, 'snapshots')) && fs.readdirSync(path.join(OUT, 'snapshots')).length > 0;
      const base = hasSnaps && !p.base ? { snapshots: OUT } : { git: String(p.base || 'HEAD') };
      const r = await checkChanges(ROOT, base, p.files);
      return ok(cap(formatDocsCheck(r)), { files: [...new Set(r.items.map((i) => i.file))], required: r.counts['docs-required'] });
    }),
  });

  pi.registerTool({
    name: 'atlas_wiki',
    label: 'OpenWiki',
    description: 'The repository\'s OpenWiki docs (openwiki/): with query, find pages by title, headings and text; with page, read it; with file, list pages whose sources cite that file or folder.',
    parameters: Type.Object({ query: O(S()), page: O(S()), file: O(S()) }),
    execute: (_id, p) => guard(() => {
      if (!ow.hasWiki(ROOT)) return fail('No OpenWiki in this repository (generate it with `openwiki --init`).');
      if (p.page) {
        const f = path.resolve(ROOT, String(p.page));
        if (!f.startsWith(path.join(ROOT, ow.WIKI_DIR) + path.sep) || !fs.existsSync(f)) return fail(`No page ${p.page}`);
        return ok(cap(fs.readFileSync(f, 'utf8')));
      }
      const pages = ow.wikiPages(ROOT);
      if (p.file) return ok(JSON.stringify(ow.pagesFor(pages, String(p.file)).map((x) => ({ page: x.page, title: x.title })), null, 2));
      const words = String(p.query || '').toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const scored = pages.map((x) => {
        const text = fs.readFileSync(path.join(ROOT, x.page), 'utf8').toLowerCase();
        const score = words.reduce((s, w) => s + (x.title.toLowerCase().includes(w) ? 5 : 0) + Math.min(5, text.split(w).length - 1), 0);
        return { page: x.page, title: x.title, score };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 10);
      return ok(JSON.stringify(scored, null, 2));
    }),
  });

  pi.registerTool({
    name: 'atlas_propose',
    label: 'Propose change',
    description: 'Submit a change proposal (codeatlas.proposal/v1 JSON: format, id, title, plan {summary, motivation, approach, steps[{id,title,detail,changes}], risks, testing}, changes [{id, seq, op: <verb>_<category> — verb add | update | delete | move, category a node kind (function, method, class, component, file, folder, type…) or a relation (calls, imports, renders, extends…), e.g. add_function, update_class, delete_method, add_calls (the stored names add_node|modify_node|remove_node|move_node|add_edge|remove_edge work too), step, rationale, node|target|patch|new_parent|edge, code {language, diff, before, after}}]). Every change that changes code must carry its exact code, because the user applies the proposal without you: prefer code.diff (a unified diff with --- a/<path> and +++ b/<path> headers and 3 lines of unchanged context copied from the current file); for a new symbol give code.after; for a replacement give code.before copied exactly from the file plus code.after. seq is the review order (1 = first): number every change so a reviewer can step through them like a code review (foundations first, then callers, then tests). The app draws it on the graph for review. Node ids follow the graph: <file>::<Symbol>[.<member>].',
    promptGuidelines: ['In propose (plan) mode, finish by calling atlas_propose exactly once with the full proposal; do not edit files.', 'Give every code change in a proposal its exact code (prefer a unified diff with file headers and context read from the current file), so Apply needs no AI.', 'Keep proposals compact: a 1–2 sentence plan summary, step titles under 8 words, one-sentence rationales, minimal diffs; do not restate the code in prose. Write ops in the simple form (add_function, update_method, delete_class, add_calls).'],
    parameters: Type.Object({ proposal: S({ description: 'the proposal as a JSON string' }) }),
    execute: (_id, p) => guard(() => {
      let data: any;
      try { data = JSON.parse(String(p.proposal)); } catch (e) { return fail(`Invalid JSON: ${(e as Error).message}`); }
      data.format = 'codeatlas.proposal/v1';
      data.author = data.author || 'pi';
      data.created = data.created || new Date().toISOString();
      const v = validate(data);
      if (v.errors.length) return fail(`Proposal rejected:\n- ${v.errors.join('\n- ')}`);
      const id = String(data.id || 'proposal').replace(/[^\w.-]/g, '_');
      fs.mkdirSync(path.join(OUT, 'proposals'), { recursive: true });
      const file = path.join(OUT, 'proposals', `${id}.json`);
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
      return ok(`Proposal "${data.title}" saved with ${(data.changes || []).length} changes${v.warnings.length ? `\nWarnings:\n- ${v.warnings.join('\n- ')}` : ''}`, { proposalFile: file });
    }),
  });

  pi.registerTool({
    name: 'atlas_propose_links',
    label: 'Propose cross-repo links',
    description: 'Submit cross-repository links for the open workspace graph: [{from, to, relation: http_calls|messages|depends_on|calls, evidence: ["repo/file:line", …], rationale}]. from/to are node ids of the workspace graph. Only links supported by evidence on both sides.',
    parameters: Type.Object({ links: S({ description: 'JSON array' }) }),
    execute: (_id, p) => guard(async () => {
      let links: any[];
      try { links = JSON.parse(String(p.links)); } catch (e) { return fail(`Invalid JSON: ${(e as Error).message}`); }
      if (!Array.isArray(links)) return fail('links must be a JSON array');
      const { model } = await loadScope(ROOT, WORKSPACE, { build: true });
      const good: any[] = [];
      const bad: string[] = [];
      for (const l of links) {
        if (!l || !model.get(String(l.from)) || !model.get(String(l.to))) { bad.push(`${l && l.from} → ${l && l.to}: unknown node id`); continue; }
        good.push({ from: String(l.from), to: String(l.to), relation: String(l.relation || 'depends_on'), evidence: Array.isArray(l.evidence) ? l.evidence.map(String).slice(0, 6) : [], rationale: String(l.rationale || '') });
      }
      fs.mkdirSync(OUT, { recursive: true });
      const file = path.join(OUT, 'links.json');
      fs.writeFileSync(file, JSON.stringify(good, null, 2));
      return ok(`${good.length} links submitted for review${bad.length ? `; rejected:\n- ${bad.join('\n- ')}` : ''}`, { linksFile: file });
    }),
  });

  pi.registerTool({
    name: 'atlas_tests',
    label: 'Tests',
    description: 'The test suite (read only): test files and their cases with what each checks (its description) and its assertions, the source files each tests, files tested and coverage per layer and module, and the untested files most complex first. Optionally scoped to a folder or file: then its tests, or the tests of the code inside it.',
    promptGuidelines: ['Before writing tests, call atlas_tests (scoped to the code) and read atlas_guide "tests"; follow the existing framework and layout.'],
    parameters: Type.Object({ scope: O(S({ description: 'folder or file path (default: whole repository)' })) }),
    execute: (_id, p) => guard(async () => {
      const { index } = await loadScope(ROOT, WORKSPACE, { build: true });
      return ok(cap(testsMarkdown(testReport(ROOT, index), p.scope ? String(p.scope) : null)));
    }),
  });

  pi.registerTool({
    name: 'atlas_run_tests',
    label: 'Run tests',
    description: 'Run test files with the project\'s detected test runner (node:test, vitest, jest, pytest, go test, cargo, …). Pass repo-relative test files, e.g. from atlas_impact.',
    parameters: Type.Object({ files: Type.Array(S()) }),
    execute: (_id, p, signal) => guard(async () => {
      const jobs = planTests(ROOT, (p.files as string[]).map((f) => ({ path: f })));
      let out = '';
      const run = runJobs(jobs, { onOutput: (_i, _s, c) => { out += c; } });
      if (signal) signal.addEventListener('abort', () => run.cancel());
      const res = await run.done;
      const failed = res.filter((r) => r.exitCode !== 0);
      return ok(cap(`${out}\n${res.length} job(s), ${failed.length} failed`), {});
    }),
  });

  if (MODE === 'query') {
    pi.registerTool({
      name: 'atlas_submit_query',
      label: 'Submit query',
      description: 'Submit the structural query that answers the user\'s description. kind "pattern": an ast-grep pattern (code with $VAR / $$$ARGS) plus lang, optional rewrite. kind "rule": a full YAML rule (id, language, severity, message, rule, optional fix). It is accepted only if it parses and runs on the repository; you get the match count back. Test with atlas_test_rule / atlas_grep first. Call it once, when the query is right.',
      parameters: Type.Object({ kind: S({ description: 'pattern | rule' }), lang: O(S()), pattern: O(S()), rule: O(S({ description: 'YAML' })), rewrite: O(S()), explanation: S({ description: '1-2 plain-English sentences: what this matches' }) }),
      execute: (_id, p) => guard(async () => {
        const q = { kind: p.kind === 'rule' ? 'rule' as const : 'pattern' as const, lang: p.lang, pattern: p.pattern, rule: p.rule, rewrite: p.rewrite, explanation: String(p.explanation || '') };
        const check = await validateQuery(ROOT, q);
        if (!check.ok) return fail(`Not accepted: ${check.error}. Fix it and submit again.`);
        fs.mkdirSync(OUT, { recursive: true });
        fs.writeFileSync(path.join(OUT, 'query.json'), JSON.stringify({ ...q, matches: check.matches, files: check.files }, null, 2));
        return ok(`Accepted: ${check.matches} match(es) in ${check.files} file(s).${check.matches ? '' : ' (No matches — if you expected some, check the pattern with atlas_test_rule on a snippet and resubmit.)'}`, { matches: check.matches });
      }),
    });
  }

  if (MODE === 'query') {
    pi.registerTool({
      name: 'atlas_submit_rules',
      label: 'Submit rules',
      description: 'Submit rules you wrote for this project (each: YAML with id, language, severity, message, note, rule, metadata.codeatlas {kind: finding, category: project}, examples.bad and examples.good; plus why, source docs|commits|stack, cites [{file, line, text}] for rules from the docs, newCodeOnly). Each is checked: it must parse, flag examples.bad and not examples.good, run on the repository, and not flag so much that nobody would act on it. You get every result back: fix the rejected ones and submit them again. Nothing is written to the repository; the user adopts the ones they want.',
      parameters: Type.Object({ rules: Type.Array(Type.Object({ yaml: S(), why: S(), source: S({ description: 'docs | commits | stack' }), cites: O(Type.Array(Type.Object({ file: S(), line: O(N()), text: S() }))), newCodeOnly: O(Type.Boolean()) })) }),
      execute: (_id, p) => guard(async () => {
        const { index } = await loadScope(ROOT, undefined, { build: true });
        const fileCount = index.nodes.filter((n) => n.kind === 'file').length;
        const lines: string[] = [];
        const accepted: (SubmittedRule & { id: string; matches: number; files: number })[] = [];
        for (const raw of (p.rules || []) as SubmittedRule[]) {
          const sub: SubmittedRule = { yaml: String(raw.yaml || ''), why: String(raw.why || ''), source: raw.source === 'commits' || raw.source === 'stack' ? raw.source : 'docs', cites: raw.cites, newCodeOnly: !!raw.newCodeOnly };
          const res = await checkSubmitted(ROOT, sub, fileCount);
          if (res.ok) { accepted.push({ ...sub, id: res.id, matches: res.matches, files: res.files }); lines.push(`✓ ${res.id}: accepted (${res.matches} match(es) in ${res.files} file(s))`); }
          else lines.push(`✗ ${res.id || '(no id)'}: ${res.error}`);
        }
        saveAccepted(OUT, accepted);
        return ok(`${lines.join('\n')}\n${accepted.length} of ${(p.rules || []).length} accepted.${accepted.length < (p.rules || []).length ? ' Fix the rejected ones and submit them again, or drop them.' : ''}`, { accepted: accepted.length });
      }),
    });
  }

  if (MODE === 'query') {
    pi.registerTool({
      name: 'atlas_submit_tests',
      label: 'Submit test scenarios',
      description: 'Submit test scenarios this repository is missing (each: title naming the behaviour, target = repo-relative file path or node id, optional symbol, given / when / then, why, source docs|requirements|wiki|code|history, cites [{file, line, text}], priority high|medium|low). Each is checked: the target must be in the index and the title must name a behaviour. Rejected ones come back with the reason.',
      parameters: Type.Object({ scenarios: Type.Array(Type.Object({ title: S(), target: S(), symbol: O(S()), given: O(S()), when: O(S()), then: O(S()), why: O(S()), source: O(S()), cites: O(Type.Array(Type.Object({ file: S(), line: O(N()), text: S() }))), priority: O(S()) })) }),
      execute: (_id, p) => guard(async () => {
        const { index } = await loadScope(ROOT, undefined, { build: true });
        const lines: string[] = [];
        const accepted: TestCandidateIpc[] = [];
        for (const raw of (p.scenarios || []) as SubmittedScenario[]) {
          const r = checkScenario(index, raw);
          if (r.ok) { accepted.push(r.candidate); lines.push(`✓ ${r.candidate.title}`); } else lines.push(`✗ ${String(raw.title || '(no title)').slice(0, 80)}: ${r.error}`);
        }
        saveScenarios(OUT, accepted);
        return ok(`${lines.join('\n')}\n${accepted.length} of ${(p.scenarios || []).length} accepted.`, { accepted: accepted.length });
      }),
    });
  }

  if (MODE === 'query') {
    pi.registerTool({
      name: 'atlas_submit_design',
      label: 'Submit design.yml',
      description: 'Submit the codeatlas/design.yml you wrote (YAML: description, layers [{name, description, paths}], allow, thresholds, reasons, ignore). It is checked (YAML, known keys, layer names, positive thresholds) and run through the design analysis; you get the layer violations and hotspot counts back. Nothing is written to the repository; the user reviews it. Call it once, when it is right.',
      parameters: Type.Object({ yaml: S({ description: 'design.yml text' }) }),
      execute: (_id, p) => guard(async () => {
        const cfg = parseDesignConfig(String(p.yaml || ''));
        if (cfg.errors && cfg.errors.length) return fail(`Not accepted:\n${cfg.errors.join('\n')}\nFix it and submit again.`);
        const { index } = await loadScope(ROOT, undefined, { build: true });
        const r = analyzeDesign(index, cfg);
        fs.mkdirSync(OUT, { recursive: true });
        fs.writeFileSync(path.join(OUT, 'design.yml'), String(p.yaml));
        return ok(`Accepted: ${cfg.layers.length} layers, ${r.violations.length} layer violations, ${r.hotspots.filter((h) => h.metric !== 'fanIn').length} hotspots, ${r.cycles.length} cycles.`, {});
      }),
    });
  }

  if (MODE === 'auto') {
    pi.registerTool({
      name: 'atlas_rewrite',
      label: 'ast-grep rewrite',
      description: 'Apply a structural rewrite across files: ast-grep pattern (or YAML rule with fix) + rewrite template with the same $VARS. Writes the files and returns the diff.',
      parameters: Type.Object({ pattern: O(S()), rule: O(S()), lang: O(S()), rewrite: O(S()), paths: O(Type.Array(S())) }),
      execute: (_id, p) => guard(async () => {
        const preview = await ast.grep(ROOT, { pattern: p.pattern, rule: p.rule, lang: p.lang, rewrite: p.rewrite, paths: p.paths }, false);
        for (const w of preview.rewrites || []) snapshot(w.file);
        const res = await ast.grep(ROOT, { pattern: p.pattern, rule: p.rule, lang: p.lang, rewrite: p.rewrite, paths: p.paths }, true);
        return ok(cap(ast.matchesMarkdown(res, ROOT, true)), { files: (res.rewrites || []).map((w) => w.file) });
      }),
    });
  }

  // Snapshot before the built-in edit / write tools change a file.
  pi.on('tool_call', (event: { toolName?: string; input?: { path?: string; file_path?: string } }) => {
    if (MODE !== 'auto') return undefined;
    if ((event.toolName === 'edit' || event.toolName === 'write') && event.input) {
      const f = event.input.path || event.input.file_path;
      if (f) { try { snapshot(f); } catch { /* best effort */ } }
    }
    return undefined;
  });
}

// ------------------------------------------------------------ OpenWiki tools (proxied)

let owClient: McpClient | null = null;
let gitTop: string | null = null;

/** The repository's git top-level (OpenWiki tools need it as `root`). */
function repoTop(): string {
  if (gitTop) return gitTop;
  try { gitTop = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { gitTop = ROOT; }
  return gitTop;
}

/**
 * Register OpenWiki's MCP tools (listed by the app into CODEATLAS_OPENWIKI_TOOLS) as
 * agent tools that forward to one `openwiki mcp` server per session. Read-only
 * tools in every mode; the page-job lifecycle only in auto mode (it writes pages).
 * `root` is filled in only for the tools whose schema has it; the page-job tools take only ids.
 */
function registerOpenWiki(pi: ExtensionAPI): void {
  const launchJson = process.env.CODEATLAS_OPENWIKI_MCP, list = process.env.CODEATLAS_OPENWIKI_TOOLS;
  if (!launchJson || !list) return;
  let tools: McpTool[] = [];
  let launch: McpLaunch;
  try { tools = JSON.parse(fs.readFileSync(list, 'utf8')) as McpTool[]; launch = JSON.parse(launchJson) as McpLaunch; } catch { return; }
  for (const t of tools) {
    if (MODE !== 'auto' && !OPENWIKI_RETRIEVAL.has(t.name)) continue;
    // Only the tools that declare `root` get it filled in: the page-job tools (submit plan, next page,
    // submit page, finish…) take just a runId and refuse unknown keys.
    const takesRoot = hasRoot(t.inputSchema);
    pi.registerTool({
      name: t.name,
      label: t.name.replace('openwiki_', 'Wiki ').replace(/_/g, ' '),
      description: `${t.description || t.name}${takesRoot ? ' (root defaults to this repository).' : ''}`,
      parameters: withoutRequiredRoot(t.inputSchema),
      execute: (_id, p) => guard(async () => {
        if (!owClient) owClient = new McpClient({ ...launch, cwd: repoTop() });
        const args = { ...(p || {}) } as Record<string, unknown>;
        if (takesRoot) { if (!args.root) args.root = repoTop(); } else delete args.root; // never send a key the tool does not take
        const r = await owClient.call(t.name, args);
        const text = (r.content || []).map((c) => c.text || '').join('\n');
        return r.isError ? fail(cap(text || 'OpenWiki tool failed')) : ok(cap(text), {});
      }),
    });
  }
  process.on('exit', () => { if (owClient) owClient.close(); });
}

/** Does a tool's input schema have a `root` property? */
export function hasRoot(schema: unknown): boolean {
  const p = schema && typeof schema === 'object' ? (schema as { properties?: Record<string, unknown> }).properties : undefined;
  return !!(p && Object.prototype.hasOwnProperty.call(p, 'root'));
}

/** The tool schema with `root` optional (the tool fills it in). */
function withoutRequiredRoot(schema: unknown): unknown {
  const s = (schema && typeof schema === 'object' ? JSON.parse(JSON.stringify(schema)) : { type: 'object', properties: {} }) as { required?: string[] };
  if (Array.isArray(s.required)) s.required = s.required.filter((r) => r !== 'root');
  return s;
}

