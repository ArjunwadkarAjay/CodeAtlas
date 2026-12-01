// Package shipping computes delivery quotes.
package shipping

import "errors"

// ErrNoRoute is returned when no carrier serves the destination.
var ErrNoRoute = errors.New("no route")

// Parcel describes a package to ship.
type Parcel struct {
	WeightGrams int
	Country     string
}

// Carrier is anything that can price a parcel.
type Carrier interface {
	Rate(p Parcel) (int, error)
}

// FlatCarrier charges a fixed base plus a per-kilogram fee.
type FlatCarrier struct {
	Base  int
	PerKg int
}

// Rate returns the price in cents for p.
func (c FlatCarrier) Rate(p Parcel) (int, error) {
	kg := (p.WeightGrams + 999) / 1000
	return c.Base + kg*c.PerKg, nil
}

// Cheapest asks every carrier for a rate and returns the lowest one.
func Cheapest(carriers []Carrier, p Parcel) (int, error) {
	best := -1
	for _, c := range carriers {
		r, err := c.Rate(p)
		if err != nil {
			continue
		}
		if best < 0 || r < best {
			best = r
		}
	}
	if best < 0 {
		return 0, ErrNoRoute
	}
	return best, nil
}
