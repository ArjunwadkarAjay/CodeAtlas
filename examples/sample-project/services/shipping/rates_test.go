package shipping

import "testing"

func TestFlatCarrierRoundsUp(t *testing.T) {
	r, _ := FlatCarrier{Base: 100, PerKg: 50}.Rate(Parcel{WeightGrams: 1001})
	if r != 200 {
		t.Fatalf("got %d", r)
	}
}

func TestCheapest(t *testing.T) {
	cs := []Carrier{FlatCarrier{Base: 500}, FlatCarrier{Base: 300}}
	r, err := Cheapest(cs, Parcel{WeightGrams: 10})
	if err != nil || r != 300 {
		t.Fatalf("got %d %v", r, err)
	}
}
