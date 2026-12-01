"""Stock level bookkeeping."""


class OutOfStock(Exception):
    """Raised when a reservation exceeds the available quantity."""


class StockLevel:
    """Tracks on-hand and reserved units for one SKU.

    Args:
        sku: product identifier.
        on_hand: physical units in the warehouse.
    """

    def __init__(self, sku: str, on_hand: int = 0):
        self.sku = sku
        self.on_hand = on_hand
        self.reserved = 0

    def available(self) -> int:
        """Units that can still be reserved."""
        return self.on_hand - self.reserved

    def reserve(self, qty: int) -> None:
        """Reserve ``qty`` units for an order.

        Raises:
            OutOfStock: if fewer than ``qty`` units are available.
        """
        if qty > self.available():
            raise OutOfStock(self.sku)
        self.reserved += qty

    def release(self, qty: int) -> None:
        """Return previously reserved units to the pool."""
        self.reserved = max(0, self.reserved - qty)
