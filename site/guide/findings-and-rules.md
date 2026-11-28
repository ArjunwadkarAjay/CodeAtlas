# Findings and rules

<!--@include: ../../docs/RULES.md{2,}-->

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
