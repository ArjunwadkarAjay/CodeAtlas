---
type: "module"
title: "services/inventory/inventory"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:59:29.465Z"
status: "current"
sources:
  - "repo://services/inventory/inventory/__init__.py"
  - "repo://services/inventory/inventory/api.py"
  - "repo://services/inventory/inventory/events.py"
  - "repo://services/inventory/inventory/router.py"
  - "repo://services/inventory/inventory/stock.py"
  - "repo://services/inventory/inventory/warehouse.py"
---
# services/inventory/inventory

_services / inventory / inventory_

Inventory service: stock levels and warehouse allocation. This directory holds 6 source files.

| File | Language | Symbols | Summary |
|---|---|---|---|
| [__init__.py](#__init__py) | Python | 0 | Inventory service: stock levels and warehouse allocation. |
| [api.py](#apipy) | Python | 4 | HTTP API of the inventory service. |
| [events.py](#eventspy) | Python | 2 | In-process event bus used to notify other services. |
| [router.py](#routerpy) | Python | 6 | A tiny decorator-based HTTP router (stand-in for FastAPI / Flask). |
| [stock.py](#stockpy) | Python | 6 | Stock level bookkeeping. |
| [warehouse.py](#warehousepy) | Python | 5 | Warehouse allocation across several stock locations. |

## Dependencies

- **Uses:** [services/shipping](../shipping.md) (1)
- **Used by:** [web/lib](../../web/lib.md) (1)

## __init__.py

Source: `repo://services/inventory/inventory/__init__.py`

Inventory service: stock levels and warehouse allocation.

## api.py

Source: `repo://services/inventory/inventory/api.py`

HTTP API of the inventory service.

- **Imports:** [events.py](#eventspy), [router.py](#routerpy), [warehouse.py](#warehousepy)

### variable app

`repo://services/inventory/inventory/api.py#L7`

```python
app = Router()
```

_No docstring._

- **Instantiates:** [Router](#class-router)

### constant WAREHOUSES

`repo://services/inventory/inventory/api.py#L8`

```python
WAREHOUSES = [Warehouse("main"), Warehouse("overflow")]
```

_No docstring._

- **Instantiates:** [Warehouse](#class-warehouse)
- **Read by:** [get_stock](#function-get_stock), [reserve](#function-reserve)

### function get_stock

`repo://services/inventory/inventory/api.py#L12-L14`

```python
def get_stock(sku: str) -> dict:
```

Units of ``sku`` available across all warehouses.

- **Routes:** `GET /stock/{}`
- **Calls:** [StockLevel.available](#method-stocklevelavailable), [Warehouse.level](#method-warehouselevel)
- **Reads:** [WAREHOUSES](#constant-warehouses)
- **HTTP callers:** [fetchStock](../../web/lib.md#function-fetchstock) (GET /stock/{})

### function reserve

`repo://services/inventory/inventory/api.py#L18-L22`

```python
def reserve(sku: str, qty: int) -> dict:
```

Reserve stock for an order and announce it to other services.

- **Routes:** `POST /reservations`
- **Calls:** [allocate](#function-allocate), [publish](#function-publish)
- **Reads:** [WAREHOUSES](#constant-warehouses)
- **Publishes to:** [OnInventoryReserved](../shipping.md#function-oninventoryreserved) (inventory.reserved)

## events.py

Source: `repo://services/inventory/inventory/events.py`

In-process event bus used to notify other services.

- **Imported by:** [api.py](#apipy)

### constant PUBLISHED

`repo://services/inventory/inventory/events.py#L3`

```python
PUBLISHED: list = []
```

_No docstring._

- **Read by:** [publish](#function-publish)

### function publish

`repo://services/inventory/inventory/events.py#L6-L8`

```python
def publish(topic: str, payload: dict) -> None:
```

Publish ``payload`` on ``topic`` (recorded in memory for the demo).

- **Reads:** [PUBLISHED](#constant-published)
- **Called by:** [reserve](#function-reserve)

## router.py

Source: `repo://services/inventory/inventory/router.py`

A tiny decorator-based HTTP router (stand-in for FastAPI / Flask).

- **Imported by:** [api.py](#apipy)

### class Router

`repo://services/inventory/inventory/router.py#L4-L22`

```python
class Router:
```

Collects route handlers by method and path.

- **Instantiated by:** [app](#variable-app)

#### constructor Router.__init__

`repo://services/inventory/inventory/router.py#L7-L8`

```python
def __init__(self):
```

_No docstring._

#### method Router.get

`repo://services/inventory/inventory/router.py#L10-L12`

```python
def get(self, path: str):
```

Register a GET handler for ``path``.

- **Calls:** [Router._add](#method-router_add)

#### method Router.post

`repo://services/inventory/inventory/router.py#L14-L16`

```python
def post(self, path: str):
```

Register a POST handler for ``path``.

- **Calls:** [Router._add](#method-router_add)

#### method Router._add

`repo://services/inventory/inventory/router.py#L18-L22`

```python
def _add(self, method: str, path: str):
```

_No docstring._

- **Members:** [Router._add.register](#function-router_addregister)
- **Called by:** [Router.get](#method-routerget), [Router.post](#method-routerpost)

## stock.py

Source: `repo://services/inventory/inventory/stock.py`

Stock level bookkeeping.

- **Tested by:** [test_stock.py](./tests.md#test_stockpy)
- **Imported by:** [warehouse.py](#warehousepy)

### class OutOfStock

`repo://services/inventory/inventory/stock.py#L4-L5`

```python
class OutOfStock(Exception):
```

Raised when a reservation exceeds the available quantity.

- **Bases (external):** `Exception`
- **Tested by:** [test_reserve_too_many](./tests.md#test-test_reserve_too_many)
- **Thrown by:** [StockLevel.reserve](#method-stocklevelreserve), [allocate](#function-allocate)

### class StockLevel

`repo://services/inventory/inventory/stock.py#L8-L37`

```python
class StockLevel:
```

Tracks on-hand and reserved units for one SKU.

- `sku` — product identifier.
- `on_hand` — physical units in the warehouse.

- **Tested by:** [test_reserve_and_release](./tests.md#test-test_reserve_and_release), [test_reserve_too_many](./tests.md#test-test_reserve_too_many)
- **Instantiated by:** [Warehouse.receive](#method-warehousereceive), [Warehouse.level](#method-warehouselevel)
- **Type used by:** [Warehouse.__init__](#constructor-warehouse__init__), [Warehouse.receive](#method-warehousereceive), [Warehouse.level](#method-warehouselevel)

#### constructor StockLevel.__init__

`repo://services/inventory/inventory/stock.py#L16-L19`

```python
def __init__(self, sku: str, on_hand: int = 0):
```

_No docstring._

#### method StockLevel.available

`repo://services/inventory/inventory/stock.py#L21-L23`

```python
def available(self) -> int:
```

Units that can still be reserved.

- **Tested by:** [test_reserve_and_release](./tests.md#test-test_reserve_and_release)
- **Called by:** [get_stock](#function-get_stock), [StockLevel.reserve](#method-stocklevelreserve), [allocate](#function-allocate)

#### method StockLevel.reserve

`repo://services/inventory/inventory/stock.py#L25-L33`

```python
def reserve(self, qty: int) -> None:
```

Reserve ``qty`` units for an order.

- **throws** `OutOfStock` if fewer than ``qty`` units are available.

- **Throws:** [OutOfStock](#class-outofstock)
- **Calls:** [StockLevel.available](#method-stocklevelavailable)
- **Tested by:** [test_reserve_and_release](./tests.md#test-test_reserve_and_release), [test_reserve_too_many](./tests.md#test-test_reserve_too_many)
- **Called by:** [allocate](#function-allocate)

#### method StockLevel.release

`repo://services/inventory/inventory/stock.py#L35-L37`

```python
def release(self, qty: int) -> None:
```

Return previously reserved units to the pool.

- **Tested by:** [test_reserve_and_release](./tests.md#test-test_reserve_and_release)

## warehouse.py

Source: `repo://services/inventory/inventory/warehouse.py`

Warehouse allocation across several stock locations.

- **Imports:** [stock.py](#stockpy)
- **Tested by:** [test_stock.py](./tests.md#test_stockpy)
- **Imported by:** [api.py](#apipy)

### class Warehouse

`repo://services/inventory/inventory/warehouse.py#L6-L21`

```python
class Warehouse:
```

A named location holding stock for many SKUs.

- **Tested by:** [test_allocate_picks_first_with_stock](./tests.md#test-test_allocate_picks_first_with_stock)
- **Instantiated by:** [WAREHOUSES](#constant-warehouses)
- **Type used by:** [allocate](#function-allocate)

#### constructor Warehouse.__init__

`repo://services/inventory/inventory/warehouse.py#L9-L11`

```python
def __init__(self, name: str):
```

_No docstring._

- **Uses types:** [StockLevel](#class-stocklevel)

#### method Warehouse.receive

`repo://services/inventory/inventory/warehouse.py#L13-L17`

```python
def receive(self, sku: str, qty: int) -> StockLevel:
```

Book incoming units for ``sku`` and return its stock level.

- **Instantiates:** [StockLevel](#class-stocklevel)
- **Uses types:** [StockLevel](#class-stocklevel)
- **Calls:** [Warehouse.level](#method-warehouselevel)
- **Tested by:** [test_allocate_picks_first_with_stock](./tests.md#test-test_allocate_picks_first_with_stock)

#### method Warehouse.level

`repo://services/inventory/inventory/warehouse.py#L19-L21`

```python
def level(self, sku: str) -> StockLevel:
```

Stock level for ``sku`` (empty if never received).

- **Instantiates:** [StockLevel](#class-stocklevel)
- **Uses types:** [StockLevel](#class-stocklevel)
- **Called by:** [Warehouse.receive](#method-warehousereceive), [get_stock](#function-get_stock), [allocate](#function-allocate)

### function allocate

`repo://services/inventory/inventory/warehouse.py#L24-L35`

```python
def allocate(warehouses: list[Warehouse], sku: str, qty: int) -> Warehouse:
```

Reserve ``qty`` units from the first warehouse that can cover it.

- **returns** The warehouse the units were reserved in.

- **Throws:** [OutOfStock](#class-outofstock)
- **Calls:** [Warehouse.level](#method-warehouselevel), [StockLevel.available](#method-stocklevelavailable), [StockLevel.reserve](#method-stocklevelreserve)
- **Uses types:** [Warehouse](#class-warehouse)
- **Tested by:** [test_allocate_picks_first_with_stock](./tests.md#test-test_allocate_picks_first_with_stock)
- **Called by:** [reserve](#function-reserve)
