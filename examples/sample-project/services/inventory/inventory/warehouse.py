"""Warehouse allocation across several stock locations."""

from .stock import StockLevel, OutOfStock


class Warehouse:
    """A named location holding stock for many SKUs."""

    def __init__(self, name: str):
        self.name = name
        self.levels: dict[str, StockLevel] = {}

    def receive(self, sku: str, qty: int) -> StockLevel:
        """Book incoming units for ``sku`` and return its stock level."""
        level = self.levels.setdefault(sku, StockLevel(sku))
        level.on_hand += qty
        return level

    def level(self, sku: str) -> StockLevel:
        """Stock level for ``sku`` (empty if never received)."""
        return self.levels.setdefault(sku, StockLevel(sku))


def allocate(warehouses: list[Warehouse], sku: str, qty: int) -> Warehouse:
    """Reserve ``qty`` units from the first warehouse that can cover it.

    Returns:
        The warehouse the units were reserved in.
    """
    for wh in warehouses:
        level = wh.level(sku)
        if level.available() >= qty:
            level.reserve(qty)
            return wh
    raise OutOfStock(sku)
