"""Game logic without any drawing: easy to test, easy to change.

PlaySession  - Chapters 1 and 2: the student is the agent.
LabSession   - Chapter 3: Q-learning does the playing.
Progress     - what the student has completed, saved to a JSON file.
"""
from __future__ import annotations

import json
import os
from collections import deque
from dataclasses import dataclass, field

import numpy as np

from . import content
from .env import ARROWS, GOAL, PIT, SMALL, GridWorldEnv
from .maps import MAPS
from .qlearning import QLearningAgent, greedy_path

MISSION_BY_ID = {m["id"]: m for m in content.MISSIONS}
EXPERIMENT_BY_ID = {e["id"]: e for e in content.EXPERIMENTS}


def fmt(v):
    """+10, −1, 0.81 with a real minus sign."""
    if abs(v - round(v)) < 1e-9:
        s = str(abs(int(round(v))))
    else:
        s = f"{abs(v):.2f}".rstrip("0").rstrip(".")
    return ("+" if v > 0 else "−" if v < 0 else "") + s


def corridor_values(gamma, step=-1.0, small=5.0, big=20.0, left_moves=2, right_moves=6):
    """Discounted return of walking LEFT or RIGHT along the corridor."""
    def total(n, end):
        rewards = [step] * (n - 1) + [end]
        return rewards, sum(gamma ** k * r for k, r in enumerate(rewards))
    return total(left_moves, small), total(right_moves, big)


# ============================================================================
# Chapters 1 and 2
# ============================================================================
@dataclass
class Stats:
    moves: int = 0
    bumps: int = 0
    actions_used: set = field(default_factory=set)
    episodes_done: int = 0
    goals: int = 0
    pits: int = 0
    ep_lens: list = field(default_factory=list)
    clicked_agent: bool = False
    clicked_env: bool = False
    reached_target: bool = False
    slip_moves: int = 0
    slips: int = 0
    same_sa: dict = field(default_factory=dict)        # (r, c, a, slippery) -> [next squares]
    pos_no_key: set = field(default_factory=set)
    pos_with_key: set = field(default_factory=set)
    key_view_episodes: int = 0
    gammas_tried: set = field(default_factory=set)
    decisions_seen: set = field(default_factory=set)
    alias_seen: int = 0
    tuple_clicked: set = field(default_factory=set)
    sorted_ok: set = field(default_factory=set)
    visited: set = field(default_factory=set)
    rewards_seen: set = field(default_factory=set)

    def repeat_ok(self, slippery):
        return any(k[3] == slippery and len(v) >= 3 for k, v in self.same_sa.items())


class PlaySession:
    TARGET = (2, 2)   # c1-state task

    def __init__(self, mission):
        self.mission = mission
        kw = dict(mission.get("env", {}))
        self.env = GridWorldEnv(MAPS[mission["map"]], **kw)
        self.gamma = 0.9
        self.state_view = "pos"
        self.highlight = None          # 'S' | 'A' | 'P' | 'R' | 'γ' from the MDP card
        self.preview_action = None     # action whose P(s'|s,a) is drawn
        self.message = ""
        self.stats = Stats()
        self.episode = 0
        self.log = deque(maxlen=7)
        self.last = None               # the last step, for the loop diagram
        self.new_episode()

    # -------------------------------------------------------------- episode
    def new_episode(self):
        self.env.reset()
        self.state = self.env.state
        self.episode += 1
        self.t = 0
        self.ret = 0.0
        self.dret = 0.0
        self.path = [self.state]
        self.over = False
        self.ending = None
        self._note_position(self.state)
        self._update_alias()

    def _note_position(self, s):
        (self.stats.pos_with_key if s[2] else self.stats.pos_no_key).add(s[:2])
        self.stats.visited.add(s)

    def _update_alias(self):
        self.alias_count = len(self.env.aliases(self.state)) if self.env.fog else 0
        if self.alias_count:
            self.stats.alias_seen += 1

    def act(self, a):
        """The student presses an arrow. Returns the step info (or None if the episode is over)."""
        if self.over:
            self.new_episode()
            return None
        prev = self.state
        _, r, terminated, truncated, info = self.env.step(a)
        st = self.stats
        self.dret += self.gamma ** self.t * r
        self.t += 1
        self.ret += r
        self.state = self.env.state
        self.path.append(self.state)
        st.moves += 1
        st.actions_used.add(a)
        st.rewards_seen.add(r)
        if info["bumped"]:
            st.bumps += 1
        slippery = self.env.slip > 0
        if slippery:
            st.slip_moves += 1
            st.slips += int(info["slipped"])
        st.same_sa.setdefault((prev[0], prev[1], a, slippery), []).append(self.state[:2])
        self._note_position(self.state)
        if self.state[:2] == self.TARGET:
            st.reached_target = True
        self.last = dict(t=self.t, s=prev, a=a, actual=info["actual"], r=r, s2=self.state,
                         slipped=info["slipped"], bumped=info["bumped"])
        self.log.appendleft(self.last)
        self.message = ""
        if terminated or truncated:
            self.over = True
            st.episodes_done += 1
            st.ep_lens.append(self.t)
            cell = info["cell"]
            if cell in (GOAL, SMALL):
                st.goals += 1
                self.ending = "goal"
            elif cell == PIT:
                st.pits += 1
                self.ending = "pit"
            else:
                self.ending = "limit"
            if self.state_view == "key":
                st.key_view_episodes += 1
        self._update_alias()
        return self.last

    # -------------------------------------------------------------- clicks
    def click_cell(self, r, c):
        if (r, c) == self.state[:2]:
            self.stats.clicked_agent = True
            self.message = "That is the AGENT: the robot that chooses the moves."
        else:
            self.stats.clicked_env = True
            what = {"#": "a wall", "G": "the goal", "g": "an exit", "P": "the pit", "K": "the key",
                    "D": "the door", "C": "a coin"}.get(self.env.cell(r, c), "a floor square")
            self.message = f"That is {what}: part of the ENVIRONMENT, which the robot acts in."

    def toggle_highlight(self, sym):
        self.highlight = None if self.highlight == sym else sym
        self.stats.tuple_clicked.add(sym)

    def set_slippery(self, on):
        self.env.slip = 0.2 if on else 0.0

    def set_gamma(self, g):
        g = round(float(g), 2)
        self.gamma = g
        self.stats.gammas_tried.add(g)
        (_, left), (_, right) = corridor_values(g)
        if abs(left - right) > 1e-9:
            self.stats.decisions_seen.add("left" if left > right else "right")

    def sort_answer(self, i, label_index):
        """Chapter 1 sorting game. Returns True if right."""
        if content.SORT_SCENARIOS[i][1] == label_index:
            self.stats.sorted_ok.add(i)
            return True
        return False

    # -------------------------------------------------------------- text
    def state_text(self, s=None):
        r, c, k = s or self.state
        if self.state_view == "key":
            return f"({r}, {c}, {'has key' if k else 'no key'})"
        return f"({r}, {c})"

    def markov_warning(self):
        """True when (row, col) repeats with a different key status: not Markov."""
        r, c, k = self.state
        other = self.stats.pos_no_key if k else self.stats.pos_with_key
        return self.state_view == "pos" and self.env.has_key and (r, c) in other

    def transition_preview(self):
        a = self.preview_action if self.preview_action is not None else (
            self.last["a"] if self.last else 1)
        return a, self.env.transitions(self.state, a)

    def mdp_summary(self):
        env = self.env
        s_text = f"{env.n_states} states"
        if env.has_key:
            s_text += " (squares × has_key)"
        rewards = sorted({env.step_reward, env.goal_reward, env.pit_reward}
                         | ({env.small_reward} if any(SMALL in r for r in env.grid_rows()) else set())
                         | ({env.coin_reward} if env.has_coin else set()), reverse=True)
        if env.slip:
            p = f"{100 - env.slip * 100:.0f}% where you aim, {env.slip * 50:.0f}% each side"
        else:
            p = "deterministic: 100% where you aim"
        return {"S": s_text, "A": " ".join(ARROWS), "P": p,
                "R": ", ".join(fmt(x) for x in rewards), "γ": f"{self.gamma:g}"}

    def step_text(self, e):
        """Compact log line:  t=3  (0,2) → (0,3)  r=−1  slipped"""
        def short(s):
            if self.state_view == "key":
                return f"({s[0]},{s[1]},{'key' if s[2] else '-'})"
            return f"({s[0]},{s[1]})"
        extra = "  slipped" if e["slipped"] else "  bumped" if e["bumped"] else ""
        return (f"t={e['t']}  {short(e['s'])} {ARROWS[e['a']]} {short(e['s2'])}  "
                f"r={fmt(e['r'])}{extra}")


# ============================================================================
# Chapter 3
# ============================================================================
PIN_COLORS = [(123, 97, 255), (255, 106, 61), (14, 143, 138), (197, 139, 0)]


class LabSession:
    MAX_STEPS = 100

    def __init__(self):
        self.cfg = dict(content.DEFAULT_CFG)
        self.pins = []
        self.tags = {}
        self.map_name = "starter"
        self.rows = list(MAPS["starter"])
        self.goal_moved = False
        self.tested = None
        self.build_env()

    # ----------------------------------------------------------- set up
    def build_env(self):
        self.env = GridWorldEnv(self.rows, max_steps=self.MAX_STEPS, small_reward=2.0)
        self.apply_cfg()
        self.reset_learning()

    def load_map(self, name, rows=None):
        self.map_name = name
        self.rows = list(rows or MAPS[name])
        self.goal_moved = False
        self.tested = None
        self.build_env()

    def apply_cfg(self):
        c, env = self.cfg, self.env
        env.slip, env.step_reward, env.coin_reward = c["slip"], c["step_reward"], c["coin_reward"]
        if hasattr(self, "agent"):
            for k in ("alpha", "gamma", "epsilon", "decay_alpha", "replay", "reverse"):
                setattr(self.agent, k, c[k])

    def setup_experiment(self, exp):
        self.cfg = dict(content.DEFAULT_CFG, **exp["cfg"])
        self.tags = {}
        self.pins = []
        self.load_map(exp["map"])

    def reset_learning(self):
        c = self.cfg
        self.agent = QLearningAgent(self.env, alpha=c["alpha"], gamma=c["gamma"],
                                    epsilon=c["epsilon"], decay_alpha=c["decay_alpha"],
                                    replay=c["replay"], reverse=c["reverse"])
        self.returns, self.max_dq, self.frontier, self.greedy_ok = [], [], [], []
        self.solved_at = None
        self.first_goal = None
        self.runner = None
        self.watching = None             # "learn" | "greedy" while animating
        self.cur_state = self.env.start_state
        self.cur_path = [self.cur_state]
        self.greedy = greedy_path(self.env, self.agent.Q)
        self.message = "Learning reset: all Q-values are 0."

    # ----------------------------------------------------------- training
    @property
    def episodes(self):
        return len(self.returns)

    def train(self, n):
        """Train n episodes at full speed."""
        self.stop()
        for _ in range(n):
            self._finish(self.agent.run_episode(self.env, self.MAX_STEPS))
        self.cur_state = self.env.start_state
        self.cur_path = list(self.greedy["path"])   # show the policy it has learned so far
        self.message = f"Trained {n} episode{'s' if n != 1 else ''}."

    def watch_episode(self):
        self.stop()
        self.runner = self.agent.episode(self.env, self.MAX_STEPS)
        self.watching = "learn"
        self.cur_state = self.env.start_state
        self.cur_path = [self.cur_state]

    def watch_greedy(self):
        self.stop()
        self.runner = self._greedy_runner()
        self.watching = "greedy"
        self.cur_state = self.env.start_state
        self.cur_path = [self.cur_state]

    def _greedy_runner(self):
        """Follow the best Q-value in the real (possibly slippery) world. No learning."""
        env, Q = self.env, self.agent.Q
        env.reset()
        ret = 0.0
        for t in range(self.MAX_STEPS):
            s = env.state
            q = Q[env.state_index(s)]
            a = int(np.argmax(q))
            _, r, term, trunc, info = env.step(a)
            ret += r
            yield {"state": s, "action": a, "reward": r, "next": env.state, "info": info}
            if term or trunc:
                break
        cell = env.cell(*env.state[:2])
        end = {GOAL: "reached the goal", SMALL: "took the small exit", PIT: "fell in the pit"}.get(
            cell, f"was still wandering after {self.MAX_STEPS} moves")
        self.message = f"Greedy run: {end}. Return {fmt(ret)}."

    def tick(self):
        """Advance a watched episode by one step. Returns False when nothing is running."""
        if not self.runner:
            return False
        try:
            step = next(self.runner)
            self.cur_state = step["next"]
            self.cur_path.append(self.cur_state)
            return True
        except StopIteration:
            if self.watching == "learn":
                self._finish(self.agent.last)
                self.message = (f"Episode {self.episodes}: {self.agent.last['end']}, "
                                f"return {fmt(self.agent.last['return'])}.")
            self.runner = None
            self.watching = None
            return False

    def stop(self):
        if self.runner and self.watching == "learn":
            self.runner.close()   # abandon a half-watched learning episode (its updates stay)
        self.runner = None
        self.watching = None

    def _finish(self, summary):
        self.returns.append(summary["return"])
        self.max_dq.append(summary["max_dq"])
        self.frontier.append(self.knows_the_way())
        self.greedy = greedy_path(self.env, self.agent.Q)
        ok = self.greedy["outcome"] == "goal"
        self.greedy_ok.append(ok)
        if ok and self.solved_at is None:
            self.solved_at = self.episodes
        if summary["end"] == "goal" and self.first_goal is None:
            self.first_goal = self.episodes
        self._tag()

    def _tag(self):
        c = self.cfg
        names = ["all",
                 "eps0" if c["epsilon"] == 0 else ("eps1" if c["epsilon"] >= 0.9 else "eps_mid"),
                 "replay1" if c["replay"] > 0 else "replay0",
                 "slip1" if c["slip"] > 0 else "slip0",
                 "rev1" if c["reverse"] else "rev0"]
        if c["decay_alpha"]:
            names.append("alpha_decay")
        elif c["alpha"] >= 0.99:
            names.append("alpha1")
        if self.env.has_coin:
            names.append("coin_hi" if c["coin_reward"] >= 2 else
                         "coin0" if c["coin_reward"] <= 0 else "coin_mid")
        if self.goal_moved:
            names.append("after_move")
        for n in names:
            self.tags[n] = self.tags.get(n, 0) + 1

    # ----------------------------------------------------------- readouts
    def knows_the_way(self):
        """Squares whose best Q-value is above 0."""
        return int(sum(1 for s in self.env.states()
                       if self.agent.Q[self.env.state_index(s)].max() > 1e-9))

    def greedy_text(self):
        g = self.greedy
        return {"goal": f"reaches the goal in {g['steps']} moves",
                "small": f"takes the small exit in {g['steps']} moves",
                "pit": "walks into the pit",
                "loop": "goes round in a loop",
                "unknown": "not learned yet"}[g["outcome"]]

    def part_progress(self, exp):
        out = []
        for label, tag, need in exp["parts"]:
            have = (1 if self.tested else 0) if tag == "tested" else self.tags.get(tag, 0)
            out.append((label, min(have, need), need))
        return out

    def experiment_done(self, exp):
        return all(h >= n for _, h, n in self.part_progress(exp))

    # ----------------------------------------------------------- actions
    def pin(self):
        c = self.cfg
        alpha = "1/visits" if c["decay_alpha"] else f"{c['alpha']:g}"
        label = f"ε {c['epsilon']:g}, α {alpha}, slip {c['slip']:g}"
        if c["replay"]:
            label += f", replay {c['replay']}"
        if c["reverse"]:
            label += ", backwards"
        if self.env.has_coin:
            label += f", coin {c['coin_reward']:g}"
        if self.solved_at:
            label += f" (solved ep {self.solved_at})"
        color = PIN_COLORS[len(self.pins) % len(PIN_COLORS)]
        self.pins = (self.pins + [dict(label=label, returns=list(self.returns),
                                       second={"dq": list(self.max_dq),
                                               "frontier": list(self.frontier)},
                                       color=color)])[-4:]
        self.message = f"Pinned: {label}"

    def move_goal(self):
        """Adaptation experiment: swap between the starter maze and the moved-goal maze."""
        self.stop()
        if self.map_name not in ("starter", "moved_goal"):
            self.message = "Moving the goal works on the starter maze."
            return
        self.goal_moved = not self.goal_moved
        self.map_name = "moved_goal" if self.goal_moved else "starter"
        self.rows = list(MAPS[self.map_name])
        self.env.set_grid(self.rows)      # same size, Q-table kept
        self.greedy = greedy_path(self.env, self.agent.Q)
        self.cur_state = self.env.start_state
        self.cur_path = [self.cur_state]
        self.message = ("The goal moved to the top row. The Q-table still remembers the old world."
                        if self.goal_moved else "The goal is back in its old place.")

    def test_layout(self):
        """Generalisation experiment: use this Q-table, unchanged, on a different maze."""
        self.stop()
        new = GridWorldEnv(MAPS["new_layout"])
        if (new.rows, new.cols) != (self.env.rows, self.env.cols):
            self.message = "The test maze must be the same size: load the Starter maze first."
            return
        g = greedy_path(new, self.agent.Q)
        last = g["path"][-1]
        text = {"goal": "It reached the goal. Lucky this time: the old arrows happened to fit.",
                "pit": "It walked into the pit.",
                "small": "It took a small exit.",
                "unknown": (f"It reached square ({last[0]}, {last[1]}), which it never visited "
                            "in training, so every Q-value there is 0: it has no idea."),
                "loop": (f"It got stuck at ({last[0]}, {last[1]}), "
                         + ("bumping into a wall forever." if g.get("bumped")
                            else "walking in a loop."))}[g["outcome"]]
        self.tested = dict(env=new, path=g["path"], outcome=g["outcome"], text=text)
        self.message = "New layout: " + text

    # ----------------------------------------------------------- map editor
    BRUSHES = [(".", "Floor"), ("#", "Wall"), ("S", "Start"), ("G", "Goal +10"),
               ("g", "Exit +2"), ("P", "Pit −10"), ("C", "Coin")]

    def paint(self, r, c, ch):
        rows = [list(x) for x in self.rows]
        if rows[r][c] == "S" and ch != "S":
            self.message = "Every map needs a start. Place a new S somewhere else first."
            return
        if ch == "S":
            rows = [["." if x == "S" else x for x in row] for row in rows]
        rows[r][c] = ch
        self.rows = ["".join(x) for x in rows]
        self.map_name = "custom"
        self.goal_moved = False
        self.tested = None
        self.build_env()
        self.message = "Map changed: learning reset."

    def resize(self, d_rows, d_cols):
        R = min(8, max(3, len(self.rows) + d_rows))
        C = min(10, max(3, len(self.rows[0]) + d_cols))
        rows = [list(r[:C].ljust(C, ".")) for r in self.rows[:R]]
        while len(rows) < R:
            rows.append(["."] * C)
        if not any("S" in r for r in rows):
            rows[0][0] = "S"
        self.rows = ["".join(r) for r in rows]
        self.map_name = "custom"
        self.build_env()
        self.message = f"Map is now {R} × {C}: learning reset."


# ============================================================================
# Progress
# ============================================================================
class Progress:
    def __init__(self, path="gridbot_progress.json"):
        self.path = path
        self.task, self.done, self.answer, self.predict = {}, {}, {}, {}
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            self.task = data.get("task", {})
            self.done = data.get("done", {})
            self.answer = data.get("answer", {})
            self.predict = data.get("predict", {})
        except (OSError, ValueError):
            pass

    def save(self):
        try:
            with open(self.path, "w", encoding="utf-8") as f:
                json.dump({"task": self.task, "done": self.done, "answer": self.answer,
                           "predict": self.predict}, f, indent=1)
        except OSError:
            pass

    def count(self, chapter=None):
        ids = [m["id"] for m in content.MISSIONS if chapter in (None, m["chapter"])]
        if chapter in (None, 3):
            ids += [e["id"] for e in content.EXPERIMENTS]
        return sum(1 for i in ids if self.done.get(i)), len(ids)

    def reset(self):
        self.task, self.done, self.answer, self.predict = {}, {}, {}, {}
        self.save()

    def export_markdown(self, path="my_answers.md"):
        lines = ["# Gridbot: my answers", ""]
        for ch in (1, 2):
            lines += [f"## Chapter {ch}: {content.CHAPTER_TITLES[ch]}", ""]
            for m in content.MISSIONS:
                if m["chapter"] != ch:
                    continue
                mark = "x" if self.done.get(m["id"]) else " "
                lines.append(f"- [{mark}] **{m['question']}**")
                if m["id"] in self.answer:
                    lines.append(f"  - My answer: {self.answer[m['id']]}")
            lines.append("")
        lines += ["## Chapter 3: Research lab", ""]
        for e in content.EXPERIMENTS:
            mark = "x" if self.done.get(e["id"]) else " "
            lines.append(f"- [{mark}] **{e['question']}**")
            if e["id"] in self.predict:
                text, ok = self.predict[e["id"]]
                lines.append(f"  - My prediction: {text} ({'right' if ok else 'not quite'})")
            if self.done.get(e["id"]):
                lines.append(f"  - Takeaway: {' '.join(e['take'])}")
        try:
            with open(path, "w", encoding="utf-8") as f:
                f.write("\n".join(lines) + "\n")
            return os.path.abspath(path)
        except OSError:
            return None
