# Flow (AI SDLC)

**Flow** is the fifth view in the centre view bar (Graph · Canvas · Wheel · Districts · Flow, `Ctrl/Cmd+Shift+5`). It connects the features into one lifecycle for the change you are working on — with or without the assistant, with or without a proposal. The stages are drawn as a **loop**: a ring with arrows going round (green done, amber needs attention, blue in progress; the arrow into the AI's stage moves while it works), Commit closing back to Understand for the next change, and the loop's progress in the middle. Click a stage to see its evidence and actions beside the ring (or step with the arrows):

| Stage | Shows | Next action |
| --- | --- | --- |
| 1 Understand | the behaviour docs checklist and the docs wiki | Write behaviour docs · Update wiki |
| 2 Ask | describe the change; the assistant's questions | Start · Answer |
| 3 Plan | the proposal as a compact tree (+ new, - removed, ~ changed, → links) | Review · Propose with AI · Load proposal · plan / change first |
| 4 Implement | the files the chat (or you) changed | Apply (no AI) · Implement with AI · Show as proposal |
| 5 Test | what the changes affect | Run tests with AI |
| 6 Verify | standards and docs checks of the changes | Check standards · Check docs |
| 7 Document | behaviour docs and wiki pages citing the changed files; the AI context files | Update them |
| 8 Commit | working-tree changes | Source control |

**Ask first.** In Ask, describe the change. If something that changes the result is unclear, the assistant asks up to three short questions, each with the default it would pick; answer them (or say "use the defaults") and it goes on.

**Opens with chats.** When you start an AI chat the centre switches to Flow at the chat's stage (turn it off in Settings ▸ AI assistant ▸ *Show the Flow view when a chat starts*). If you switch away during a chat it stays away until the next one.

## Plan first or change first

Settings ▸ Standards ▸ *How changes are made* (or the picker in the Plan stage):

- **Plan first** (default) — the assistant proposes and **waits**; you review the proposal on the graph and in the Inspector, then Apply (no AI) or Implement with AI (the same chat goes on in Agent mode).
- **Plan, then implement** — the assistant proposes and implements it **without waiting**; you review the plan and the edits.
- **Change first** — the assistant edits; Code Atlas builds a proposal from the edits (one change per function, class or file: add, update, delete, new links) and you review it beside the diffs. **Show as proposal** in the AI tab does the same on demand.

## The chat follows the loop

While a chat works on a request, a **loop strip** sits at the top of the AI tab: the eight stages (✓ passed, the current one highlighted, amber with **Your turn** when it waits for you), **↻** back to the start, and one line saying where it is — *Plan — waiting for your review*, *Implement — 2 files changed*, *Verify — 1 finding against your standards*, *Commit — ready to commit*. The Flow view's middle shows the same. Click a stage on the strip to open it in the Flow view. New chats start in Propose (Agent for change first).

**Chat list.** Beside the conversation the AI tab lists your chats: **Needs you** (a plan to review, questions to answer, findings to fix or ignore, or an error), **Working** and **Recent**. Select one to open it. The AI tab and the top bar's AI button show how many other chats need you. Hide the list with the list button in the chat header (on a narrow panel it opens over the chat).

**Several chats.** Each chat keeps its own stage, edits and checks. When another chat works or waits for you, the strip says so (*1 other chat · 1 waiting for you* — click to switch), the chat picker marks a waiting chat **◆** and shows each chat's stage, and the Flow view lists the chats as chips. A plan from a chat you are not looking at never takes over the graph: it waits until you open that chat (with *Plan, then implement*, that chat implements it in the background).

## Reviewing a change

Step with the review bar arrows (`Alt+←` / `Alt+→`), **Review** in the Plan card, or a row of the Proposals view. Each step selects and highlights the change on the graph (both ends of a link) and shows it in the **Inspector**:

```
2 / 7   ~ update function quote
web/lib/pricing.ts · Pricing rule

~ export function quote(cart: Cart, discount?: Discount, shippingCents = 0)
-export function quote(cart: Cart, discount?: Discount) {
+export function quote(cart: Cart, discount?: Discount, shippingCents = 0) {

quote() now owns the shipping line so the UI gets one consistent breakdown
✓ Meets your standards
[◀]  [✓ Accept]  [✕ Reject]  [▶]
```

The compact views follow the idea of HumanLayer's *show-me* skill: code shapes and tree diffs instead of prose.
