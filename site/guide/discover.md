# Discover rules and limits

**Discover Rules and Limits…** (`Ctrl/Cmd+Alt+R`, Findings ▸ Rules ▸ **Suggested**, or `codeatlas discover`) works out which rules and health limits fit the repository in front of it. It uses industry standards, the code itself, the code's documentation and docs wiki, and the commit history. Every suggestion says why it is made and what it would flag today. Nothing changes until you adopt one.

## Where suggestions come from

| Source | What it suggests | How |
| --- | --- | --- |
| **Your code's numbers** | Health limits: cyclomatic and cognitive complexity, function length, parameters, calls, Maintainability Index, CRAP, class and file size | Each metric is measured over the codebase and shown as a risk profile (the share of code in each risk band) with percentiles. A limit the code is far within is tightened. A limit most code misses gets a *gate* at today's 95th percentile for new code, with the common limit kept as the *target*. |
| **Conventions** | Naming per language and kind; calls that come in pairs; the direction folders depend on each other (layers) | What the code does almost always becomes a rule; the rare exceptions are what it flags. Nothing is suggested without consensus: at least 20 cases and 95 % agreement. |
| **Your docs and wiki** | `forbid:` entries for "X must not import Y"; rules the docs state that nothing checks yet | Sentences with *must*, *shall*, *never*, *do not* or *only through* in README, CONTRIBUTING, AGENTS.md / CLAUDE.md, SECURITY, `docs/`, ADRs and the docs wiki. EARS requirement rows and ADR decisions are read too. |
| **Your commits** | The commit-message convention; where fixes land | The dominant message style when 90 % of the last commits follow it. Fixes, reverts, and the files fixes touch most. |
| **Industry standards** | Standards packs for your languages | The security pack has 172 rules for 15 languages, each tagged with its CWE ids and its [OWASP Top 10:2025](https://owasp.org/Top10/2025/0x00_2025-Introduction/) category. Before you turn it on, Discover runs it on your code to show what it would flag. |
| **The assistant** (optional) | Rules for the stated guardrails, for mistakes fixed more than once, and for your stack's best practices | Works with any AI engine. A rule is listed only if it flags its own bad example and not its good one, runs on your code, and does not flag so much that nobody would act on it. |

## Adopting

- Adopting a limit or layers writes `codeatlas/design.yml`, keeping its comments and other keys.
- Adopting a rule writes `codeatlas/rules/<id>.yml`, with the severity you pick.
- Adopting a pack or the commit convention writes `codeatlas/rules.yml`.
- **New code only.** What the adopted rule flags today is recorded in `codeatlas/baseline.json` and hidden; only new findings show. A finding keeps its place in the baseline when lines above it move.
- **Skip** hides a suggestion for this repository. The skip is saved in your user data, not in the repository.
- **False positive** on a finding (✕ in Findings, *False positive* in the Inspector) means the rule is wrong there: the finding is hidden, the code it flagged and your reason are kept in your user data, and the rule's detail lists it with **Improve the rule with AI** — the assistant narrows the rule and adds the case as a good example. When the assistant, asked to fix a finding, decides it is a false positive, its answer shows a **Mark as false positive** button.
- **Not useful** on a finding hides it and counts against its rule. The Rules tab shows each rule's noise rate, the share of its findings dismissed, and marks a rule *noisy* above 10 %.

## In CI

```bash
codeatlas discover --json            # the suggestions, for a report
codeatlas discover --check --commits 20   # do the last 20 commit messages follow the convention?
```

## The research behind it

| Finding | Source | Used for |
| --- | --- | --- |
| Limits should come from the data, weighted by code volume, as risk profiles | Alves, Ypma & Visser, [*Deriving Metric Thresholds from Benchmark Data*](https://list.inf.unibe.ch/hyperkitty/list/moose-dev@list.inf.unibe.ch/message/5JKRBNHFQI3AFFUZJELPGASSYK4HWQPO/attachment/4/Alves101.pdf) (ICSM 2010); Heitlager, Kuipers & Visser, [*A Practical Model for Measuring Maintainability*](https://www.di.uminho.pt/~joost/publications/HeitlagerKuipersVisser-Quatic2007.pdf) (2007) | Line-weighted percentiles and the risk-profile bars |
| A limit tolerates a tail: "p % of functions have M ≤ k" | Oliveira, Valente et al., [relative thresholds](https://homepages.dcc.ufmg.br/~mtov/pub/2014_csmrwcre_thresholds.pdf) (CSMR-WCRE 2014) | The gate at the 95th percentile |
| What code almost always does is a rule; exceptions are likely bugs | Engler et al., [*Bugs as Deviant Behavior*](https://pages.cs.wisc.edu/~remzi/Classes/736/Spring2000/Papers/deviant-sosp-01.pdf) (SOSP 2001); Li & Zhou, [PR-Miner](https://www.cs.purdue.edu/homes/xyzhang/fall07/Papers/PRMiner.pdf) (FSE 2005) | Naming and call-pair conventions |
| Learn the codebase's consensus; stay silent without one | Allamanis et al., [*Learning Natural Coding Conventions*](https://arxiv.org/abs/1402.4182) (FSE 2014) | The 95 % consensus rule |
| Fixes that repeat can become rules | [Getafix](https://arxiv.org/abs/1902.06111) (OOPSLA 2019); [Revisar](https://arxiv.org/abs/1803.03806) (SBES 2021); [SemOpt](https://arxiv.org/abs/2510.16384) (2025) | The assistant reads fix commits |
| Developers drop noisy tools; explain every warning | Sadowski et al., [*Lessons from Building Static Analysis Tools at Google*](https://research.google/pubs/lessons-from-building-static-analysis-tools-at-google/) (CACM 2018); Johnson et al., [*Why Don't Software Developers Use Static Analysis Tools to Find Bugs?*](https://research.google/pubs/why-dont-software-developers-use-static-analysis-tools-to-find-bugs/) (ICSE 2013) | Evidence on every suggestion, a noise cut for the assistant's rules, and per-rule noise rates |
| Gate new code; do not drown in legacy issues | SonarSource, [*Clean as You Code*](https://docs.sonarsource.com/sonarqube-server/10.6/user-guide/clean-as-you-code) | New code only and the baseline |
| Standard catalogues of weaknesses | [CWE Top 25 (2025)](https://cwe.mitre.org/top25/archive/2025/2025_key_insights.html), [OWASP Top 10:2025](https://owasp.org/Top10/2025/0x00_2025-Introduction/), [ISO/IEC 5055](https://www.it-cisq.org/standards/code-quality-standards/), [ISO/IEC 25010:2023](https://www.iso.org/standard/78176.html) | Tags on rules; the ISO 25010 view in Design ▸ Health; the dead-code and layer-skip checks |
| A community ast-grep security catalogue | [coderabbitai/ast-grep-essentials](https://github.com/coderabbitai/ast-grep-essentials) (Apache-2.0) | The security pack |
