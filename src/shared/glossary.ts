/*
 * What each metric, score and rule label means, in short sentences: shown behind a small ⓘ in the app
 * (src/renderer/js/glossary.ts) and as tooltips in the IDE's Inspector, Design and Rules views. Host-neutral.
 *
 *   TIPS            key → [what it is, how to read it]
 *   METRIC_TIP      a metric's label → its TIPS key
 *   tipText(k, own) a measure's tooltip: what it is, how to read it, then this value's own note
 */
/** What a measure is, and how to read its value. */
export const TIPS: Record<string, [string, string]> = {
  // function metrics
  cyclomatic: ['How many paths run through the function. Each path needs its own test.', 'Lower is better. Up to 10 is easy to test; over 20 is hard.'],
  cognitive: ['How hard the code is to follow. Nested ifs and loops, and jumps in the flow, add points.', 'Lower is better. Up to 15 reads easily; over 25 is hard to follow.'],
  maintainability: ['A 0–100 score from size, complexity and vocabulary (Maintainability Index).', 'Higher is better. 20+ is good, 10–19 moderate, under 10 hard to maintain.'],
  crap: ['Change risk: complexity that the tests do not cover.', 'Lower is better. Over 30 is risky to change. Needs a coverage report.'],
  growth: ['How the running time grows with the input, estimated from loops (Big-O).', 'O(1) and O(n) are fine; O(n²) or worse can get slow on large inputs. It is a guess.'],
  nesting: ['The deepest level of ifs and loops inside each other.', 'Lower is better. Over 4 is hard to read.'],
  lines: ['Lines of code, without blank lines and comments.', 'Long functions (over 60 lines) usually do too much.'],
  coverage: ['The share of lines the tests run, from your coverage report.', 'Higher is better. — means no coverage report was found.'],
  halstead: ['Measures of size and difficulty from the operators and names used.', 'Higher volume and effort mean more to read; “estimated bugs” is a rough guess.'],
  params: ['How many parameters a function takes.', 'Over 5 is hard to call correctly; group them into an object.'],
  classMembers: ['Fields and methods in one class.', 'Over the limit, the class likely has several jobs.'],
  fileSymbols: ['Functions and types in one file.', 'Over the limit, the file likely has several jobs.'],
  fanOut: ['Other files one file depends on.', 'High means it breaks when any of them change.'],
  functionLines: ['Lines of one function.', 'Long functions usually do too much; split them.'],
  // file metrics
  'file-functions': ['Functions and methods in the file.', 'Many functions in one file can mean it has several jobs.'],
  'file-complexity': ['The cyclomatic complexity of all its functions added up.', 'A big number is fine for a big file; look at “Most complex” first.'],
  'file-maxcc': ['The cyclomatic complexity of the most complex function in the file.', 'Lower is better. Over the limit means that function needs splitting.'],
  comments: ['Comment lines as a share of all non-blank lines.', 'There is no right number; 10–30 % is common.'],
  copied: ['Lines that also appear (copied) elsewhere in the code.', 'Lower is better. A fix in one copy is easily missed in the other.'],
  // scores
  'code-health': ['A 0–100 score of the code: complexity, untested risky code, copies, maintainability and change risk.', 'Starts at 100; each part loses points. A is 90+, B 80+, C 70+, D 60+, E below 60.'],
  'arch-health': ['A 0–100 score of the structure: dependency cycles, layer rules, oversized parts and design smells.', 'Starts at 100; each part loses points. A is 90+, B 80+, C 70+, D 60+, E below 60.'],
  'part-complexity': ['Share of function code over the cognitive-complexity limit.', 'The bar is points lost; all 25 are lost at 25 % of the code.'],
  'part-coverage': ['Share of measured functions with a CRAP score over the limit.', 'The bar is points lost; needs a coverage report to count.'],
  'part-duplication': ['Share of code lines that are copies of other code.', 'The bar is points lost; all 20 are lost at 20 % copied.'],
  'part-maintainability': ['Share of function code with a Maintainability Index under 20.', 'The bar is points lost; all 15 are lost at 25 % of the code.'],
  'part-hotspots': ['Complex files that change often (git history of the last 12 months).', 'The bar is points lost: 3 per such file. These are where bugs land.'],
  'part-cycles': ['Files or folders that depend on each other in a loop.', 'The bar is points lost. Any cycle makes parts hard to change on their own.'],
  'part-layers': ['Dependencies that break the layer rules in design.yml.', 'The bar is points lost. 0 when no layers are defined.'],
  'part-smells': ['Design smells found by the rules: large classes, long parameter lists and the like.', 'The bar is points lost.'],
  iso25010: ['The same numbers grouped as in the ISO/IEC 25010 quality standard.', 'The bar is the share of points kept: higher is better.'],
  analysability: ['How easily you can find a bug or see what a change affects.', 'Higher is better. Lowered by complex and hard-to-maintain code.'],
  modifiability: ['How safely code can be changed without adding bugs.', 'Higher is better. Lowered by busy, complex files and oversized parts.'],
  testability: ['How easily code can be tested.', 'Higher is better. Needs a coverage report to be measured.'],
  modularity: ['How well a change stays inside one part.', 'Higher is better. Lowered by dependency cycles and broken layers.'],
  reusability: ['How easily parts can be used elsewhere.', 'Higher is better. Lowered by copied code and design smells.'],
  // design facts
  ca: ['Afferent coupling: how many outside parts depend on this one.', 'High means many others break if this changes: keep it stable.'],
  ce: ['Efferent coupling: how many outside parts this one depends on.', 'High means it breaks when any of those change.'],
  instability: ['I = Ce / (Ca + Ce), from 0 to 1.', '0 is stable (others depend on it); 1 is unstable (it depends on others).'],
  abstractness: ['A: the share of interfaces and abstract types in it, from 0 to 1.', 'Stable parts should be abstract; unstable parts concrete.'],
  distance: ['D: how far it is from the balance of abstractness and stability, from 0 to 1.', 'Lower is better. Near 1 is either rigid or useless.'],
  hotspots: ['Functions, classes and files over the size limits in design.yml.', 'Each one is a candidate to split up.'],
  patterns: ['Design patterns recognised from the structure (factory, facade…).', '“likely” means the structure fits but is not certain.'],
  'layer-violations': ['Dependencies that go the wrong way between your layers.', 'Should be 0. Define layers in Config first.'],
  cycles: ['Groups of files or folders that depend on each other in a loop.', 'Should be 0. Break the loop by moving or inverting one dependency.'],
  // tests
  'test-coverage': ['The share of code lines your tests run, from the coverage report.', 'Higher is better; 70–80 % is a common goal. — means no report: set one in Settings ▸ Indexing.'],
  'tested-files': ['Source files that at least one test imports or calls (or that have coverage).', 'Higher is better. A file no test touches can break unnoticed.'],
  'test-cases': ['Test cases found in the test files (test / it, def test_, func Test, @Test…).', 'More is not always better: look at what each one checks.'],
  'test-docs': ['Test cases with a description: a doc comment or docstring saying what behaviour it checks.', 'Higher is better. The description is what you read when a test fails.'],
  'no-assert': ['Test cases that call no assertion (assert, expect, t.Error…).', 'Should be 0: such a test passes whatever the code does.'],
  'test-ratio': ['Lines of test code per line of source code.', 'Around 0.5–1.5 is common; much lower usually means thin tests.'],
  // rules
  'rule-project': ['Rules written for this repository (codeatlas/rules/).', 'They replace a bundled rule with the same id.'],
  'rule-bundled': ['Rules that ship with Code Atlas: docs, design smells, links, and standards packs you turned on.', 'Turn one off or change its severity for this repository.'],
  'rule-analysis': ['Checks computed from the whole code graph: health limits, layers, cycles, dead code.', 'Their limits are in design.yml.'],
  'rule-other': ['Findings imported from other tools (SARIF reports).', 'Change them in the tool that produced them.'],
  'rule-suggested': ['Rules and limits discovered for this codebase, each with its evidence.', 'Nothing changes until you adopt one.'],
  severity: ['error: must fix · warning: should fix · info: worth a look · hint: style.', 'Change a rule’s severity for this repository from its menu.'],
  noise: ['The share of a rule’s findings marked “not useful” or “false positive”.', 'Over 10 % the rule is noisy: tighten it, or keep it for new code only.'],
  'false-positive': ['A finding the rule got wrong: the code is fine.', 'Hidden from now on, and counted against the rule so it can be improved.'],
};

/** A metric's label (as the Inspector shows it) → its TIPS key. */
export const METRIC_TIP: Record<string, string> = { Cyclomatic: 'cyclomatic', Cognitive: 'cognitive', Maintainability: 'maintainability', CRAP: 'crap', Growth: 'growth', Nesting: 'nesting', Lines: 'lines', Coverage: 'coverage', Functions: 'file-functions', Complexity: 'file-complexity', 'Most complex': 'file-maxcc', Comments: 'comments', Copied: 'copied' };

/** A measure's tooltip: what it is and how to read it (glossary), then this value's own note. */
export const tipText = (key: string | undefined, own: string): string => { const t = key ? TIPS[key] : null; return t ? `${t[0]}\n${t[1]}\n${own}` : own; };
