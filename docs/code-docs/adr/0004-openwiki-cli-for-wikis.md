# ADR 0004 — Use the OpenWiki CLI for wikis and workspaces
**Status:** accepted (supersedes our own wiki generator and registry)
**Context:** We first generated wikis and kept a workspace registry ourselves; OpenWiki does this with an agent and a defined registry and MCP.
**Decision:** Run the real `openwiki` CLI (terminal tabs, env injection) and read its registry; Code Atlas only builds merged code graphs and maps wiki pages to files.
**Consequences:** No duplicated wiki logic; needs Node ≥ 22.22 and a model key; we depend on OpenWiki's registry format (version 1).
