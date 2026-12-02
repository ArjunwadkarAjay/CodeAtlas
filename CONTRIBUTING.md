# Contributing to Code Atlas

Thanks for helping. Code Atlas is an Electron + TypeScript app; everything runs locally.

## Set up

```bash
npm install
npm start                      # build and launch (npm start -- path/to/repo)
```

## Before you open a pull request

```bash
npm run typecheck
npm test                       # unit tests (pi tests need CODEATLAS_PI=…/pi-coding-agent/dist/bundle/cli.js)
npm run rules:check            # every bundled rule flags its bad example and not its good one
xvfb-run -a npm run test:e2e   # end-to-end suite (Linux needs xvfb); writes tests/e2e/report.md
```

All of them must pass. `examples/sample-project` must stay unchanged by tests.

## How the code is organised

Read [`docs/code-docs/README.md`](docs/code-docs/README.md) first: domains and terms, the
requirements (EARS) and app flows per domain, the architecture, and the decisions (ADRs).
[`AGENTS.md`](AGENTS.md) has the short version, also for coding agents.

## Rules of the house

- A user-facing feature gets a command (palette + keybinding), an EARS row and an e2e check.
- Update `docs/code-docs/` with every change (EARS, app flows, terms, LLD; an ADR for an
  architectural decision).
- Every symbol, file and folder is documented following `skills/codeatlas-docs/`; run
  `npm run codeatlas -- docs-check` before committing.
- Never put an AI token in argv, logs, the renderer or a repository.
- Nothing is written into a user's repository except on an explicit user action.
- Child processes are spawned without a shell; test commands never come from AI content.
- A new bundled rule needs `examples.bad` and `examples.good`.

## Releasing

Push a tag `vX.Y.Z` that matches `package.json` on `main`: the Release workflow runs the tests, builds every
system and publishes the release. A system that could not build is marked *not built yet* and is added later
by *Release: add missing builds* (every 3 hours, or Actions ▸ Run workflow).

To add a system yourself, build it on that system and upload it (macOS shown; use `--win` / `--linux` elsewhere):

```bash
git fetch --tags && git checkout vX.Y.Z
npm ci && npm test && npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --arm64 --x64 --publish never
cd dist && shasum -a 256 *.dmg *.zip > SHA256SUMS-macOS.txt
gh release upload vX.Y.Z *.dmg *.zip *.blockmap latest*.yml SHA256SUMS-macOS.txt --clobber
```

Then run *Release: add missing builds* once: it merges the checksums into `SHA256SUMS.txt` and updates the
download table in the release notes.

## Reporting bugs and asking for features

Use the issue templates. For security problems, see [SECURITY.md](SECURITY.md).
