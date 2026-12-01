# site/scripts

`gen.mjs` writes the generated reference pages from the repository: bundled rules (`rules/`),
the default design.yml and the CLI help (from the built app in `dist/`), and keyboard shortcuts
(parsed from the command registry in `src/renderer/js/app.ts`). Run it before `vitepress build`
(`npm run docs:build` does).
