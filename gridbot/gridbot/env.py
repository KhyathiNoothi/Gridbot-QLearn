"""GridWorldEnv: a Gymnasium environment for learning RL.

    env = GridWorldEnv(MAPS["starter"])
    obs, info = env.reset(seed=0)
    obs, reward, terminated, truncated, info = env.step(1)   # 1 = right

State     : (row, col, has_key). has_key is always 0 on maps without a key.
Observation: what the agent is given.
             * normally the state: [row, col] (or [row, col, has_key] on key maps)
             * with fog=True only the 3x3 squares around the robot (a POMDP)
Actions   : 0 up, 1 right, 2 down, 3 left
Rewards   : step_reward per ordinary move (also when bumping into a wall),
            goal_reward / small_reward / pit_reward on entering G / g / P (episode ends),
            coin_reward on entering C (episode continues).
slip      : with probability `slip` the robot slides to one side of the move
            it chose (slip/2 to each side). That makes the world stochastic.
"""
from __future__ import annotations

import numpy as np

try:  # the real thing
    import gymnasium as gym
    from gymnasium import spaces
    USING_GYMNASIUM = True
except ImportError:  # browser builds without gymnasium
    from . import _minigym as gym
    from ._minigym import spaces
    USING_GYMNASIUM = False

ACTIONS = ("up", "right", "down", "left")
ARROWS = ("↑", "→", "↓", "←")
DELTAS = ((-1, 0), (0, 1), (1, 0), (0, -1))

WALL, START, EMPTY = "#", "S", "."
GOAL, SMALL, PIT = "G", "g", "P"
KEY, DOOR, COIN = "K", "D", "C"
TERMINAL_CELLS = {GOAL, SMALL, PIT}
# codes used in fogged observations (what each of the 9 visible squares holds)
CELL_CODES = [EMPTY, WALL, GOAL, SMALL, PIT, KEY, DOOR, COIN]


class GridWorldEnv(gym.Env):
    metadata = {"render_modes": ["ansi"]}

    def __init__(self, grid, *, step_reward=-1.0, goal_reward=10.0, small_reward=5.0,
                 pit_reward=-10.0, coin_reward=2.0, slip=0.0, fog=False,
                 max_steps=None, render_mode=None):
        self.step_reward = float(step_reward)
        self.goal_reward = float(goal_reward)
        self.small_reward = float(small_reward)
        self.pit_reward = float(pit_reward)
        self.coin_reward = float(coin_reward)
        self.slip = float(slip)
        self.fog = bool(fog)
        self.max_steps = max_steps
        self.render_mode = render_mode
        self.set_grid(grid)
        self.action_space = spaces.Discrete(4)
        if self.fog:
            self.observation_space = spaces.MultiDiscrete([len(CELL_CODES)] * 9)
        elif self.has_key:
            self.observation_space = spaces.MultiDiscrete([self.rows, self.cols, 2])
        else:
            self.observation_space = spaces.MultiDiscrete([self.rows, self.cols])
        self.state = self.start_state
        self.t = 0

    # ------------------------------------------------------------------ map
    def set_grid(self, grid):
        rows = [str(r) for r in grid]
        if not rows or any(len(r) != len(rows[0]) for r in rows):
            raise ValueError("grid rows must all have the same length")
        starts = [(r, c) for r, row in enumerate(rows) for c, ch in enumerate(row) if ch == START]
        if len(starts) != 1:
            raise ValueError("grid needs exactly one S")
        if hasattr(self, "rows") and (len(rows), len(rows[0])) != (self.rows, self.cols):
            raise ValueError("set_grid cannot change the size; make a new env instead")
        self.grid = [list(r) for r in rows]
        self.rows, self.cols = len(rows), len(rows[0])
        self.start_state = (starts[0][0], starts[0][1], 0)
        self.has_key = any(KEY in r for r in rows)
        self.has_coin = any(COIN in r for r in rows)

    def grid_rows(self):
        return ["".join(r) for r in self.grid]

    def cell(self, r, c):
        if 0 <= r < self.rows and 0 <= c < self.cols:
            return self.grid[r][c]
        return WALL

    # ------------------------------------------------------------- dynamics
    def move(self, state, action):
        """Where `action` takes you, ignoring slip. Returns (next_state, bumped)."""
        r, c, k = state
        dr, dc = DELTAS[action]
        nr, nc = r + dr, c + dc
        ch = self.cell(nr, nc)
        if ch == WALL or (ch == DOOR and not k):
            return (r, c, k), True
        return (nr, nc, 1 if (k or ch == KEY) else 0), False

    def reward_for(self, next_state, bumped):
        """Reward for arriving in next_state. Returns (reward, terminated)."""
        if bumped:
            return self.step_reward, False
        ch = self.cell(next_state[0], next_state[1])
        if ch == GOAL:
            return self.goal_reward, True
        if ch == SMALL:
            return self.small_reward, True
        if ch == PIT:
            return self.pit_reward, True
        if ch == COIN:
            return self.coin_reward, False
        return self.step_reward, False

    def transitions(self, state, action):
        """P(s' | s, a) as a list of (probability, next_state, reward, terminated)."""
        outcomes = {}
        for a, p in ((action, 1.0 - self.slip), ((action + 1) % 4, self.slip / 2),
                     ((action + 3) % 4, self.slip / 2)):
            if p <= 0:
                continue
            nxt, bumped = self.move(state, a)
            reward, term = self.reward_for(nxt, bumped)
            key = (nxt, reward, term)
            outcomes[key] = outcomes.get(key, 0.0) + p
        return [(p, nxt, r, term) for (nxt, r, term), p in outcomes.items()]

    def is_terminal(self, state):
        return self.cell(state[0], state[1]) in TERMINAL_CELLS

    def states(self):
        """Every state the robot can be in (walls are not states)."""
        keys = (0, 1) if self.has_key else (0,)
        return [(r, c, k) for k in keys for r in range(self.rows) for c in range(self.cols)
                if self.grid[r][c] != WALL]

    @property
    def n_states(self):
        return len(self.states())

    @property
    def index_size(self):
        """Size of a table indexed by state_index (includes wall squares, unused)."""
        return self.rows * self.cols * (2 if self.has_key else 1)

    def state_index(self, state):
        r, c, k = state
        return (k * self.rows + r) * self.cols + c

    def index_state(self, i):
        k, rest = divmod(i, self.rows * self.cols)
        r, c = divmod(rest, self.cols)
        return (r, c, k)

    # --------------------------------------------------------- observations
    def local_view(self, state):
        """The 3x3 squares around the robot, as 3 strings. Outside the map looks like wall."""
        r, c, k = state
        out = []
        for dr in (-1, 0, 1):
            row = ""
            for dc in (-1, 0, 1):
                ch = self.cell(r + dr, c + dc)
                if ch == START:
                    ch = EMPTY
                if ch == KEY and k:
                    ch = EMPTY
                row += ch
            out.append(row)
        return out

    def aliases(self, state):
        """Other states whose 3x3 view looks exactly the same (perceptual aliasing)."""
        mine = self.local_view(state)
        return [s for s in self.states()
                if s[:2] != state[:2] and s[2] == state[2] and self.local_view(s) == mine]

    def observe(self, state):
        if self.fog:
            return np.array([CELL_CODES.index(ch) for row in self.local_view(state) for ch in row],
                            dtype=np.int64)
        if self.has_key:
            return np.array(state, dtype=np.int64)
        return np.array(state[:2], dtype=np.int64)

    def _info(self, **extra):
        info = {"state": self.state, "t": self.t}
        info.update(extra)
        return info

    # ---------------------------------------------------------- gym API
    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        self.state = self.start_state
        self.t = 0
        return self.observe(self.state), self._info()

    def step(self, action):
        intended = int(action)
        if not 0 <= intended < 4:
            raise ValueError(f"action must be 0-3, got {action!r}")
        actual, slipped = intended, False
        if self.slip > 0 and self.np_random.random() < self.slip:
            actual = (intended + (1 if self.np_random.random() < 0.5 else 3)) % 4
            slipped = True
        prev = self.state
        nxt, bumped = self.move(prev, actual)
        reward, terminated = self.reward_for(nxt, bumped)
        self.state = nxt
        self.t += 1
        truncated = bool(self.max_steps is not None and self.t >= self.max_steps and not terminated)
        info = self._info(prev_state=prev, intended=intended, actual=actual, slipped=slipped,
                          bumped=bumped, cell=self.cell(nxt[0], nxt[1]))
        return self.observe(nxt), float(reward), bool(terminated), truncated, info

    def render(self):
        if self.render_mode != "ansi":
            return None
        lines = []
        for r in range(self.rows):
            line = ""
            for c in range(self.cols):
                line += "R" if (r, c) == self.state[:2] else self.grid[r][c]
            lines.append(line)
        return "\n".join(lines)
