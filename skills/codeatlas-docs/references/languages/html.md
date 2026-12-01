# Documenting HTML

Covers: HTML (`.html`, `.htm`, `.vue`, `.svelte`).

## Standard

- [Google HTML/CSS Style Guide](https://google.github.io/styleguide/htmlcssguide.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

Templates and components: a comment block at the top of the file (`<!-- … -->`), and a short comment above each non-obvious section or slot. For Vue/Svelte, document props and events in the script block with the language docs (TSDoc) and describe the component at the top of the file.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First line of the header comment. |
| Purpose / How | Following lines: what it renders and where it is used. |
| Inputs | `Props:` / `Slots:` / `Attributes:` list. |
| Output | `Events:` or the rendered structure. |
| Errors | Fallbacks and empty states. |
| Side effects | Network calls, global listeners. |
| Example | `Usage:` snippet. |
| Other | Accessibility notes (roles, labels). |

## Examples

Function:

```html
<!--
  Cart summary: line items, totals and the checkout button.
  Used by the cart page; renders server data passed as `cart` and emits nothing.
  Props: cart (Cart). Slots: footer (extra actions). A11y: totals are in a live region.
  Usage: <cart-summary :cart="cart"><template #footer>…</template></cart-summary>
-->
```

Type / data:

```html
<!-- Empty state: shown when cart.items is empty; hides the totals and checkout button. -->
```

File / module / package:

```html
<!--
  checkout.html — the checkout page shell: header, cart summary, payment form.
  Scripts: /js/checkout.js (form validation). Depends on /css/checkout.css.
-->
```

## Checks

HTML validators (`html-validate`), a11y linters (`axe`); code review. Code Atlas uses the generic documentation finding for HTML only when a grammar rule exists (otherwise the file is shown undocumented).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Do not put secrets or TODO noise in comments served to browsers.
- Conditional comments are obsolete.
- Keep prop docs next to the component code in Vue/Svelte.
