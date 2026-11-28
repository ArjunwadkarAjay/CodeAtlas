# Code design

The **Design** view measures the architecture from the index — no AI needed.

- **Overview:** a health score and grade with what costs points (cycles, layers, hotspots,
  smells), graph overlays (coupling, layers, cycles, hotspots, patterns) and AI actions:
  explain the design, suggest refactorings (as a reviewable proposal), draft an ADR.
- **Layers & cycles:** dependency cycles between files and folders, layer violations from
  `codeatlas/design.yml`, and coupling per folder (Ca, Ce, instability I, abstractness A,
  distance from the main sequence D).
- **Hotspots & patterns:** long functions, long parameter lists, large classes and files,
  high fan-out; recognised design patterns with their participants; design smell findings.
- **Config:** the `design.yml` in effect, each value marked *default* or *project*. Edit it,
  **Suggest from structure**, or **Generate with AI** (layers with descriptions, limits with
  reasons). Every version is checked before it is saved.

See the [design.yml reference](/reference/design-yml).

## Code health

Next to the architecture score, the Design view has a **Code health** score (and a **Health** tab with the evidence). Every number comes from published, well-known metrics, computed from the code and its git history — no AI:

| Part | What it measures | Source |
| --- | --- | --- |
| Complexity (25) | Share of function code over the cognitive-complexity limit (15) — how hard code is to follow; cyclomatic complexity (paths, tests needed; limit 10) alongside | SonarSource cognitive complexity; McCabe (1976) |
| CRAP (20) | Functions that are complex and under-tested: CRAP = cc² · (1 − coverage)³ + cc, over 30 is risky. Needs a coverage report (lcov, Istanbul, Cobertura, coverage.py, JaCoCo, Go) | Savoia & Evans (crap4j, 2007) |
| Duplication (20) | Share of lines in copies of 40+ tokens (names may differ) | Winnowing, Schleimer et al. (2003) |
| Maintainability (15) | Share of function code with a Maintainability Index under 20 (0–100 from Halstead volume, complexity, size) | Oman & Hagemeister (1992); Visual Studio |
| Change risk (20) | Complex files that change often (git, 12 months); also change coupling and the truck factor | Tornhill; Nagappan & Ball (2005); Avelino et al. (2016) |

Every function also gets an **estimated Big-O** (from loop nesting, sorting inside loops and recursion — a guide to where input size hurts, not a proof), and classes get Chidamber & Kemerer metrics (WMC, DIT, NOC, CBO, RFC). Select a function to see its metrics in the Inspector. Limits are in `codeatlas/design.yml` (`thresholds: cyclomatic, cognitive, crap, maintainability`); findings show under **Health** in Findings.

## ISO/IEC 25010 view

Design ▸ Health also groups the same measures by the five maintainability sub-characteristics of ISO/IEC 25010:2023:
- **analysability:** complexity, Maintainability Index;
- **modifiability:** change risk, hotspots;
- **testability:** CRAP;
- **modularity:** cycles, layers;
- **reusability:** duplication, smells.

Each row shows the share of its points kept. Two checks follow ISO/IEC 5055 maintainability weaknesses:
- **Never used** (`health-dead-code`): private or unexported functions that nothing in the repository refers to.
- **Layer skipped** (`design-layer-skip`): with three or more layers, a dependency that jumps over the layer in between.

## Other analyzers (SARIF)

Code Atlas reads the SARIF reports other analyzers write — ESLint (`--format @microsoft/eslint-formatter-sarif`), Ruff (`--output-format sarif`), Semgrep / Opengrep (`--sarif`), CodeQL, golangci-lint, PMD, SpotBugs — from `*.sarif` in the repository root, `codeatlas/reports/`, `reports/` or `build/reports/` (or the paths in Settings ▸ Indexing). Their results show under **Other analyzers** in Findings, on the right symbol. Code Atlas does not run these tools.
