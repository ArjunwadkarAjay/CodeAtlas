# EARS — Inspector & Impact

Explain a node (docs, relations, source, findings, wiki pages) and its blast radius with tests.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/renderer/js/sidebar.ts`, `src/shared/impact.ts`, `src/main/tests/runner.ts`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| INS-001 | Event-driven | When a node is selected, the system shall show its kind, location, signature, parsed docstring, relations in and out, ambiguous candidates and findings, and bring the Inspector forward. | e2e: Inspector |
| INS-002 | Event-driven | When the selected node's file is cited by an OpenWiki page, the system shall list those pages in a Wiki section. | openwiki.test: pages; e2e: Inspector |
| INS-003 | Event-driven | When the user runs impact analysis, the system shall list dependents by depth, affected files, risk and the tests to run, and paint heat on the graph. | graph.test: impact; e2e: Inspector |
| INS-004 | Optional | Where "follow ambiguous" is on, the system shall also follow ambiguous links and count them. | graph.test |
| INS-005 | Event-driven | When the user runs affected tests, the system shall plan commands from test paths and settings (never from proposal content) and stream output. | runtime.test; e2e: Inspector |
| INS-006 | Event-driven | When "View file" is used, the system shall open the file in the viewer with the symbol's lines highlighted. | e2e: Inspector |
| INS-007 | Event-driven | When impact was started from a proposal that is no longer active, the system shall clear its heat. | e2e: Proposals |
| INS-008 | Event-driven | When a folder, package or repository is selected or hovered, the system shall show its documentation summary and source, or "No documentation — click to add". | e2e: Folder docs |
| INS-009 | Ubiquitous | The Inspector shall open with a header card (kind and status tags, name, id, location link) and a toolbar: Impact analysis first, then drill in, show source, open file and open in editor as icons; sections shall be separated with uppercase labels and counts. | e2e: Inspector |
| INS-010 | Ubiquitous | The Inspector shall show a node's metrics as label / value rows, with the limit and a dot (amber when over it) for measures that have one, a note of how many are over, and the Halstead measures folded. | e2e: Design view |
| INS-011 | Ubiquitous | The Inspector shall show the findings under a node as a severity summary, one row of actions, and one row per rule (worst first, then most frequent) with its advice once and its places (location, symbol, the place's own detail, Fix / Fix preview / Add docs) folded when there is more than one. | e2e: Findings and docs rules; e2e: AI engines |
| INS-012 | Event-driven | When the pointer rests on (or keyboard focus reaches) an ⓘ next to a metric, score part, coupling letter, ISO 25010 row, design statistic, limit or rule group, the system shall show a short tooltip: what it is, then how to read its value (src/renderer/js/glossary.ts). | e2e: Design view |

Back to [terms](../terms.md) · flow: [app-flows/inspector-impact.md](../app-flows/inspector-impact.md)
