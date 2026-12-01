# Documenting YAML

Covers: YAML (`.yml`, `.yaml`).

## Standard

- [YAML comments (spec §6.6)](https://yaml.org/spec/1.2.2/#66-comments)
- [OpenAPI `description` fields](https://spec.openapis.org/oas/latest.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

`#` comments above the key or block they describe, plus a header comment at the top of the file. Schema-backed formats (OpenAPI, Kubernetes, CI) also carry `description`/`name` fields: fill them.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First header line. |
| Purpose / How | Following lines: what reads the file and the structure in 1–3 lines. |
| Inputs | Above each key: meaning, units, allowed values, default. |
| Output | What the document configures or produces. |
| Errors | What happens when a value is missing or invalid. |
| Side effects | Deploy, restart or cache effects. |
| Example | A commented sample value. |
| Other | `# TODO(owner):` with a reason and date. |

## Examples

Function:

```yaml
# Reserve job: expires stale stock holds.
# Runs every 5 minutes (cron) and deletes holds past their expiry; safe to run twice.
name: expire-holds
on:
  schedule:
    - cron: "*/5 * * * *"   # every 5 minutes, UTC
jobs:
  expire:
    runs-on: ubuntu-latest  # needs network access to the inventory API
```

Type / data:

```yaml
# holdMinutes: how long a hold lasts, in minutes (1–60, default 15).
holdMinutes: 15
```

File / module / package:

```yaml
# docker-compose.yml — local development stack: web, inventory service and database.
# Start with `docker compose up`; ports 3000 (web) and 8080 (inventory) are published.
```

## Checks

`yamllint` (comments-indentation), schema validation (`kubeconform`, `actionlint`). Code Atlas lists YAML files in the graph without a grammar rule.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Comments are lost when a tool rewrites the file: keep important docs in a README too.
- Document units and defaults for every non-obvious key.
- Do not commit secrets in comments.
