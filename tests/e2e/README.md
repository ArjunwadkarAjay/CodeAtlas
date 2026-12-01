# tests/e2e

End-to-end QA of the app, one spec per feature, sharing one launched Electron instance.

| File | What it does |
| --- | --- |
| `harness.ts` | Launches the app against a temp git copy of the sample project; helpers for steps, screenshots and the palette |
| `app.e2e.ts` | The specs (launch, indexing, graph, inspector, findings, patterns, proposals, docs, AI, terminal, layout) |

Run with `CODEATLAS_PI=…/pi-coding-agent/dist/bundle/cli.js xvfb-run -a npm run test:e2e`; results go to `report.md` and `screenshots/`.
