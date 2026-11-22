# ADR 0002 — ast-grep replaces ast-index
**Status:** accepted
**Context:** ast-index gave symbols but had false-positive references, no rules, no rewrite and needed its own binary.
**Decision:** Index with ast-grep (napi + 18 language packages): YAML language packs extract facts, our resolver assigns confidence tiers, ast-grep rules and patterns cover findings, relations and rewrites.
**Consequences:** One engine for index, rules, patterns and the agent; more accurate references; packs are data (`rules/lang`); we own the resolver.
