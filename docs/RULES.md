# ast-grep rules

Code Atlas uses [ast-grep](https://ast-grep.github.io/) for two things:

- **Language packs** (`rules/lang/*.yml`): extract symbols, references, imports, base
  types and type hints into the graph.
- **Scan rules**: produce findings, custom graph relations and cross-project link
  sites.

## Where rules come from

Rules are loaded from these places, lowest precedence first. A later rule with the same
id replaces an earlier one, so a project can override any default rule:
1. bundled `rules/links/` (HTTP routes and clients, message topics), `rules/docs/`
   (missing documentation) and `rules/design/` (code design smells);
2. **Settings → Extra rules directory**, whose `languages/` subfolder holds extra
   language packs;
3. `ruleDirs` of an `sgconfig.yml` in the repository;
4. `<repo>/codeatlas/rules/` (create it with `codeatlas init-rules`, or **Customize for
   this project** on a rule in Findings ▸ Rules).

Built-in checks (dependency cycles, layer rules, size and coupling thresholds, folder
docs) are computed by Code Atlas; tune them in `codeatlas/design.yml`.

### Turning rules off and changing severity

`codeatlas/rules.yml` applies to every rule and built-in check of the project:

```yaml
disabled: [design-nested-ternary, docs-go-package]
severity: { design-any-type: warning }
```

Each project of a folder workspace uses its own `codeatlas/` folder. `codeatlas rules`
lists the rules with their origin (default, project, extra, built-in), overrides and
turned-off state; `codeatlas rules <id>` prints one rule's YAML. Changing any rule or
config re-runs the rules on the next sync even when no source file changed.

### Rule examples (self-tests)

A rule may carry examples (a Code Atlas key, removed before ast-grep runs). Every bundled
finding rule has them, and `npm run rules:check` fails when a rule does not flag `bad` or
flags `good`:

```yaml
examples:
  bad: |
    let value: any = 1;
  good: |
    let value: number = 1;
```

A rule is standard ast-grep YAML. Code Atlas adds two extensions:

- `languages: [TypeScript, Tsx, JavaScript]` expands one rule into one rule per
  language. Branches whose node kinds a grammar lacks are dropped for that grammar.
- `metadata.codeatlas.kind` decides what a match becomes:

| `kind` | Effect | Extra metadata |
| --- | --- | --- |
| `finding` (default) | A finding attached to the innermost enclosing node: a count on graph boxes, an entry in the inspector list, the fix preview from `fix` | `category` (e.g. `docs`) |
| `relation` | An edge from the enclosing symbol to the named target | `relation`, `target: $VAR` |
| `link` | A link site for cross-project linking | `role: route \| client \| producer \| consumer`, `method`, `path`, `topic`, `handler` |

A broken rule is reported (in the index's rule errors and in the CLI) without stopping
the other rules.

## Docs rules

`rules/docs/` flags missing documentation:

| Language | What is flagged |
| --- | --- |
| TypeScript / JavaScript | Functions, classes, methods, interfaces and arrow-function consts without a `/** … */` (also on the `export`), and files without a header comment |
| Python | Functions and classes whose body does not start with a docstring, and modules without one |
| Go | Declarations without a preceding comment, and packages without a package comment |
| Java, Kotlin, C#, Rust | Declarations without a doc comment |

Languages without rules get the same check from the docstring extractor (rule
`docs-missing`). Test code is never flagged.

**Settings → Docs rules** controls the scope: *every symbol*, *public API only* or *off*.
Public API only means:
- Go: exported, capitalized names;
- Python: names without a leading `_`;
- Rust: `pub` items;
- elsewhere: no `private`, `protected` or `internal` modifier;
- the fallback: not `_`-prefixed and not nested in a function.

**Folders.** `docs-folder-missing` flags every folder with source files and no folder docs:
a `README.md`, or the language's package doc (Go `doc.go`, Java `package-info.java`, Python
`__init__.py` docstring, Rust `mod.rs`/`lib.rs` `//!`, TS/JS `index.*` header, Scala
`package.scala`). It follows the docs mode (public: top-level source folders only; off:
nothing) and skips dotfolders, tests and generated or vendored folders. The folder's first
paragraph is its summary on hover and in the Inspector. The status bar shows docs coverage
by level (repositories, folders, files, symbols).

Findings show under the **Docs** chip and as ✎ counts on boxes. **Document missing** in
the inspector hands them to the [AI agent](AI_AGENT.md).

## Design rules

`rules/design/` flags design smells (category **Design**, never in test code):

| Language | Rules |
| --- | --- |
| TypeScript / JavaScript | `design-empty-catch`, `design-any-type`, `design-deep-nesting`, `design-mutable-export`, `design-nested-ternary` |
| Python | `design-py-bare-except`, `design-py-swallowed-error`, `design-py-mutable-default`, `design-py-global` |
| Go | `design-go-ignored-error`, `design-go-panic` |
| Java | `design-java-empty-catch`, `design-java-catch-generic`, `design-java-public-field` |

The design analysis adds `design-cycle`, `design-folder-cycle`, `design-layer`, `design-long-function`,
`design-many-params`, `design-large-class`, `design-large-file`, `design-high-fan-out` and
`design-zone-of-pain`. Layers and thresholds live in `codeatlas/design.yml`:

```yaml
description: The renderer shows the index; main owns files and processes; shared is pure.
layers:                 # top (uses others) → bottom (used by others)
  - name: ui
    description: Sandboxed renderer; talks to main only over IPC.
    paths: [src/renderer/**]
  - name: app
    description: Electron main process (indexing, files, AI sessions).
    paths: [src/main/**]
  - name: core
    description: Model, aggregation and analysis; no Node or DOM APIs.
    paths: [src/shared/**]
# allow:                # explicit rules instead of the order
#   - from: ui
#     to: [core]
thresholds: { functionLines: 60, params: 5, classMembers: 25, fileSymbols: 40, fanOut: 15 }
reasons:                # why a limit differs from the default (shown in Design ▸ Config)
  functionLines: IPC registration is one long function by design.
ignore: [scripts/**]
```

**Design ▸ Config** shows the config in effect, marking each value *default* or *project*, and
the full default file. **Edit design.yml…** opens it in an editor; **Suggest from structure**
drafts layers from the folders (no AI); **Generate with AI…** has the assistant read the code
and write layers with descriptions and limits with reasons. Every version is checked (known
keys, unique layer names, positive limits) before it is saved, and nothing is written until you
press Save. Each project of a folder workspace has its own `codeatlas/design.yml`.

## Fixing findings with AI

Every finding that is not a missing doc has **Fix with AI** in the Inspector. A node has
**Fix with AI (N)** for its own findings and **Fix all with AI (N)** for everything below it,
and the Findings view has **Fix all shown with AI…**, which respects the current filters.
In the Findings view, check findings or a whole group (category, rule or file) and choose
**Fix together** (one prompt) or **Fix one by one** (a queue in one chat: one turn per
finding, a re-index after each, with Skip and Stop).
The assistant gets each finding's rule, message, reason, location and suggested `fix`. It
makes the smallest change, applies design refactorings by name, runs the affected tests and
checks the findings are gone. Settings ▸ Documentation decides whether it edits right away
(review the diff, revert) or proposes first.

## Examples

```yaml
# codeatlas/rules/money.yml — a finding with a fix
id: float-money-formatting
language: TypeScript
severity: warning
message: Cents are divided as floats before formatting
rule: { pattern: "($A / $B).toFixed($N)" }
fix: formatCents($A)
---
# a custom relation drawn on the graph
id: go-subscribes
language: Go
message: "subscribes $HANDLER to $TOPIC"
rule:
  kind: call_expression
  has: { field: function, regex: '^Subscribe$' }
metadata:
  codeatlas: { kind: relation, relation: subscribes, target: $HANDLER }
```

## Working with rules

- **App:** the Patterns tab (Ctrl/Cmd+Shift+F) runs a pattern or a YAML rule over the
  repository, previews or applies rewrites, and has a rule lab with test-on-snippet and
  the syntax tree.
- **CLI:**
  - `codeatlas grep`, `rewrite`, `scan`, `findings`, `test-rule <rule.yml> <snippet>` and
    `tree <snippet> --lang <l>`;
  - `codeatlas scan` exits 1 when there are findings of `error` severity, so it can be
    used in CI.
- **MCP / agents:**
  - `codeatlas_pattern_search`, `codeatlas_rule_search`, `codeatlas_test_rule`,
    `codeatlas_syntax_tree` and `codeatlas_findings`;
  - the pi extension's `atlas_grep`, `atlas_rule_search`, `atlas_test_rule` and
    `atlas_rewrite`.
