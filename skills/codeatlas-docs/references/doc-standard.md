# The Code Atlas doc standard

One template for every language. Each language file maps these parts onto its own tags.
Write only the parts that apply; never pad. Keep every part short.

| Part | What to say | Rules |
| --- | --- | --- |
| **Summary** | One line: what it does, in the imperative ("Reserve stock for an order line."). | Does not repeat the name or the parameter names. Ends with a period. |
| **Purpose** | Why it exists: the problem it solves, who calls it. | 1 sentence. Omit if the summary already says it. |
| **How** | How it works, in **1–3 lines**: the approach, algorithm or key steps. | Describe behaviour, not line-by-line code. Mention important invariants or ordering. |
| **Inputs** | Every parameter: meaning, type if the language does not state it, constraints, units, defaults, ownership. | One line each. Say what happens at the edges (empty, zero, null). |
| **Output** | What is returned or produced: meaning, type, special values (`null`, empty, sentinel). | One line. For procedures that return nothing, say what they change instead. |
| **Errors** | Each error or exception and **when** it happens. | Only errors callers can act on. |
| **Side effects** | I/O, network, files, database writes, mutation of arguments or globals, logging, randomness, time. | Say "none" only when a reader would doubt it (pure function). |
| **Performance / concurrency** | Complexity, blocking, thread-safety, idempotency. | Only when non-obvious or important. |
| **Example** | 1–3 runnable lines, self-contained. | Prefer the language's checked form (doctest, `Example` function, `[Fact]`). |
| **See also / deprecated / since** | Links to related symbols; `deprecated` with the replacement; version added. | Only when true. |

## By kind of thing

- **Function / method:** all of the above that apply.
- **Class / struct / interface / trait / type:** Summary, Purpose (what it models), How (key invariant or collaboration), main members or fields (one line each), thread-safety, example of construction.
- **Constant / field:** one line: meaning, unit, allowed range.
- **File / module / package:** Purpose, main public items, dependencies on other modules, how to use it. Put it in the language's file-level doc form.
- **Folder:** see `folder-readme.md`.
- **Tests:** a one-line intent is enough ("Rejects negative quantities.").

## Good and bad

- Bad: `Reserve stock.` / `Gets the user.` / `@param qty the qty`.
- Good: `Reserve stock for an order line. Holds qty units of sku until the hold expires so concurrent checkouts cannot oversell.`
- Do not document what the type system already says (`@param {string} name - a string`). Add the meaning.
- Do not describe an old implementation. If the code changed, the doc changes (see the sync rules in `SKILL.md`).
- Never invent behaviour. If you cannot tell what a function does from the code and its callers, say what you can verify.
