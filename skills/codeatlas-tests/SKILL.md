---
name: codeatlas-tests
description: Write tests that check what the code is for — its business rules — and close coverage gaps, using the Code Atlas index, impact, inline docs, the docs wiki and the requirements. Use when asked to add or improve tests, after writing new code, or to set up tests in a repository that has none.
---

# Writing tests

Good tests check behaviour the business relies on, not lines. Find out what the code is for before writing a test.

## 1. Know what exists
- `atlas_tests` (whole repository, a folder or a file): the test files and cases, what each checks, the untested files most complex first, coverage per layer and module.
- Follow the existing tests: same framework, file location and naming (e.g. `x.test.ts` next to `x.ts`, `tests/test_x.py`, `x_test.go`), the same helpers and fixtures. Never add a second framework.
- No tests at all? Pick the stack's standard runner (node:test or vitest for TS/JS, pytest for Python, `go test`, JUnit 5, cargo test), add the minimal config and a `test` script, and say so in one line.

## 2. Find the behaviour to test (in this order)
1. Inline docs: `atlas_read` gives each symbol's docstring — summary, inputs, output, errors, side effects, examples. Every documented error and example is a test.
2. Requirements and decisions: EARS rows ("The system shall …" — in `openwiki/behaviour/ears/<domain>.md` and the repo's docs), the app flows' main scenarios and extensions (`openwiki/behaviour/app-flows/`), the business rules (`openwiki/behaviour/business/`), ADRs, README / CONTRIBUTING rules (`atlas_doc_statements` when available) — each "shall", extension and rule is a test. Fill the requirement's "Verified by" cell with the test you write.
3. The docs wiki: `openwiki_search` / `atlas_wiki` for the business rules of the feature (pricing, limits, permissions, states).
4. Callers and impact: `atlas_impact` shows how the code is used — test it the way callers use it, and the edge cases they pass.
5. The code: branches, guards, loops, error paths. Complexity (`atlas_design`) shows where most paths are.

## 3. Write the tests
- One behaviour per test; the name says the behaviour ("applies the discount before tax", not "test1").
- A doc comment above each test: what it checks and why it matters (the house doc standard; `atlas_guide "docs"`).
- Arrange, act, assert; at least one meaningful assertion on the result (not just "does not throw").
- Cover the business rules first, then the edges: empty / zero / max, invalid input, error paths, boundaries named in the docs.
- No network, clock or randomness without a fake; keep tests fast and independent.
- Do not change production code to make a test pass. If you find a bug, write the failing test, stop, and report it.

## Scenarios
When the developer picked scenarios (title, target, given / when / then), write one test per scenario, named after it, with a doc comment that restates the scenario. Keep to the target named; if the scenario turns out to be wrong (the docs or code say otherwise), say so instead of forcing a test.

## Running tests
Asked to run tests: decide which (what the changes affect via atlas_impact, a selection, or all), say why, run them with `atlas_run_tests`, and report each failure with the assertion, the likely cause and a suggested fix. Do not edit files unless asked.

## 4. Check
- Run them with `atlas_run_tests` (the files you wrote) and fix failures in the tests.
- `atlas_tests` again: the files you targeted are now tested.
- Finish with a short list: each test file, the behaviours it checks, and anything you could not test and why.

## After writing new code
When you added or changed behaviour, offer to add tests for it (unless the user already asked), following this guide.
