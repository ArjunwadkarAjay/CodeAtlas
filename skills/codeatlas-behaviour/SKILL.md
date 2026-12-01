---
name: codeatlas-behaviour
description: Write and keep the project's behaviour documentation in the docs wiki (openwiki/behaviour/) — business logic, terms (domains and cross-repo terms), C4 level 1 and level 2 diagrams, EARS requirements per domain and Cockburn-style app flows per domain. Use when generating or updating the wiki, before changing behaviour (to read the business context) and after changing behaviour (to update it).
---

# Behaviour docs

The behaviour docs say **what the system does and why**, in the domain's words, for people and for AI assistants. They live in the docs wiki next to the generated pages:

```
openwiki/
  INSTRUCTIONS.md          the wiki brief (user-owned; asks for this structure)
  behaviour/
    README.md              index: one line per file below
    business/<domain>.md   business rules, invariants, calculations, policies
    terms.md               Domains table + Terms (cross-repo) table
    c4-context.md          C4 level 1: system context diagram + note
    c4-containers.md       C4 level 2: containers diagram + note
    ears/<domain>.md       requirements (EARS), one file per domain
    app-flows/<domain>.md  use cases (Cockburn), one file per domain
```

Domain file names are short kebab-case (`checkout.md`, `inventory.md`), the same in `business/`, `ears/` and `app-flows/`, and every domain is a row of the Domains table.

## Before you write
- Find the domains: top-level folders and services, packages, route groups, modules (`atlas_search`, `atlas_design` layers, the folder READMEs). A domain is a business capability (Checkout, Inventory, Billing), not a technical layer.
- Read the code's own docs first (`atlas_read` returns docstrings and folder READMEs), then the code. Trust the code; note mismatches.
- Cite files. Every rule, requirement and flow step that the code implements names its file or symbol (`web/lib/pricing.ts::quote`). In a workspace, prefix the repository (`shop-web:web/lib/pricing.ts`).

## business/<domain>.md
```markdown
# <Domain> — business logic

<2–3 sentences: what this capability is for and who relies on it.>

## Rules
| Rule | Detail | Where in code |
| --- | --- | --- |
| Free shipping | Orders of $50.00 or more after discounts ship free. | `web/lib/pricing.ts::shippingFor` |

## Invariants
- An order's total is never negative (`web/lib/pricing.ts::quote`).

## Calculations
- Total = subtotal − discounts + tax + shipping; tax is on the discounted subtotal.

## Edge cases and policies
- Coupons do not stack; the larger one applies.
```
Short and factual: this is the context an assistant reads before changing the code.

## terms.md
Two tables, in this order.
```markdown
# Terms

## Domains
| Domain | Purpose | Main folders / services | Owner |
| --- | --- | --- | --- |
| Checkout | Turns a cart into a paid order | `web/app/checkout`, `services/payments` | — |

## Terms (cross-repo)
| Term | Meaning | Domain | Where in code |
| --- | --- | --- | --- |
| Quote | The priced cart before payment | Checkout | `web/lib/pricing.ts::quote` |
```
The terms table explains the words the codebase uses (types, statuses, abbreviations), across every repository of a workspace.

## c4-context.md (level 1) and c4-containers.md (level 2)
A Mermaid **`flowchart`** (it renders everywhere; do not use the experimental `C4Context` syntax or HTML labels) and a 3–5 line note under it.
````markdown
# System context (C4 level 1)

```mermaid
flowchart LR
  shopper(["Shopper (person)"]) -- "browses, orders" --> shop["Shop (software system)"]
  shop -- "charges cards, HTTPS" --> psp["Payment provider (external system)"]
```

**Note:** who uses the system, what it depends on, and what crosses the boundary.
````
- Level 1: people, this system as one box, external systems, labelled relations.
- Level 2: the containers inside the system (web app, API, services, workers, databases, queues) with technology and protocol on each relation; name the domain each container serves and link to `terms.md`.

## ears/<domain>.md
One table per domain; each row is one testable requirement in an EARS pattern.
```markdown
# Checkout — requirements

| ID | Pattern | Requirement | Verified by |
| --- | --- | --- | --- |
| CHK-001 | Event-driven | When the shopper confirms the cart, the system shall reserve the stock of every line. | `tests/checkout.test.ts` |
| CHK-002 | Unwanted | If the payment is declined, then the system shall release the reserved stock. | — |
```
Patterns: **Ubiquitous** (The system shall …), **Event-driven** (When …, the system shall …), **State-driven** (While …, the system shall …), **Unwanted** (If …, then the system shall …), **Optional** (Where …, the system shall …). IDs are `<DOMAIN CODE>-NNN` and never reused. "Verified by" names the test, or `—` when nothing verifies it yet (Code Atlas lists those as tests to write).

## app-flows/<domain>.md
One section per user goal, Cockburn fully dressed.
```markdown
# Checkout — app flows

## Place an order
- **Primary actor:** Shopper
- **Scope:** Shop (web app and payments service) · **Level:** user goal
- **Stakeholders and interests:** Shopper — pays the right amount once; Business — no oversold stock.
- **Screen / entry point:** Cart page → "Checkout" button (`web/app/checkout/page.tsx`)
- **Preconditions:** the cart has at least one line.
- **Trigger:** the shopper presses Checkout.

**Main success scenario**
1. The system shows the quote (subtotal, discounts, tax, shipping).
2. The shopper enters payment details and confirms.
3. The system reserves the stock and charges the card.
4. The system shows the order confirmation.

**Extensions**
- 3a. The card is declined: the system releases the stock and shows the reason; back to step 2.

**Postconditions:** an order exists with status Paid; stock is reduced.

**App logic:** `web/lib/pricing.ts::quote`, `services/payments/charge.go::Charge` · requirements CHK-001, CHK-002
```

## Keeping them in sync
- Before changing behaviour: read the domain's `business/`, `ears/` and `app-flows/` files and the terms.
- After changing behaviour, in the same change: update the rules, requirements (new row, changed text, Verified by) and flow steps; add new terms; update the C4 diagrams when a container or external system changes.
- Never delete a requirement ID; mark it `Withdrawn` in the requirement text instead.
- `codeatlas behaviour-check` lists what is missing or incomplete.
