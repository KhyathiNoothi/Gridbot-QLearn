"""Tabular Q-learning, written to be read.

The whole algorithm is the `update` method:

    target = r + gamma * max_a' Q(s', a')      (0 instead of the max if s' is terminal)
    Q(s, a) <- Q(s, a) + alpha * (target - Q(s, a))

Extras used by the lab experiments:
    decay_alpha  alpha = 1 / (number of visits to (s, a))   -> values settle down
    replay       after every real move, re-learn from `replay` random stored moves
    reverse      at the end of an episode, re-learn its moves from last to first
"""
from __future__ import annotations

from collections import deque

import numpy as np

from .env import GOAL, PIT, SMALL


class QLearningAgent:
    def __init__(self, env, *, alpha=0.5, gamma=0.9, epsilon=0.2, decay_alpha=False,
                 replay=0, reverse=False, seed=None):
        self.alpha, self.gamma, self.epsilon = alpha, gamma, epsilon
        self.decay_alpha, self.replay, self.reverse = decay_alpha, replay, reverse
        self.Q = np.zeros((env.index_size, 4))
        self.N = np.zeros((env.index_size, 4), dtype=np.int64)
        self.rng = np.random.default_rng(seed)
        self.buffer = deque(maxlen=5000)

    # --------------------------------------------------------- choosing
    def greedy(self, s):
        q = self.Q[s]
        best = np.flatnonzero(q == q.max())
        return int(self.rng.choice(best))

    def act(self, s):
        """epsilon-greedy: explore with probability epsilon, otherwise exploit."""
        if self.rng.random() < self.epsilon:
            return int(self.rng.integers(4))
        return self.greedy(s)

    # --------------------------------------------------------- learning
    def update(self, s, a, r, s2, done, count=True):
        """One Q-learning update. Returns |change in Q(s, a)|."""
        if count:
            self.N[s, a] += 1
        alpha = 1.0 / max(1, self.N[s, a]) if self.decay_alpha else self.alpha
        target = r + (0.0 if done else self.gamma * self.Q[s2].max())
        old = self.Q[s, a]
        self.Q[s, a] = old + alpha * (target - old)
        return abs(self.Q[s, a] - old)

    def episode(self, env, max_steps=100):
        """Run and learn from one episode, one step per `next()`.

        Yields a dict per time step; the episode summary is left in self.last.
        """
        env.reset(seed=int(self.rng.integers(2**31)))
        s_state = env.state
        s = env.state_index(s_state)
        ret, max_dq, steps, traj, end = 0.0, 0.0, 0, [], "timeout"
        for _ in range(max_steps):
            a = self.act(s)
            _, r, terminated, truncated, info = env.step(a)
            s2_state = env.state
            s2 = env.state_index(s2_state)
            max_dq = max(max_dq, self.update(s, a, r, s2, terminated))
            traj.append((s, a, r, s2, terminated))
            if self.replay:
                self.buffer.append((s, a, r, s2, terminated))
                for _ in range(self.replay):
                    j = int(self.rng.integers(len(self.buffer)))
                    max_dq = max(max_dq, self.update(*self.buffer[j], count=False))
            ret += r
            steps += 1
            yield {"state": s_state, "action": a, "reward": r, "next": s2_state, "info": info}
            s, s_state = s2, s2_state
            if terminated:
                end = {GOAL: "goal", SMALL: "small", PIT: "pit"}.get(info["cell"], "end")
                break
            if truncated:
                break
        if self.reverse:
            for tr in reversed(traj):
                max_dq = max(max_dq, self.update(*tr, count=False))
        self.last = {"return": ret, "steps": steps, "max_dq": max_dq, "end": end}

    def run_episode(self, env, max_steps=100):
        for _ in self.episode(env, max_steps):
            pass
        return self.last


def greedy_path(env, Q, max_len=None):
    """Follow the best Q-value from the start, without slipping.

    Returns {"path": [states], "outcome": goal | small | pit | loop | unknown, "steps": n}
    outcome "unknown" means it reached a square where every Q-value is still 0.
    """
    max_len = max_len or env.rows * env.cols * 2
    s = env.start_state
    path, seen = [s], {s}
    for step in range(1, max_len + 1):
        q = Q[env.state_index(s)]
        if not q.any():
            return {"path": path, "outcome": "unknown", "steps": step - 1}
        a = int(np.argmax(q))
        nxt, bumped = env.move(s, a)
        _, term = env.reward_for(nxt, bumped)
        path.append(nxt)
        if term:
            ch = env.cell(nxt[0], nxt[1])
            return {"path": path, "outcome": {GOAL: "goal", SMALL: "small", PIT: "pit"}[ch],
                    "steps": step}
        if nxt in seen:
            return {"path": path, "outcome": "loop", "steps": step, "bumped": bumped}
        seen.add(nxt)
        s = nxt
    return {"path": path, "outcome": "loop", "steps": max_len}
