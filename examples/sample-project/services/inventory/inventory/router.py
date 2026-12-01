"""A tiny decorator-based HTTP router (stand-in for FastAPI / Flask)."""


class Router:
    """Collects route handlers by method and path."""

    def __init__(self):
        self.routes = {}

    def get(self, path: str):
        """Register a GET handler for ``path``."""
        return self._add("GET", path)

    def post(self, path: str):
        """Register a POST handler for ``path``."""
        return self._add("POST", path)

    def _add(self, method: str, path: str):
        def register(fn):
            self.routes[(method, path)] = fn
            return fn
        return register
