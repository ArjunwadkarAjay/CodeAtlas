# Documenting SQL

Covers: SQL (`.sql`).

## Standard

- [PostgreSQL COMMENT ON](https://www.postgresql.org/docs/current/sql-comment.html)
- [MySQL column and table COMMENT](https://dev.mysql.com/doc/refman/8.0/en/create-table.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

SQL has no doc-comment standard. Use a `--` or `/* */` header block above each view, function, procedure or migration, and store schema docs in the database with `COMMENT ON` (PostgreSQL) or a `COMMENT` clause (MySQL).

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | First comment line. |
| Purpose / How | Following lines: the query shape in 1–3 lines. |
| Inputs | `-- Params:` list for functions/procedures, or the bind variables a migration expects. |
| Output | `-- Returns:` columns and meaning. |
| Errors | `-- Raises:` conditions. |
| Side effects | `-- Writes:` tables touched; locks; idempotence. |
| Example | `-- Example: SELECT …`. |
| Other | `COMMENT ON TABLE/COLUMN … IS '…'`. |

## Examples

Function:

```sql
-- Reserve stock for an order line.
--
-- Holds qty units of sku until the hold expires so concurrent checkouts cannot oversell.
-- Locks the stock row, checks free units, then inserts a hold with an expiry.
--
-- Params:  p_sku text, p_qty int (> 0)
-- Returns: hold id (uuid), or NULL when there is not enough free stock
-- Raises:  invalid_parameter_value if p_qty <= 0
-- Writes:  holds (one row); takes a row lock on stock
-- Example: SELECT reserve('AB-1042', 2);
CREATE FUNCTION reserve(p_sku text, p_qty int) RETURNS uuid AS $$ ... $$ LANGUAGE plpgsql;
```

Type / data:

```sql
CREATE TABLE holds (id uuid PRIMARY KEY, sku text NOT NULL, qty int NOT NULL, expires_at timestamptz NOT NULL);
COMMENT ON TABLE holds IS 'Time-limited claims on stock, one per order line; created by reserve(), deleted when released or expired.';
COMMENT ON COLUMN holds.expires_at IS 'After this instant the hold no longer counts against free stock.';
```

File / module / package:

```sql
-- 0042_add_holds.sql
-- Adds the holds table and reserve() function for checkout stock holds.
-- Reversible: see 0042_add_holds.down.sql. Safe to run on a live database (no table rewrite).
```

## Checks

sqlfluff (`CP` and custom rules), schema lint in CI; check `\d+ table` shows comments. Code Atlas uses the generic documentation finding (`docs-missing`).

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- Keep docs in the database (`COMMENT ON`) so they travel with the schema.
- Say which tables a statement writes and any locking.
- Migrations: state reversibility.
