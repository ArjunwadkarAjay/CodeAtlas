# Documenting CSS

Covers: CSS (`.css`).

## Standard

- [Google HTML/CSS Style Guide](https://google.github.io/styleguide/htmlcssguide.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`/* … */` comment block at the top of the file and above each component or section; document CSS custom properties where they are defined (`:root`).

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First line of the comment. |
| Purpose / How | Following lines: which component or page it styles and the layout approach. |
| Inputs | `Custom properties:` the variables it reads (`--accent`, defaults). |
| Output | The classes it provides (`.card`, `.card--wide`). |
| Errors | Fallbacks (`@supports`, missing variable defaults). |
| Side effects | Global resets or `!important` use. |
| Example | `Usage:` markup snippet. |
| Other | Breakpoints, z-index scale. |

## Examples

Function:

```css
/* Card: a bordered panel with a title row and body.
 * Custom properties: --card-pad (16px), --accent (border colour).
 * Modifiers: .card--wide spans two columns. Used by the dashboard and settings pages.
 * Usage: <section class="card"><h3 class="card__title">…</h3>…</section> */
.card { padding: var(--card-pad, 16px); border: 1px solid var(--accent); }
```

Type / data:

```css
/* Spacing scale: --space-1 … --space-6 (4px steps). Use these instead of raw pixels. */
:root { --space-1: 4px; --space-2: 8px; }
```

File / module / package:

```css
/* dashboard.css — layout and cards for the dashboard page.
 * Depends on tokens.css (colours, spacing). Breakpoints: 720px (stack), 1200px (3 columns). */
```

## Checks

stylelint with `comment-*` rules; visual review. Code Atlas lists CSS files in the graph; comment style is by convention.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Explain why for hacks (browser bug, specificity fight), not what.
- Do not leave commented-out rules.
- Document custom property defaults where they are consumed.
