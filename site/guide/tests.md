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

## Run tests

- **Run with AI** (Overview, ▶ in the title bar, or "Run Tests with AI"): *what my changes affect*, *the selection* or *all tests*. The assistant decides which test files to run and says why, runs them, changes nothing, and explains each failure: the assertion, the likely cause and a suggested fix.
- **▶ Run** on a test file (Test files tab) runs it with your project's test runner, no AI, and shows passed / failed with the output — and a link to ask the assistant why it failed.

## Describe a test, or discover the missing ones

- **Describe what you want to test** (Overview and Suggested), e.g. *"free shipping applies above $50 after discounts"*: **Write tests** has the assistant write them; **Suggest scenarios** has it suggest scenarios to pick from.
- **Suggested** lists tests the repository is missing, like Rules ▸ Suggested — each with its scenario (given / when / then), why, the code it tests and a priority:

| Group | Where it comes from |
| --- | --- |
| Requirements nothing verifies | EARS rows ("The system shall …") with an empty Verified-by column |
| Behaviour the docs promise | Errors (`@throws`) and examples the docstrings document, on code no test touches |
| From the assistant | Scenarios it found in the docs, requirements, wiki and code — each checked against the index |
| Entry points | HTTP routes and message handlers no test calls |
| Complex code without tests | The most complex functions of untested files |
| Bug-prone code | Untested files that fixes touched most in the last year |

Tick the ones you want (a group's checkbox picks them all) and click **Add selected tests**: the assistant writes one test per scenario, described, and runs them. **Skip** hides a suggestion for this repository.

## Write tests with AI

**Write tests for untested code** (Overview, ✨ in the title bar, or "Write Tests with AI" in the palette), **Write tests** on any untested file, **Write tests for N** on a module or layer, and **Write tests with AI** in the Inspector of a file no test covers. The assistant follows a test-writing guide:

1. It looks at what is tested already and follows the same framework, file layout and naming (no second framework). In a repository without tests it sets up the standard runner for the stack first.
2. It finds what the code is for: each symbol's docs (inputs, output, errors, examples), the requirements and decisions (EARS rows, ADRs, README rules), the business rules in the docs wiki, and how callers use the code.
3. It writes the business rules first, then the edges and error paths — one behaviour per test, each with a description — and runs them. It does not change production code; a test that shows a bug is reported.

After the assistant changes code, the chat offers **Add tests** for the files it changed (or **Set up tests** when the repository has none). The welcome screen of the chat has a "Write tests for the untested code of this project" prompt too.
