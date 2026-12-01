# Proposal format — `codeatlas.proposal/v1`

A **proposal** is how an AI agent (or a person) describes a change *before* it is
made, so a reviewer can see it on the code graph. It has two parts:

1. **`plan`** — a short design document: what, why, how, steps, risks, testing, rollout.
2. **`changes`** — the graph delta: nodes and edges to add, modify, remove or move.

JSON Schema: [`schema/proposal.schema.json`](../schema/proposal.schema.json) ·
Example: [`examples/proposal.json`](../examples/proposal.json)

## Node ids

| Thing | Id | Example |
|---|---|---|
| folder | repo-relative path | `web/lib` |
| file | repo-relative path | `web/lib/pricing.ts` |
| top-level symbol | `<file>::<name>` | `web/lib/pricing.ts::quote` |
| member | `<file>::<Type>.<member>` | `web/lib/cart.ts::Cart.add` |
| workspace repo | prefixed with the repo name | `storefront/lib/api.ts::fetchStock` |

Get exact ids from the app's inspector, from `codeatlas search <words>`, or from the MCP tool `codeatlas_search`.

## Plan document

```jsonc
"plan": {
  "summary": "Waive shipping when the discounted total reaches **$50**…",   // Markdown
  "motivation": "Why this is needed…",
  "approach": "How it works, end to end…",
  "steps": [ { "id": "s1", "title": "Pricing rule", "detail": "…", "changes": ["c1", "c2"] } ],
  "risks": ["…"], "testing": ["…"], "rollout": "…",
  "open_questions": ["…"], "out_of_scope": ["…"], "alternatives": ["…"]
}
```

The app renders it in the **Proposal ▸** panel; each step links to its changes.

## Changes

| op | required | effect on the graph |
|---|---|---|
| `add_node` | `node.id` (+ `kind`, `signature`, `doc`) | green box; missing parent files / folders are created |
| `modify_node` | `target`, `patch` | amber box; the inspector shows before / after signature |
| `remove_node` | `target` | red dashed box (and everything inside it); its edges turn red |
| `move_node` | `target`, `new_parent` | amber box under the new parent |
| `add_edge` | `edge.from`, `edge.to`, `edge.relation` | green edge |
| `remove_edge` | `edge.from`, `edge.to` (+ `relation`) | red dashed edge |

**The simple form.** `op` can also be written as `<verb>_<category>`: the verb is `add`, `update`,
`delete` or `move`, and the category is `node`, `edge`, a node kind (`file`, `folder`, `class`,
`function`, `method`, `component`, `type`, `test`, …) or a relation (`calls`, `imports`, `renders`,
`extends`, …). Code Atlas maps it to the ops above and fills `node.kind` / `edge.relation`:

| simple op | same as |
|---|---|
| `add_function` with `target: "a.ts::f"` | `add_node` with `node: { id: "a.ts::f", kind: "function" }` |
| `update_method` | `modify_node` |
| `delete_class` | `remove_node` |
| `move_file` | `move_node` |
| `add_calls` / `add_renders` | `add_edge` with that `relation` |
| `delete_imports` | `remove_edge` |

Changes are shown that way too: `+ add function qualifiesForFreeShipping`, `~ update function quote`,
`- delete method Cart.remove`, `+ add calls quote → qualifiesForFreeShipping`.

**Keep it compact.** A 1–2 sentence plan summary, step titles under 8 words, one-sentence
rationales and minimal diffs — reviewers read the change shapes, not prose. Longer summaries
(> 400 characters) and rationales (> 240) get a warning.

**Change first.** A proposal with `"status": "applied"` describes edits already made (Code Atlas
builds one from the assistant's changes when Settings ▸ Standards ▸ How changes are made is
*Change first*): added nodes that exist are drawn as added, deleted ones as removed ghosts.

Every change should carry a `seq`, a `rationale`, the `step` it belongs to, and — for every
change that changes code — its `code`, so **Apply** can write it without the AI:

| `code` | Applied as |
| --- | --- |
| `diff` (preferred) | a unified diff with `--- a/<path>` / `+++ b/<path>` headers and context lines; each hunk is placed by its context (at its line, else where the context matches) |
| `before` + `after` | `before` (copied exactly from the file) is replaced by `after`; indentation differences are tolerated |
| `after` on `add_node` | the new symbol is inserted into its file — inside its parent class when `node.parent` is a class, else at the end; a missing file is created |
| (none) on `remove_node` | the symbol's lines from the index are removed |

Code that no longer matches the file is a **conflict** (never guessed); a change without code is
left for the AI. Relations (`add_edge`, `remove_edge`) need no code.

Relations: `calls`, `renders`, `instantiates`, `injects`, `throws`, `extends`,
`implements`, `overrides`, `uses_type`, `reads`, `writes`, `uses`, `decorated_by`,
`imports`, `exports`, `depends_on`, `http_calls`, `messages`, `tested_by`.

## Review order (`seq`)

Each change may carry `seq`, a positive integer that sets the review order (1 = first).
Number changes the way a good code review reads: shared types and helpers first, then
the code that uses them, then call sites, then tests and clean-up. Changes without `seq`
follow the numbered ones in file order; duplicates keep file order (with a warning).
After loading, the reviewer steps through the changes in this order with **Alt+→ / Alt+←**
(or `]` / `[`), accepting (`A`) or rejecting (`X`) as they go.

## Review

Reviewers mark each change ✓ (accept) or ✕ (reject — it disappears from the merged
view), run **Impact of this proposal** (blast radius + affected tests) and
**Save reviewed proposal…**, which writes `review` on every change and sets
`status: "approved"` when all were accepted. **Export merged view (JSON)** writes
the index with the proposal applied.

## Checklist for agents

- Write against a fresh index (`codeatlas sync`) and put its revision in `base.index_rev`.
- Use existing ids for `target` / `edge.from` / `edge.to`; new ids for `add_node` (or `add_<kind>`).
- Prefer the simple op form (`add_function`, `update_method`, `delete_class`, `add_calls`) and keep the text short.
- Add `add_edge` changes for every new call / render / import, so the impact analysis is right.
- Include tests as `add_node` with `"kind": "test", "test": true`.
