# Documenting Python

Covers: Python (`.py`, `.pyi`).

## Standard

- [PEP 257 — Docstring Conventions](https://peps.python.org/pep-0257/)
- [Google Python Style Guide, comments and docstrings](https://google.github.io/styleguide/pyguide.html#38-comments-and-docstrings)
- [NumPy docstring guide (alternative)](https://numpydoc.readthedocs.io/en/latest/format.html)

Follow the project's existing style if it already differs from the default below, and keep one style per file.

## Where it goes

A triple-quoted string as the **first statement inside** the function, class or module (not above it). Use Google style unless the project already uses NumPy or reST. Module docstring at the very top of the file (after the shebang and encoding line). Package docstring in `__init__.py`.

## Template mapping

| Part (see `../doc-standard.md`) | How in this language |
| --- | --- |
| Summary | One line, imperative, ending with a period, on the first line after `"""`. |
| Purpose / How | A blank line, then 1–3 lines of prose. |
| Inputs | `Args:` section, `name (type): description` (type optional when annotated). |
| Output | `Returns:` (or `Yields:`). |
| Errors | `Raises:` `ErrorType: when …`. |
| Side effects | State in the prose or a `Note:` section. |
| Example | `Example:` section with a doctest (`>>> …`). |
| Other | `Attributes:` for classes; `Deprecated:`. |

## Examples

Function:

```python
def reserve(sku: str, qty: int) -> str | None:
    """Reserve stock for an order line.

    Holds ``qty`` units of ``sku`` until the hold expires so concurrent checkouts
    cannot oversell. Checks free stock first, then records the hold with an expiry.

    Args:
        sku: Product identifier, e.g. ``"AB-1042"``.
        qty: Units to hold; a positive integer.

    Returns:
        The hold id, or ``None`` when there is not enough free stock.

    Raises:
        ValueError: If ``qty`` is not positive.

    Note:
        Writes one row to ``holds``; calling it twice holds twice.

    Example:
        >>> reserve("AB-1042", 2)  # doctest: +SKIP
        'h_91f'
    """
```

Type / data:

```python
class Hold:
    """A time-limited claim on stock for one order line.

    Created by :func:`reserve`; released by :func:`release` or when ``expires_at`` passes.

    Attributes:
        id: Unique hold id.
        expires_at: Epoch seconds after which the hold no longer counts.
    """
```

File / module / package:

```python
"""Stock holds for checkout.

Creates, releases and expires holds against the inventory service; used by the cart
and checkout views. Depends on ``inventory.client`` for HTTP calls.
"""
```

## Checks

`pydocstyle` / `ruff` rules `D` (use `convention = "google"`), `interrogate` for coverage, `python -m doctest`. Code Atlas rule ids: `docs-py-definition`, `docs-py-module`.

Then run `atlas_doc_check` and `atlas_findings category=docs` and fix what they report.

## Pitfalls

- A comment above `def` is not a docstring; Python tools ignore it.
- Raw strings (`r"""`) when the text contains backslashes.
- Keep the summary on one line: tools truncate at the first line.
- Private helpers (`_name`) may use a one-line docstring.
