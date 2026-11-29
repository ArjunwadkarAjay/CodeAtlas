# App flow — Tests

Cockburn style, user-goal level. Short on purpose.

## Use case: See how well the code is tested, and what each test checks

- **Primary actor:** Developer
- **Scope:** Tests view, Inspector
- **Level:** User goal
- **Stakeholders and interests:** Developer wants to know where tests are thin, and what a test is for before changing it
- **Preconditions:** An indexed repository on disk
- **Trigger:** Developer clicks Tests (flask) in the activity bar

**Main success scenario**

1. The system reads the test files' cases (`testReport`, IPC `testsReport`) and shows the summary: coverage, files tested, cases, described, without assertions, test : code lines.
2. Overview lists what to look at and the most complex untested files.
3. By layer / By module show files tested, cases and coverage per group; a row opens its untested files.
4. Test files lists each file's cases with what each checks; the developer filters and clicks a case to open it.
5. Inspecting a source file shows the tests that test it; inspecting a test file shows its cases.

**Extensions**

- 1a. No coverage report: coverage shows — with how to add one (Settings ▸ Indexing).
- 3a. No layers in design.yml: By layer says to define them in Design ▸ Config.
- 4a. Cases without a description: "Describe test cases with AI" asks the assistant to add a doc comment above each, test code unchanged.

## Use case: Find, pick and add the tests that are missing

1. The developer opens Suggested: the system lists tests the repository is missing, grouped by where they come from (requirements, documented behaviour, the assistant, entry points, complex code, bug-prone code), each with its scenario, evidence and priority.
2. The developer describes a topic and clicks Suggest scenarios, or Suggest scenarios with AI: the assistant submits scenarios; those on code the index knows are listed, selected.
3. The developer picks scenarios (or skips some) and clicks Add selected tests: a chat writes one test per scenario, described, and runs them.
4. Run tests with AI (or ▶ Run on a file) checks them; failures are explained.

**Postconditions:** Nothing is written unless the developer asks the assistant to describe tests (reviewable, revertible edits).

**App logic:** `parseTestCases` (per language, comment above or docstring, assertions until the next case), `tested_by` edges rolled up to files for what each test file covers, `design.layerOf` for layers, `moduleOf` for modules, `fileMetrics.cov` for coverage. Renderer: `tests.ts` (view and Inspector section through `sidebar.testsHook`).

Requirements: [ears/tests.md](../ears/tests.md) · [terms](../terms.md)
