import pytest

from inventory.stock import StockLevel, OutOfStock
from inventory.warehouse import Warehouse, allocate


def test_reserve_and_release():
    s = StockLevel("tea", on_hand=5)
    s.reserve(3)
    assert s.available() == 2
    s.release(1)
    assert s.available() == 3


def test_reserve_too_many():
    with pytest.raises(OutOfStock):
        StockLevel("tea", on_hand=1).reserve(2)


def test_allocate_picks_first_with_stock():
    a, b = Warehouse("a"), Warehouse("b")
    b.receive("tea", 10)
    assert allocate([a, b], "tea", 4) is b
