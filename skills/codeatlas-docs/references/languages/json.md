# Documenting JSON and JSONC

Covers: JSON (`.json`), JSON with comments (`.jsonc`, `tsconfig.json`).

## Standard

- [JSON Schema annotations (`title`, `description`, `examples`)](https://json-schema.org/understanding-json-schema/reference/annotations)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

Plain JSON has **no comments**. Document it in a schema (`description`), in a sibling README, or by comments where the format allows JSONC (`//` and `/* */`, e.g. `tsconfig.json`, VS Code settings). Never add comments to files parsed as strict JSON.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | Schema `title` or the first line of the JSONC header comment. |
| Purpose / How | Schema `description`; README paragraph. |
| Inputs | Schema `properties.<name>.description` for each field (type, units, allowed values). |
| Output | What reads this file and what it controls. |
| Errors | What happens on invalid or missing values (defaults, startup failure). |
| Side effects | Cache or restart requirements. |
| Example | Schema `examples`. |
| Other | `deprecated: true` in the schema. |

## Examples

Function:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Stock settings",
  "description": "Configuration for stock holds, read at service start.",
  "type": "object",
  "properties": {
    "holdMinutes": {
      "type": "integer", "minimum": 1, "default": 15,
      "description": "How long a hold lasts before it expires, in minutes."
    }
  }
}
```

Type / data:

```json
// tsconfig.json (JSONC): comments are allowed
{
  // Strict checks on: new code must compile without `any` leaks.
  "compilerOptions": { "strict": true }
}
```

File / module / package:

```json
// package.json cannot hold comments: describe scripts in the README
// ("npm test runs unit tests; npm run build compiles to dist/").
```

## Checks

Validate with the schema (`ajv`); ensure JSONC files are only read by tools that allow comments. Code Atlas lists JSON files in the graph without a grammar rule.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Do not put `//` in `package.json` or API payloads.
- Use `description` text that states units and limits.
- Keep the schema next to the file (`$schema`).
