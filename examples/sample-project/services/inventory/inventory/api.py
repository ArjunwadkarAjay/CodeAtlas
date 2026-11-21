"""HTTP API of the inventory service."""

from .events import publish
from .router import Router
from .warehouse import Warehouse, allocate

app = Router()
WAREHOUSES = [Warehouse("main"), Warehouse("overflow")]


@app.get("/stock/{sku}")
def get_stock(sku: str) -> dict:
    """Units of ``sku`` available across all warehouses."""
    return {"sku": sku, "available": sum(w.level(sku).available() for w in WAREHOUSES)}


@app.post("/reservations")
def reserve(sku: str, qty: int) -> dict:
    """Reserve stock for an order and announce it to other services."""
    wh = allocate(WAREHOUSES, sku, qty)
    publish("inventory.reserved", {"sku": sku, "qty": qty, "warehouse": wh.name})
    return {"warehouse": wh.name}
