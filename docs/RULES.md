# ast-grep rules

Code Atlas uses [ast-grep](https://ast-grep.github.io/) for two things:

- **Language packs** (`rules/lang/*.yml`): extract symbols, references, imports, base
  types and type hints into the graph.
- **Scan rules**: produce findings, custom graph relations and cross-project link
  sites.

## Where rules come from

Rules are loaded from these places, earlier ones winning on duplicate ids:
1. bundled `rules/links/` (HTTP routes and clients, message topics) and `rules/docs/`
   (missing documentation);
2. `<repo>/codeatlas/rules/` (create it with `codeatlas init-rules`);
3. **Settings → Extra rules directory**, whose `languages/` subfolder holds extra
   language packs;
4. `ruleDirs` of an `sgconfig.yml` in the repository.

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
layers:                 # top (uses others) → bottom (used by others)
  - name: ui
    paths: [src/renderer/**]
  - name: app
    paths: [src/main/**]
  - name: core
    paths: [src/shared/**]
# allow:                # explicit rules instead of the order
#   - from: ui
#     to: [core]
thresholds: { functionLines: 60, params: 5, classMembers: 25, fileSymbols: 40, fanOut: 15 }
ignore: [scripts/**]
```

## Fixing findings with AI

Every finding that is not a missing doc has **Fix with AI** in the Inspector. A node has
**Fix with AI (N)** for its own findings and **Fix all with AI (N)** for everything below it,
and the Findings view has **Fix shown findings with AI…**, which respects the current filters.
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
