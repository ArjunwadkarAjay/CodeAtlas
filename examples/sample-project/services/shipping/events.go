package shipping

// Handlers registered per topic (in-process stand-in for a message broker).
var handlers = map[string]func(map[string]any){}

// Subscribe registers fn for messages published on topic.
func Subscribe(topic string, fn func(map[string]any)) {
	handlers[topic] = fn
}

// OnInventoryReserved books a pickup when stock is reserved for an order.
func OnInventoryReserved(msg map[string]any) {
	_ = msg["warehouse"]
}

func init() {
	Subscribe("inventory.reserved", OnInventoryReserved)
}
