"""In-process event bus used to notify other services."""

PUBLISHED: list = []


def publish(topic: str, payload: dict) -> None:
    """Publish ``payload`` on ``topic`` (recorded in memory for the demo)."""
    PUBLISHED.append((topic, payload))
