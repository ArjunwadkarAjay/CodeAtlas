---
name: codeatlas
description: Navigate, document and change this codebase with the Code Atlas graph (ast-grep), its findings and the OpenWiki docs. Use for any code question or change in a repository opened in Code Atlas.
---

# Code Atlas

The repository is indexed as a graph: folders → files → classes → methods, with
relations (calls, imports, extends, implements, renders, http_calls, messages,
tested_by …). Node ids look like `web/lib/pricing.ts::quote` or
`web/lib/cart.ts::Cart.subtotal`.

## Find and understand
1. `atlas_search` to locate symbols (by name, docstring, route); `atlas_read` for a node's
   location, signature, docs and relations.
2. `atlas_wiki` to find the OpenWiki pages about a topic or a file (architecture, why).
3. `read` the exact line range from `atlas_read` instead of whole files.
4. Structural questions ("every call to fetch with a POST body", "classes extending X"):
   `atlas_grep` with an ast-grep pattern; `atlas_rule_search` for YAML rules
   (`has`, `inside`, `not`, `follows`); iterate with `atlas_test_rule` (use `tree: true` to
   see node kinds).

## Before changing code
- Business context: when `openwiki/behaviour/` exists, read the domain's `business/`, `ears/` and `app-flows/` docs and `terms.md` first (`openwiki_read` or read). If your change alters behaviour, update them in the same change (atlas_guide "behaviour").
- `atlas_impact` on every symbol you will change: callers by depth and the tests to run.
- Keep public signatures stable unless the task requires otherwise; update every caller.

## Plan mode (read-only)
- Keep proposals compact, like code shapes: plan summary 1–2 sentences, step titles under 8 words, one-sentence rationales, minimal diffs, no prose that restates the code. Name each change `<verb>_<category>`: `add_function`, `update_method`, `delete_class`, `move_file`, `add_calls`, `delete_imports`.
Do not edit files. Investigate, then call `atlas_propose` once with a
`codeatlas.proposal/v1` JSON: a plan (summary, motivation, approach, steps, risks,
testing) and graph changes (`add_node`, `modify_node`, `remove_node`, `move_node`,
`add_edge`, `remove_edge`) with `code.before` / `code.after` snippets and a rationale each.
Number every change with `seq` (1, 2, 3 …) in the order a reviewer should read it: shared types and helpers first, then the code that uses them, then call sites, then tests and clean-up. Reviewers step through the changes with the arrow keys in that order. New node ids follow the graph's scheme (`<file>::<Symbol>[.<member>]`).

## Auto mode
Edit with `edit` / `write`, or `atlas_rewrite` for mechanical, many-file changes
(pattern + rewrite template). Then run the affected tests with `atlas_run_tests` and fix
failures. Finish with a short summary of what changed and why.

## Fixing findings and rules
`atlas_rules` lists the rules behind findings (default, project overrides in `codeatlas/rules/`,
built-in checks, and what `codeatlas/rules.yml` turns off); `atlas_rules id=<rule>` shows one
rule's YAML. When fixing a finding, read its rule first so the fix matches what the rule checks.
If a finding is a false positive, say so and suggest the rule change (or `disabled:` entry)
instead of bending the code. When you are asked to fix findings one at a time, fix only the
finding given and stop.

## Documentation tasks
`atlas_findings` with `category: "docs"` lists symbols missing docs. Write docs in the
language's convention, describing behaviour, parameters, return value and errors — not
restating the name:
- TS/JS: `/** … @param … @returns … */` above the declaration (or the `export`).
- Python: a triple-quoted docstring as the first statement (Google style sections).
- Go: `// Name …` line comments starting with the identifier; `// Package x …` for packages.
- Java/Kotlin: Javadoc/KDoc; C#: `/// <summary>`; Rust: `///` (and `//!` for modules).
Only add documentation; do not change behaviour.

## Cross-repository links (workspaces)
Given link sites (routes, clients, topics) of several repos, match callers to handlers
by method + normalized path, topic names, package names and config/env URLs. Submit only
links with evidence on both sides via `atlas_propose_links`.

## Documentation

For missing or stale docs, and whenever you change code, follow the `codeatlas-docs` skill (run `atlas_doc_check` before finishing).

## Writing queries from a description

When asked to turn an English description into a search or rule, use `atlas_submit_query` (only available in query sessions).
- Simple shapes: kind `pattern` with `lang` — valid code with `$VAR` / `$$$ARGS` (e.g. `fetch($URL, $$$)`).
- Anything needing context (inside / has / not / all / any), "warn" or "flag" requests: kind `rule` with `id`, `language`, `severity`, `message`, `rule`, optional `fix`.
- "Replace / change" requests: add a `rewrite` (pattern) or `fix` (rule) using the same `$VARS`.
- Test with `atlas_test_rule` on a small snippet, then `atlas_grep` on the repository; submit once, with a 1-2 sentence plain-English explanation. Never edit files.

## Design reviews and refactoring

For architecture questions, reviews and refactoring plans, start with `atlas_design` (scope it to a folder when the question is local) and `atlas_findings category=design`. Quote its numbers (instability, cycles, hotspots) and name the principle behind each suggestion:
- break dependency cycles with Dependency Inversion (an interface in the lower module) or by moving the shared part down;
- keep the layer direction from `codeatlas/design.yml` (upper layers use lower ones only);
- split large classes and files by responsibility (Single Responsibility); extract steps from long functions;
- reduce high fan-out with a coordinator or by grouping calls behind one abstraction;
- reuse the patterns already in the codebase (listed by `atlas_design`) before introducing new ones.

To suggest or write rules for the project, start with `atlas_discover` (stack, calibrated limits, conventions, the rules its docs state that nothing checks yet, with file and line) and `atlas_history` (fixes that repeat). A good rule cites where it comes from, has small realistic `examples.bad` / `examples.good`, and flags few places; test it with `atlas_test_rule` first.
Refactorings keep behaviour unchanged; submit them as one proposal with `seq` in review order.
