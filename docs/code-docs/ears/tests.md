# EARS — Tests

The test suite at a glance and test by test: coverage, quality, tests per layer and module, and what each test checks.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/testsuite.ts`, `src/renderer/js/tests.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| TST-001 | Ubiquitous | The system shall read the test cases of every test file (test / it / describe in JS and TS, def test_ and Test classes in Python, func Test in Go, @Test / [Fact] methods in Java, Kotlin and C#, it / describe in Ruby, #[test] in Rust) with their line, the doc comment or docstring that describes them, and the number of assertions they make. | testsuite.test |
| TST-002 | Ubiquitous | The Tests view shall sum up line coverage (from the coverage report), the share of source files a test imports or calls, test cases, described test cases, test cases without assertions and the test-to-code line ratio, each with an ⓘ that says how to read it. | e2e: Tests view |
| TST-003 | Ubiquitous | The system shall show, per layer of design.yml and per module (top folder, one level deeper under src, services, packages…), how many source files are tested, the test cases that test them and their coverage, and list the untested files, most complex first. | testsuite.test: modules; e2e: Tests view |
| TST-004 | Event-driven | When the developer opens Test files, the system shall list each test file with its cases, what each checks (or that it has no description), its assertions and the source files it tests; the filter searches file names, test names and descriptions; clicking a case opens it at its line. | e2e: Tests view |
| TST-005 | Event-driven | When a source file is inspected, the Inspector shall list the test files that test it with their cases and descriptions; for a test file, its own cases. | e2e: Tests view |
| TST-006 | Event-driven | When the developer runs "Describe test cases with AI" (all, "Describe N with AI" on a test file, or "Describe with AI" on one test without a description), the system shall ask the assistant to add a doc comment above each undescribed case saying what it checks, without changing the test code. | — |

Back to [terms](../terms.md) · flow: [app-flows/tests.md](../app-flows/tests.md)
