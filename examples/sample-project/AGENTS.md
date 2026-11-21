# Agent notes

Shopfront sample: a Next.js-style web app (`web/`), a Python inventory
service and a Go shipping service (`services/`).

- Code graph and structural search: `codeatlas search "<words>"`, `codeatlas read <id>`,
  `codeatlas impact <id>`, `codeatlas grep '<ast-grep pattern>' --lang ts`, or the
  `codeatlas mcp` tools.
- Project rules live in `codeatlas/rules/` (ast-grep YAML); `codeatlas scan` lists findings,
  including missing docstrings (`--category docs`).
- Repository wiki: generate it with OpenWiki (`openwiki --init`, then `openwiki --update`).
- Propose larger changes as a `codeatlas.proposal/v1` JSON file so they can be reviewed on the graph.
