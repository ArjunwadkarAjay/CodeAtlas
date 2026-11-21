---
type: "services"
title: "Services and cross-project links"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:18:25.708Z"
status: "current"
sources:
  - "repo://services/inventory"
  - "repo://services/shipping"
  - "repo://web"
---
# Services and cross-project links

| Project | Kind | Language | Package | Revision |
|---|---|---|---|---|
| `services/inventory` | package | Python | inventory | 9c7c8f5+dirty |
| `services/shipping` | package | Go | example.com/shipping | 9c7c8f5+dirty |
| `web` | package | Web (TypeScript/JavaScript) | shopfront-web | 9c7c8f5+dirty |

## HTTP calls

| From | To | Route | Confidence |
|---|---|---|---|
| [fetchStock](./code/web/lib.md#function-fetchstock) | [get_stock](./code/services/inventory/inventory.md#function-get_stock) | `GET /stock/{}` | typed |
| [fetchShippingRate](./code/web/lib.md#function-fetchshippingrate) | [RatesHandler](./code/services/shipping.md#function-rateshandler) | `POST /rates` | unique |

## Messages (topics / queues)

| From | To | Topic | Confidence |
|---|---|---|---|
| [reserve](./code/services/inventory/inventory.md#function-reserve) | [OnInventoryReserved](./code/services/shipping.md#function-oninventoryreserved) | `inventory.reserved` | unique |

## Package dependencies

_None found._

## Ambiguous (not linked)

_None._

## HTTP routes served

| Route | Handler |
|---|---|
| `GET /stock/{}` | [get_stock](./code/services/inventory/inventory.md#function-get_stock) |
| `POST /reservations` | [reserve](./code/services/inventory/inventory.md#function-reserve) |
| `ANY /rates` | [RatesHandler](./code/services/shipping.md#function-rateshandler) |
