# Code search

Find code by its **structure**, not its text: `fetch($URL, $$$)` matches every call to fetch, however it is formatted.

- **Pattern** or **YAML rule** (for "inside", "has", "not"), with a language and a scope.
- **Replace every match**: the rewrite opens in VS Code's refactor preview; nothing changes until you apply it.
- **Try it on a snippet** and see its **syntax tree** while writing a rule.
- **Save as project rule** so its matches become findings for everyone.
