# Findings and rules

<!--@include: ../../docs/RULES.md{2,}-->

## The Rules tab

Findings ▸ **Rules** sorts every rule into four groups:

- **Project:** the rules written for this repository, by you or the assistant (`codeatlas/rules/`), the ones adopted from Suggested, and customized copies of bundled rules (marked *replaces bundled*).
- **Bundled:** the rules that ship with Code Atlas (documentation, design smells, links) and the standards packs you turned on.
- **Analysis:** checks computed from the whole index (layers, forbidden dependencies, cycles, size and health limits). Tune them in design.yml.
- **Other analyzers:** results read from SARIF reports, shown only when there are some.

Inside a group, rules sit in folded topics (Docs, Design, Health, Security…) with a count; searching opens them. Rules you turned off, and bundled rules a project rule replaces, are hidden until *Show off rules*. **Suggested** lists what Discover found.

## Discover rules and limits

**Discover Rules and Limits…** (`Ctrl/Cmd+Alt+R`, or Findings ▸ Rules ▸ **Suggested**, or Design ▸ Config ▸ *Discover limits*) looks at the open repository and suggests what fits it. Nothing changes until you adopt a suggestion. The [Discover page](/guide/discover) has the overview and the research behind it.

- **Stack:** the languages (with files), frameworks, test runners, linters already set up, and the docstring style.
- **Health limits calibrated on your code.** For each limit (cyclomatic and cognitive complexity, function length, parameters, functions called, Maintainability Index, CRAP, members per class, functions per file) you see the share of code in each risk band, how much is within the common limit, and the 90th percentile by count and by lines.
  - If the code is far within a limit, the suggestion tightens it to what the code already meets.
  - If fewer than 90 % meet the common limit, the suggestion is a *gate* at today's 95th percentile for new code, and the common limit is kept as the *target* (`targets:` in design.yml).
- **Conventions your code already follows.** Discover looks for what the code almost always does and suggests a rule that flags the exceptions. It suggests nothing without clear consensus (at least 20 cases and 95 % agreement).
  - **Names:** functions, methods and types per language (camelCase, PascalCase, snake_case…).
  - **Calls that come in pairs:** "the functions that call `open` also call `close`", with the one that does not.
  - **Layers:** the direction your top folders depend on each other, written as design.yml `layers` with only the dependencies the code really has.
  Each rule comes with examples and is checked against them before it is shown; any rule you save is checked the same way.
- **What your docs and wiki say.** Discover reads README, CONTRIBUTING, AGENTS.md / CLAUDE.md, SECURITY, `docs/`, ADRs and your docs wiki for rules written with *must*, *shall*, *never*, *do not*, *only through*. "`src/ui` must not import `src/db`" becomes a `forbid:` entry in design.yml, with the places that break it today. Other rules are listed as *stated but not enforced*, guardrails first; the assistant can turn them into rules.
- **Your commit history.** The dominant commit-message style (Conventional Commits, a ticket prefix, "Area: summary"…) when 90 % of the last commits follow it, how many commits were fixes or reverts, and the files fixes land in most. Adopted, the Source control commit box asks before a message that does not fit.
- **Standards packs.** Rule sets mapped to industry catalogues, off until you turn them on. The *security* pack has 172 rules for 15 languages (from [ast-grep-essentials](https://github.com/coderabbitai/ast-grep-essentials), Apache-2.0), each tagged with its CWE ids and [OWASP Top 10:2025](https://owasp.org/Top10/2025/0x00_2025-Introduction/) category. Discover shows what the pack would flag in your code first; adopting adds `enable: [security]` to `codeatlas/rules.yml`.
- **Ask the assistant.** It reads the discovery result, the fixes in your history and the code, and writes rules for the rules your docs state, for mistakes that were fixed more than once, and best practices of your stack (*Write a rule with the assistant* does it for one stated rule). A rule is listed only if it flags its own bad example and not its good one, runs on your code, and does not flag so much that nobody would act on it. Works with any AI engine; nothing is written until you adopt.
- **Adopt** writes `codeatlas/design.yml` (limits, layers, forbidden dependencies), `codeatlas/rules/<id>.yml` (rules, with the severity you pick) or `codeatlas/rules.yml` (the commit convention) after one confirmation and re-indexes. **Skip** hides a suggestion for this repository; *Show skipped* brings them back.

The method follows the research on metric thresholds: [Alves, Ypma & Visser, *Deriving Metric Thresholds from Benchmark Data*](https://list.inf.unibe.ch/hyperkitty/list/moose-dev@list.inf.unibe.ch/message/5JKRBNHFQI3AFFUZJELPGASSYK4HWQPO/attachment/4/Alves101.pdf) (quantiles weighted by code volume), the [SIG maintainability model](https://www.di.uminho.pt/~joost/publications/HeitlagerKuipersVisser-Quatic2007.pdf) (risk profiles), [Oliveira, Valente et al., relative thresholds](https://homepages.dcc.ufmg.br/~mtov/pub/2014_csmrwcre_thresholds.pdf), and SonarSource's [Clean as You Code](https://docs.sonarsource.com/sonarqube-server/10.6/user-guide/clean-as-you-code) (gate new code, keep the goal).

## New code only, and noisy rules

- **Baseline.** A suggestion adopted *for new code only* records what it flags today in `codeatlas/baseline.json`; those findings are hidden and only new ones show. *Baseline Current Findings* (command palette) does it for every current finding — a clean start for an old codebase. A finding keeps its place in the baseline when lines above it move. Commit the file so the team and CI share it; *Show baselined / dismissed* (in the Findings summary) brings them back.
- **Not useful.** The ⊖ on a finding hides it and counts it against its rule; findings that disappear after your edits count as fixed. The Rules tab shows, per rule, how many were fixed and dismissed here and, from 5, its noise rate — above 10 % it is marked *noisy* (narrow it, keep it for new code only, or turn it off).

## Other sources of findings

- **Code health** (category *Health*): too complex, hard to read, high CRAP, low Maintainability Index, fast-growing loops, copied code, git hotspots and files that change together. Limits are in design.yml; see [Code health](/guide/design#code-health).
- **Other analyzers** (category *Other analyzers*): results of ESLint, Ruff, Semgrep / Opengrep, CodeQL and others, read from the SARIF reports they write; see [Other analyzers](/guide/design#other-analyzers-sarif). Turn them off or re-grade them in `codeatlas/rules.yml` like any rule.

## Standards: verify proposals and AI changes

Your **standards** are this project's rules plus `codeatlas/design.yml`. A standards check compares before and after a change and reports only what the change adds, so existing findings never block new work.

- **Proposals.** A loaded proposal is verified: each change's code is checked against the rules (on the files as they would be after Apply, without writing them), and its structure against design.yml (layers, allowed dependencies, limits). Each change is marked pass, fail or not checked. *Verify again* re-runs it (`Ctrl/Cmd+Alt+V`). *Revise with AI* asks for a revised proposal.
- **After the assistant edits code.** At the end of each Agent run, the changed files are checked. New findings show in that chat, grouped by rule, with *Fix as per standards* and *Ignore*.
- **Uncommitted changes.** *Check Uncommitted Changes Against Standards* (`Ctrl/Cmd+Alt+C`) checks your own edits against git HEAD.

Settings ▸ **Standards**:

| Setting | Options |
| --- | --- |
| After the assistant edits code | Check and ask me (default) · Check and fix automatically (the same chat fixes them, up to 2 rounds) · Off |
| Proposals | Verify (default) · Verify and auto-approve what passes · Off |
