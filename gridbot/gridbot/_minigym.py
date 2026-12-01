"""A tiny stand-in for the parts of Gymnasium that Gridbot uses.

It is only imported when the real `gymnasium` package is not installed
(for example in a browser build made with pygbag). The API matches
Gymnasium's: Env.reset(seed=...) / Env.step(action) and the
Discrete / MultiDiscrete spaces. Install gymnasium to use the real thing.
"""
from types import SimpleNamespace

import numpy as np


class Discrete:
    def __init__(self, n, seed=None):
        self.n = int(n)
        self.shape = ()
        self._rng = np.random.default_rng(seed)

    def sample(self):
        return int(self._rng.integers(self.n))

    def contains(self, x):
        try:
            return 0 <= int(x) < self.n
        except (TypeError, ValueError):
            return False

    def __repr__(self):
        return f"Discrete({self.n})"


class MultiDiscrete:
    def __init__(self, nvec, seed=None):
        self.nvec = np.asarray(nvec, dtype=np.int64)
        self.shape = self.nvec.shape
        self._rng = np.random.default_rng(seed)

    def sample(self):
        return (self._rng.random(self.nvec.shape) * self.nvec).astype(np.int64)

    def contains(self, x):
        x = np.asarray(x)
        return x.shape == self.nvec.shape and bool(np.all((x >= 0) & (x < self.nvec)))

    def __repr__(self):
        return f"MultiDiscrete({self.nvec.tolist()})"


spaces = SimpleNamespace(Discrete=Discrete, MultiDiscrete=MultiDiscrete)


class Env:
    metadata = {"render_modes": []}
    render_mode = None
    _np_random = None

    @property
    def np_random(self):
        if self._np_random is None:
            self._np_random = np.random.default_rng()
        return self._np_random

    def reset(self, *, seed=None, options=None):
        if seed is not None or self._np_random is None:
            self._np_random = np.random.default_rng(seed)

    def close(self):
        pass
