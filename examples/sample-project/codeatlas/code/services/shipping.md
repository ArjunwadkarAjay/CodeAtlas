---
type: "module"
title: "services/shipping"
generated:
  by: "code-atlas/0.1.0"
  at: "2026-11-21T11:18:25.708Z"
status: "current"
sources:
  - "repo://services/shipping/events.go"
  - "repo://services/shipping/rates.go"
  - "repo://services/shipping/rates_test.go"
  - "repo://services/shipping/server.go"
---
# services/shipping

_services / shipping · package_

Package shipping computes delivery quotes. This directory holds 3 source files and 1 test file.

| File | Language | Symbols | Summary |
|---|---|---|---|
| [events.go](#eventsgo) | Go | 4 |  |
| [rates.go](#ratesgo) | Go | 6 | Package shipping computes delivery quotes. |
| [rates_test.go](#rates_testgo) _(test)_ | Go | 2 |  |
| [server.go](#servergo) | Go | 3 |  |

## Dependencies

- **Used by:** [services/inventory/inventory](./inventory/inventory.md) (1), [web/lib](../web/lib.md) (1)

## events.go

Source: `repo://services/shipping/events.go`

### variable handlers

`repo://services/shipping/events.go#L4`

```go
var handlers = map[string]func(map[string]any){}
```

Handlers registered per topic (in-process stand-in for a message broker).

### function Subscribe

`repo://services/shipping/events.go#L7-L9`

```go
func Subscribe(topic string, fn func(map[string]any)) {
```

Subscribe registers fn for messages published on topic.

- **Called by:** [init](#function-init)

### function OnInventoryReserved

`repo://services/shipping/events.go#L12-L14`

```go
func OnInventoryReserved(msg map[string]any) {
```

OnInventoryReserved books a pickup when stock is reserved for an order.

- **Called by:** [init](#function-init)
- **Consumed from:** [reserve](./inventory/inventory.md#function-reserve) (inventory.reserved)

### function init

`repo://services/shipping/events.go#L16-L18`

```go
func init() {
```

_No docstring._

- **Calls:** [Subscribe](#function-subscribe), [OnInventoryReserved](#function-oninventoryreserved)

## rates.go

Source: `repo://services/shipping/rates.go`

Package shipping computes delivery quotes.

### variable ErrNoRoute

`repo://services/shipping/rates.go#L7`

```go
var ErrNoRoute = errors.New("no route")
```

ErrNoRoute is returned when no carrier serves the destination.

- **Read by:** [Cheapest](#function-cheapest)

### struct Parcel

`repo://services/shipping/rates.go#L10-L13`

```go
type Parcel struct {
```

Parcel describes a package to ship.

- **Tested by:** [TestFlatCarrierRoundsUp](#test-testflatcarrierroundsup), [TestCheapest](#test-testcheapest)
- **Type used by:** [RatesHandler](#function-rateshandler), [Carrier](#interface-carrier), [FlatCarrier.Rate](#method-flatcarrierrate), [Cheapest](#function-cheapest)

### interface Carrier

`repo://services/shipping/rates.go#L16-L18`

```go
type Carrier interface {
```

Carrier is anything that can price a parcel.

- **Tested by:** [TestCheapest](#test-testcheapest)
- **Uses types:** [Parcel](#struct-parcel)
- **Calls:** [FlatCarrier.Rate](#method-flatcarrierrate)
- **Instantiated by:** [DefaultCarriers](#variable-defaultcarriers)
- **Type used by:** [Cheapest](#function-cheapest)

### struct FlatCarrier

`repo://services/shipping/rates.go#L21-L24`

```go
type FlatCarrier struct {
```

FlatCarrier charges a fixed base plus a per-kilogram fee.

- **Tested by:** [TestFlatCarrierRoundsUp](#test-testflatcarrierroundsup), [TestCheapest](#test-testcheapest)
- **Instantiated by:** [DefaultCarriers](#variable-defaultcarriers)
- **Type used by:** [FlatCarrier.Rate](#method-flatcarrierrate)

#### method FlatCarrier.Rate

`repo://services/shipping/rates.go#L27-L30`

```go
func (c FlatCarrier) Rate(p Parcel) (int, error) {
```

Rate returns the price in cents for p.

- **Tested by:** [TestFlatCarrierRoundsUp](#test-testflatcarrierroundsup) _(ambiguous)_
- **Uses types:** [Parcel](#struct-parcel), [FlatCarrier](#struct-flatcarrier)
- **Called by:** [Carrier](#interface-carrier), [Cheapest](#function-cheapest) _(ambiguous)_

### function Cheapest

`repo://services/shipping/rates.go#L33-L48`

```go
func Cheapest(carriers []Carrier, p Parcel) (int, error) {
```

Cheapest asks every carrier for a rate and returns the lowest one.

- **Tested by:** [TestCheapest](#test-testcheapest)
- **Reads:** [ErrNoRoute](#variable-errnoroute)
- **Uses types:** [Parcel](#struct-parcel), [Carrier](#interface-carrier)
- **Calls:** [FlatCarrier.Rate](#method-flatcarrierrate) _(ambiguous)_
- **Called by:** [RatesHandler](#function-rateshandler)

## rates_test.go

Source: `repo://services/shipping/rates_test.go` · test file

### test TestFlatCarrierRoundsUp

`repo://services/shipping/rates_test.go#L5-L10`

```go
func TestFlatCarrierRoundsUp(t *testing.T) {
```

### test TestCheapest

`repo://services/shipping/rates_test.go#L12-L18`

```go
func TestCheapest(t *testing.T) {
```

## server.go

Source: `repo://services/shipping/server.go`

### variable DefaultCarriers

`repo://services/shipping/server.go#L9`

```go
var DefaultCarriers = []Carrier{FlatCarrier{Base: 499, PerKg: 150}, FlatCarrier{Base: 899, PerKg: 50}}
```

DefaultCarriers are the carriers quoted by the HTTP API.

- **Instantiates:** [Carrier](#interface-carrier), [FlatCarrier](#struct-flatcarrier)
- **Read by:** [RatesHandler](#function-rateshandler)

### function RatesHandler

`repo://services/shipping/server.go#L12-L24`

```go
func RatesHandler(w http.ResponseWriter, r *http.Request) {
```

RatesHandler serves POST /rates with the cheapest quote for a parcel.

- **Routes:** `ANY /rates`
- **Reads:** [DefaultCarriers](#variable-defaultcarriers)
- **Uses types:** [Parcel](#struct-parcel)
- **Calls:** [Cheapest](#function-cheapest)
- **Called by:** [Routes](#function-routes)
- **HTTP callers:** [fetchShippingRate](../web/lib.md#function-fetchshippingrate) (POST /rates)

### function Routes

`repo://services/shipping/server.go#L27-L29`

```go
func Routes(mux *http.ServeMux) {
```

Routes registers the shipping API on mux.

- **Calls:** [RatesHandler](#function-rateshandler)
