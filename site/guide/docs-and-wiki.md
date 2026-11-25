# Docs and the docs wiki

Code Atlas treats documentation in two layers.

**Inline docs** live in the code: docstrings and doc comments in each language's own format,
file headers, and a README (or the language's package doc) per folder. The docs rules flag what
is missing; **Docs ▸ Code documentation** shows coverage per level and **Add inline docs to
everything** has the assistant write them in one go — folders, then files, then symbols — with
a diff and revert for every file. **Check docs for my changes** tells you which changed symbols
need a doc update and which changes were only formatting.

**The docs wiki** is a set of pages generated from the code and those docs (OpenWiki format, in
`openwiki/`). Generate and update run on your AI engine through OpenWiki's own tools; **Ask the
wiki** searches the pages and checks the answer against the code. When a page cites files that
changed after it was written, the Docs wiki section says so and offers **Update wiki**.

<!--@include: ../../docs/WIKI_AND_AGENTS.md{2,}-->
