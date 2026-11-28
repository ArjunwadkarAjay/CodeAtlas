# Tests

**Tests** (the flask in the activity bar) shows how well the code is tested and what each test checks.

## The summary

| Number | What it is | How to read it |
| --- | --- | --- |
| Coverage | Share of code lines the tests run, from your coverage report | Higher is better; 70–80 % is a common goal. — means no report: set it in Settings ▸ Indexing |
| Files tested | Source files a test imports or calls (or that the coverage report runs) | A file no test touches can break unnoticed |
| Test cases | Cases found in the test files: `test` / `it` (JS, TS), `def test_` (Python), `func Test` (Go), `@Test` (Java, Kotlin), `[Fact]` (C#), `it` (Ruby), `#[test]` (Rust) | Look at what each one checks, not only how many |
| Described | Cases with a doc comment or docstring saying what they check | The description is what you read when a test fails |
| Without assertions | Cases that call no `assert` / `expect` / `t.Error`… | Should be 0: such a test passes whatever the code does |
| Test : code lines | Test code per line of source code | Around 0.5–1.5 is common |

Every number has an ⓘ with the same explanation.

## Tabs

- **Overview** — what to look at, and the untested files, most complex first.
- **By layer** — per layer of [design.yml](/reference/design-yml): files tested, test cases, coverage; open a layer for its untested files.
- **By module** — the same per top folder (one level deeper under `src`, `services`, `packages`, `apps`…).
- **Test files** — each test file with its cases, what each checks and how many assertions it makes, and the files it tests. Filter by file, test name or description; click a case to open it at its line.

## In the Inspector

Inspecting a source file lists the tests that test it, with their cases and descriptions. Inspecting a test file lists its own cases.

## Describe tests

Tests deserve docs too. **Describe test cases with AI** (✎ in the view's title bar, the button in Overview, **Describe N with AI** on a test file, or **Describe with AI** next to a test without a description) asks the assistant to add a short doc comment above each undescribed case saying what behaviour it checks. It does not change the test code; every edit can be reviewed and reverted.
