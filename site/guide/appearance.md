# Appearance and languages

Open **Settings ▸ Appearance** (or the palette: *Appearance: …*, *Change Display Language…*). Every change applies at once.

## Theme, accent and density

- **Theme:** Light, Dark, or **System** (follows your operating system as it changes). `Mod+Shift+L` toggles light and dark.
- **Accent colour:** Graphite (the default: a neutral near-black, near-white in dark, with blue focus rings and links), Blue, Teal, Green, Orange, Rose, Indigo, or any custom colour. The accent marks only primary buttons, the selection, focus and links. A custom colour is adjusted until it reads well on the panels, and its text colour is picked for contrast.
- **Density:** Comfortable or Compact (more rows on screen).

## Colour schemes for the graph and proposals

Import a `codeatlas-theme.json` file to recolour node kinds, relations, the proposal colours (added, removed, modified), severities and impact. **Export current…** writes the colours in use as a starting file. Schemes are kept in Code Atlas's user data folder, never in your repository.

```json
{
  "version": 1,
  "name": "Ocean",
  "base": "any",
  "accent": "#0f766e",
  "kinds": { "class": "#2563eb", "function": "#059669", "dir": "#64748b" },
  "relations": { "calls": "#2563eb", "imports": "#94a3b8" },
  "proposal": { "added": "#16a34a", "removed": "#dc2626", "modified": "#d97706",
                "addedBg": "#e5f5ea", "removedBg": "#fce8e8", "modifiedBg": "#fbf1de" },
  "severity": { "error": "#dc2626", "warning": "#d97706", "info": "#2563eb", "hint": "#8a8c93", "docs": "#0e8a8c" },
  "impact": { "seed": "#2563eb", "1": "#e0534a", "2": "#ec8a3a", "3": "#efbe4c" },
  "tokens": { "--panel": "#fafafa" }
}
```

Rules: `version` 1; `name` of letters, digits, spaces, dots, dashes or underscores; `base` is `light`, `dark` or `any` (a scheme for one theme does nothing in the other); every value is a hex colour; `kinds` and `relations` take any kind or relation name; `tokens` accepts only `--bg`, `--panel`, `--panel-2`, `--canvas`, `--text`, `--muted`, `--faint`, `--line`, `--line-strong`, `--box`, `--box-border`, `--box-text`, `--chip` and `--code-bg`. Files over 64 KB or with unknown keys are refused with the reason.

## Display language

English, 简体中文, Español, हिन्दी, العربية, Français, Português (Brasil), Русский, 日本語, Deutsch, 한국어, Bahasa Indonesia and Türkçe — or **System** (your OS language, or the nearest one). Menus, views, commands and settings switch without a restart; commands stay searchable in English too. Arabic lays the window out right to left; code, paths, the editor, the terminal and the graph stay left to right. The assistant replies in your language, while code, docstrings, commit messages and repository docs keep the repository's own language.

The translations are machine-made and welcome corrections: each language is one JSON file in `src/renderer/i18n/` mapping the English text to the translation. `npm run i18n:check` checks that every core string is translated with the same `{placeholders}`; `node scripts/i18n-check.mjs --missing es` lists what a language does not translate yet. Untranslated text shows in English.
