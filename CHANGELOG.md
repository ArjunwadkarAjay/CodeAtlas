# Changelog

All notable changes to Code Atlas. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-11-25

### Added
- **Findings you can act on:** findings grouped by category, rule or file with checkboxes;
  **Fix together** (one prompt) or **Fix one by one** (a queue in one chat with progress,
  Skip and Stop); counts per category and "Rules ran: N (M with matches)".
- **The rule behind each finding:** origin (default, project, built-in), YAML, examples and
  matches; **Customize for this project**, **Refine with AI**, turn off, change severity.
- **Findings ▸ Rules:** every default, project and built-in rule with its state, per project.
  `codeatlas/rules.yml` (`disabled`, `severity`), `codeatlas rules`, agent tool `atlas_rules`.
- **Design ▸ Config:** the design.yml in effect (each value default or project), edit with
  validation, suggest from the structure, **Generate with AI** (layers with descriptions,
  limits with reasons). Design view in sub-tabs.
- **Editable files:** the Monaco viewer is an editor: Mod+S / Save All, unsaved marks, a
  conflict check (Compare / Reload / Overwrite), re-index after save, git change marks.
- **Source control:** status, stage / unstage, discard, commit, branches, fetch / pull / push,
  side-by-side diffs, file history, status letters in the explorer.
- **Docs view sections:** Code documentation (coverage, add inline docs everywhere in one go,
  docs check), Docs wiki (with an out-of-date notice), Workspaces.
- Rule self-tests (`npm run rules:check`), CI and release workflows, a documentation site.

### Fixed
- Findings showed only a few results for repositories indexed by an earlier build: the index
  is rebuilt when rules, design.yml or the indexing code change.
- Rules for several languages failed validation when saved or refined.
- The agent's findings tool reported findings it had just fixed (stale stored index).

## [0.1.0] — preview (not released)

First public preview: the drill-down code graph (ast-grep, 25+ languages), Inspector and
impact with test runs, findings and docs rules, structural search and rewrite, proposals
with a review stepper, the AI assistant (built-in agent or Claude Code, Gemini CLI, OpenCode
over ACP) with Plan / Auto modes and saved chats, design analysis, docs drift check, the docs
wiki through OpenWiki's tools, workspaces, integrated terminal and a VS Code-style workbench.

[0.2.0]: https://github.com/ArjunwadkarAjay/CodeAtlas/releases/tag/v0.2.0
