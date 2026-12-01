# tests

| Folder | What it holds |
| --- | --- |
| `unit/` | node:test unit tests (`npm test`) |
| `e2e/` | Playwright Electron QA suite (`xvfb-run -a npm run test:e2e`, writes `e2e/report.md`) |
| `fixtures/` | A scripted fake LLM and sample index used by the tests |

E2E runs on a temporary copy of `examples/sample-project`; the example must stay unchanged.
