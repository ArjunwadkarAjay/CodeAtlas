# site — the Code Atlas documentation site

A [VitePress](https://vitepress.dev) site, published to GitHub Pages by
`.github/workflows/pages.yml` at <https://arjunwadkarajay.github.io/CodeAtlas/>.

| Path | What it is |
| --- | --- |
| `.vitepress/config.mts` | Site config: base path, navigation, sidebar, local search |
| `index.md` | Home page |
| `guide/` | Feature guides; several include the repository's `docs/*.md` so they are written once |
| `reference/` | Reference pages; `rules`, `design-yml`, `shortcuts` and `cli` are generated |
| `scripts/gen.mjs` | Generates the reference pages from `rules/`, the built app and the command registry |
| `public/` | Static files (logo) |

```bash
npm run build          # at the repository root first (CLI and design defaults feed the reference)
cd site
npm install
npm run docs:dev       # http://localhost:5173/CodeAtlas/
npm run docs:build     # site/.vitepress/dist
```
