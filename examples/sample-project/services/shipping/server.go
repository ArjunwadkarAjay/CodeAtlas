package shipping

import (
	"encoding/json"
	"net/http"
)

// DefaultCarriers are the carriers quoted by the HTTP API.
var DefaultCarriers = []Carrier{FlatCarrier{Base: 499, PerKg: 150}, FlatCarrier{Base: 899, PerKg: 50}}

// RatesHandler serves POST /rates with the cheapest quote for a parcel.
func RatesHandler(w http.ResponseWriter, r *http.Request) {
	var p Parcel
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	price, err := Cheapest(DefaultCarriers, p)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	json.NewEncoder(w).Encode(map[string]int{"cents": price})
}

// Routes registers the shipping API on mux.
func Routes(mux *http.ServeMux) {
	mux.HandleFunc("/rates", RatesHandler)
}
