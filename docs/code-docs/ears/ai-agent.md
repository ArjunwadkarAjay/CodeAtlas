# EARS — AI Agent

pi coding agent: Plan and Auto modes, documentation tasks, cross-repo link suggestions.

EARS patterns: **Ubiquitous** "The system shall …"; **Event-driven** "When …"; **State-driven** "While …"; **Unwanted** "If … then …"; **Optional** "Where …". Code: `src/main/pi.ts`, `src/pi/extension.ts`, `src/renderer/js/ai.ts`, `skills/codeatlas`.

| ID | EARS type | Requirement | Verified by |
| --- | --- | --- | --- |
| AIA-001 | Ubiquitous | The system shall run pi in RPC mode with the Code Atlas extension, with provider, model and token passed only in the child environment. | pi.test: launch |
| AIA-002 | State-driven | While in Plan mode, the system shall give the agent read-only tools and no edit or shell tools. | pi.test: plan mode |
| AIA-003 | Event-driven | When the agent submits a proposal, the system shall validate it and draw it on the graph. | pi.test; e2e: AI |
| AIA-004 | State-driven | While in Auto mode, the system shall snapshot each file before its first change and show diffs afterwards. | pi.test: auto mode; e2e: AI |
| AIA-005 | Event-driven | When the user reverts one file or all, the system shall restore the snapshots and re-index. | pi.test; e2e: AI |
| AIA-006 | Event-driven | When the user asks to document findings, the system shall send them with the language's documentation conventions. | e2e: AI |
| AIA-007 | Event-driven | When the agent suggests cross-repo links, the system shall persist only the links the user accepts and draw them as `ai` edges. | openwiki.test: AI cross-repo links; e2e: OpenWiki |
| AIA-008 | Unwanted | If the provider fails, the system shall show the error in the AI tab. | e2e: AI |
| AIA-009 | Ubiquitous | The system shall never include the token in events, argv or logs. | pi.test |

Back to [terms](../terms.md) · flow: [app-flows/ai-agent.md](../app-flows/ai-agent.md)
