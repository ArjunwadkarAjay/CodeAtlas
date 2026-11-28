# Security pack

Off by default. Enable it per project in `codeatlas/rules.yml`:

```yaml
enable: [security]
```

or adopt it from **Findings ▸ Rules ▸ Suggested**. 172 rules for 15 languages, from [ast-grep-essentials](https://github.com/coderabbitai/ast-grep-essentials) (Apache-2.0, commit `73120109bf45`), each tagged with its CWE ids and OWASP Top 10:2025 category and checked against its own examples. Regenerate with `node scripts/vendor-rules.mjs <checkout>`.
