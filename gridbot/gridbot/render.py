"""Drawing the board, the robot, Q-values, the agent–environment loop and charts."""
from __future__ import annotations

import math
from collections import deque

import numpy as np
import pygame

from .env import DELTAS, TERMINAL_CELLS
from .session import fmt
from .ui import (BAD, CARD, DOOR, EDGE, FOG, GOLD, GOOD, INK, LID, LINE, MUTED, PANEL, TILE,
                 WALL, WHITE, mix)


class Board:
    """Remembers where it was last drawn, so clicks can be turned into squares."""

    def __init__(self):
        self.cs, self.ox, self.oy, self.rows, self.cols = 1, 0, 0, 1, 1

    def cell_at(self, pos):
        c = (pos[0] - self.ox) // self.cs
        r = (pos[1] - self.oy) // self.cs
        if 0 <= r < self.rows and 0 <= c < self.cols:
            return int(r), int(c)
        return None

    def center(self, r, c):
        return (self.ox + c * self.cs + self.cs // 2, self.oy + r * self.cs + self.cs // 2)

    # ------------------------------------------------------------------ draw
    def draw(self, surf, ui, rect, env, state, *, path=None, Q=None, fog=False, highlight=None,
             probs=None, numbers=False, gamma=0.9, show_rewards=False):
        rect = pygame.Rect(rect)
        cs = int(min(rect.w / env.cols, rect.h / env.rows))
        self.cs, self.rows, self.cols = cs, env.rows, env.cols
        self.ox = rect.x + (rect.w - cs * env.cols) // 2
        self.oy = rect.y + (rect.h - cs * env.rows) // 2
        pad = max(2, cs // 28)
        qmax = max(1.0, float(np.abs(Q).max())) if Q is not None else 1.0
        has_key = bool(state and state[2])
        hidden = (lambda r, c: abs(r - state[0]) > 1 or abs(c - state[1]) > 1) if fog else (
            lambda r, c: False)
        dist = _distances(env, state) if highlight == "γ" else {}

        for r in range(env.rows):
            for c in range(env.cols):
                x, y = self.ox + c * cs, self.oy + r * cs
                box = pygame.Rect(x + pad, y + pad, cs - 2 * pad, cs - 2 * pad)
                ch = env.grid[r][c]
                if hidden(r, c):
                    pygame.draw.rect(surf, FOG, box, border_radius=cs // 8)
                    ui.text(surf, "?", box.center, max(12, cs // 4), mix(FOG, INK, .35), True,
                            anchor="center")
                    continue
                if ch == "#":
                    pygame.draw.rect(surf, WALL, box, border_radius=cs // 8)
                    pygame.draw.rect(surf, mix(WALL, WHITE, .18),
                                     (box.x + 4, box.y + 4, box.w - 8, max(3, cs // 14)),
                                     border_radius=3)
                    continue
                if ch in ("G", "g"):
                    pygame.draw.rect(surf, GOLD if ch == "G" else mix(GOLD, TILE, .5), box,
                                     border_radius=cs // 8)
                    val = env.goal_reward if ch == "G" else env.small_reward
                    ui.text(surf, fmt(val), (box.centerx, box.centery - cs // 14), max(13, cs // 4),
                            INK, True, anchor="center")
                    ui.text(surf, "goal" if ch == "G" else "exit",
                            (box.centerx, box.centery + cs // 5), max(10, cs // 8), INK,
                            anchor="center")
                    continue
                if ch == "P":
                    pygame.draw.rect(surf, TILE, box, border_radius=cs // 8)
                    for i in range(6, 0, -1):
                        pygame.draw.circle(surf, mix((12, 10, 18), TILE, (i - 1) / 7),
                                           box.center, int(box.w * .45 * i / 6))
                    ui.text(surf, fmt(env.pit_reward), box.center, max(12, cs // 5), WHITE, True,
                            anchor="center")
                    continue
                pygame.draw.rect(surf, TILE, box, border_radius=cs // 8)
                if Q is not None:
                    _q_triangles(surf, ui, box, Q[env.state_index((r, c, 0))], qmax, numbers, cs)
                if ch == "S":
                    ui.text(surf, "S", (box.x + 5, box.y + 3), max(11, cs // 8), MUTED, True)
                elif ch == "K" and not has_key:
                    _key(surf, box.center, cs)
                elif ch == "D":
                    _door(surf, box, cs, opened=has_key)
                elif ch == "C":
                    pygame.draw.circle(surf, GOLD, box.center, cs // 5)
                    pygame.draw.circle(surf, INK, box.center, cs // 5, 2)
                    ui.text(surf, fmt(env.coin_reward), box.center, max(10, cs // 8), INK, True,
                            anchor="center")
                if show_rewards and ch in ".SKC":
                    val = env.coin_reward if ch == "C" else env.step_reward
                    ui.text(surf, f"r = {fmt(val)}", (box.centerx, box.bottom - 4),
                            max(10, cs // 9), BAD if val < 0 else GOOD, True, anchor="midbottom")
                if highlight == "γ" and (r, c) in dist and dist[(r, c)] > 0:
                    ui.text(surf, f"×{gamma ** (dist[(r, c)] - 1):.2f}",
                            (box.centerx, box.bottom - 4), max(10, cs // 9), GOOD, True,
                            anchor="midbottom")

        if highlight == "S":
            for (r, c, k) in env.states():
                if k == 0:
                    pygame.draw.rect(surf, GOOD, (self.ox + c * cs + 1, self.oy + r * cs + 1,
                                                  cs - 2, cs - 2), 3, border_radius=cs // 8)
        if path and len(path) > 1:
            pts = [self.center(s[0], s[1]) for s in path]
            pygame.draw.lines(surf, mix(LID, TILE, .35), False, pts,
                              3 if Q is not None else max(3, cs // 12))
        if probs:
            self._probs(surf, ui, state, probs, cs)
        if state is not None:
            if highlight == "A":
                cx, cy = self.center(state[0], state[1])
                for dr, dc in DELTAS:
                    _arrow(surf, GOOD, (cx + dc * cs * .33, cy + dr * cs * .33),
                           (cx + dc * cs * .62, cy + dr * cs * .62), max(3, cs // 18))
            draw_robot(surf, self.center(state[0], state[1]), cs, has_key)

    def _probs(self, surf, ui, state, probs, cs):
        cx, cy = self.center(state[0], state[1])
        for p, nxt, _, _ in probs:
            tx, ty = self.center(nxt[0], nxt[1])
            if (tx, ty) != (cx, cy):
                _arrow(surf, INK, (cx + (tx - cx) * .3, cy + (ty - cy) * .3),
                       (cx + (tx - cx) * .78, cy + (ty - cy) * .78), max(2, cs // 26))
            label = f"{p * 100:.0f}%"
            w = ui.text_width(label, max(11, cs // 7), True) + 12
            pill = pygame.Rect(0, 0, w, max(18, cs // 5))
            pill.center = (tx, int(ty - cs * .34)) if (tx, ty) != (cx, cy) else (cx, int(cy + cs * .36))
            pygame.draw.rect(surf, INK, pill, border_radius=pill.h // 2)
            ui.text(surf, label, pill.center, max(11, cs // 7), WHITE, True, anchor="center")


def _distances(env, state):
    """Moves needed to reach each square from the robot (used for the γ highlight)."""
    if state is None:
        return {}
    start = state
    seen = {start[:2]: 0}
    queue = deque([start])
    while queue:
        s = queue.popleft()
        if env.is_terminal(s) and s != start:
            continue
        for a in range(4):
            nxt, bumped = env.move(s, a)
            if not bumped and nxt[:2] not in seen:
                seen[nxt[:2]] = seen[s[:2]] + 1
                queue.append(nxt)
    return seen


def _q_triangles(surf, ui, box, q, qmax, numbers, cs):
    cx, cy = box.center
    corners = [(box.topleft, box.topright), (box.topright, box.bottomright),
               (box.bottomright, box.bottomleft), (box.bottomleft, box.topleft)]
    for a, (p1, p2) in enumerate(corners):
        v = float(q[a])
        t = v / qmax
        col = mix(TILE, GOOD, min(1, t) * .9) if t >= 0 else mix(TILE, BAD, min(1, -t) * .9)
        pygame.draw.polygon(surf, col, [(cx, cy), p1, p2])
        pygame.draw.polygon(surf, mix(TILE, LINE, .6), [(cx, cy), p1, p2], 1)
        if numbers and cs >= 52 and abs(v) >= 0.05:
            dr, dc = DELTAS[a]
            label = f"{v:.0f}" if abs(v) >= 10 else f"{v:.1f}"
            fs = 11
            pos = (cx + dc * box.w * .31, cy + dr * box.h * .35)
            w = ui.text_width(label, fs, True) + 4
            pill = pygame.Rect(0, 0, w, ui.font(fs, True).get_height())
            pill.center = pos
            pygame.draw.rect(surf, mix(col, WHITE, .55), pill, border_radius=4)
            ui.text(surf, label, pos, fs, INK, True, anchor="center")
    if np.any(q):
        best = int(np.argmax(q))
        dr, dc = DELTAS[best]
        _arrow(surf, INK, (cx - dc * cs * .14, cy - dr * cs * .14),
               (cx + dc * cs * .2, cy + dr * cs * .2), max(2, cs // 22))


def _arrow(surf, color, a, b, width):
    pygame.draw.line(surf, color, a, b, width)
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    size = width * 3 + 4
    left = (b[0] - size * math.cos(ang - .5), b[1] - size * math.sin(ang - .5))
    right = (b[0] - size * math.cos(ang + .5), b[1] - size * math.sin(ang + .5))
    pygame.draw.polygon(surf, color, [b, left, right])


def _key(surf, center, cs):
    x, y = center
    r = max(5, cs // 9)
    pygame.draw.circle(surf, GOLD, (x - r, y), r)
    pygame.draw.circle(surf, INK, (x - r, y), r, 2)
    pygame.draw.line(surf, INK, (x, y), (x + r * 2, y), 3)
    pygame.draw.line(surf, INK, (x + r * 2, y), (x + r * 2, y + r), 3)
    pygame.draw.line(surf, INK, (x + r, y), (x + r, y + r * 0.7), 3)


def _door(surf, box, cs, opened):
    if opened:
        pygame.draw.rect(surf, DOOR, box, 3, border_radius=cs // 8)
        return
    pygame.draw.rect(surf, DOOR, box, border_radius=cs // 8)
    pygame.draw.rect(surf, mix(DOOR, WHITE, .2), box.inflate(-cs // 4, -cs // 4), 2,
                     border_radius=4)
    pygame.draw.circle(surf, GOLD, (box.right - cs // 5, box.centery), max(3, cs // 18))


def draw_robot(surf, center, cs, has_key=False):
    cx, cy = center
    w, h = int(cs * .5), int(cs * .42)
    shadow = pygame.Rect(0, 0, int(w * .9), max(4, cs // 12))
    shadow.center = (cx, cy + h // 2 + cs // 14)
    pygame.draw.ellipse(surf, mix(TILE, INK, .25), shadow)
    top = cy - h // 2
    pygame.draw.line(surf, INK, (cx, top), (cx, top - cs // 9), max(2, cs // 30))
    pygame.draw.circle(surf, GOLD, (cx, top - cs // 9), max(3, cs // 20))
    body = pygame.Rect(cx - w // 2, top, w, h)
    pygame.draw.rect(surf, LID, body, border_radius=max(4, cs // 10))
    pygame.draw.rect(surf, INK, body, max(1, cs // 40), border_radius=max(4, cs // 10))
    face = pygame.Rect(0, 0, int(w * .72), int(h * .5))
    face.center = (cx, cy - h // 10)
    pygame.draw.rect(surf, WHITE, face, border_radius=max(3, cs // 16))
    for dx in (-1, 1):
        pygame.draw.circle(surf, INK, (cx + dx * w // 6, face.centery), max(2, cs // 24))
    if has_key:
        pygame.draw.circle(surf, GOLD, (body.right - cs // 12, body.bottom - cs // 12),
                           max(3, cs // 16))
        pygame.draw.circle(surf, INK, (body.right - cs // 12, body.bottom - cs // 12),
                           max(3, cs // 16), 1)


# ---------------------------------------------------------------------- loop
def draw_loop(surf, ui, rect, last, pulse, state_text):
    """Agent box ⇄ Environment box. pulse in [0, 1): 0-.5 lights the action, .5-1 the reply."""
    rect = pygame.Rect(rect)
    bw, bh = int(rect.w * .34), int(rect.h * .46)
    agent = pygame.Rect(rect.x, rect.centery - bh // 2, bw, bh)
    env = pygame.Rect(rect.right - bw, rect.centery - bh // 2, bw, bh)
    for box, name, sub in ((agent, "Agent", "the robot"), (env, "Environment", "the grid")):
        pygame.draw.rect(surf, CARD, box, border_radius=12)
        pygame.draw.rect(surf, INK, box, 2, border_radius=12)
        ui.text(surf, name, (box.centerx, box.centery - 10), 14, INK, True, anchor="center")
        ui.text(surf, sub, (box.centerx, box.centery + 12), 12, MUTED, anchor="center")
    act_on = last is not None and 0 <= pulse < .5
    rep_on = last is not None and .5 <= pulse < 1
    top = _curve((agent.right, agent.y + bh * .3), (env.x, env.y + bh * .3), -rect.h * .32)
    bot = _curve((env.x, env.bottom - bh * .3), (agent.right, agent.bottom - bh * .3), rect.h * .32)
    for pts, on in ((top, act_on), (bot, rep_on)):
        col = LID if on else mix(LINE, INK, .3)
        pygame.draw.lines(surf, col, False, pts, 5 if on else 3)
        _arrow(surf, col, pts[-3], pts[-1], 5 if on else 3)
    if last:
        from .env import ARROWS
        a_lab = f"action a_t = {ARROWS[last['a']]}"
        r_lab = f"state s_t+1 = {state_text(last['s2'])},  reward = {fmt(last['r'])}"
    else:
        a_lab, r_lab = "action a_t", "next state s_t+1 and reward r_t+1"
    ui.text(surf, a_lab, (rect.centerx, rect.y + 2), 14, LID if act_on else INK, True,
            anchor="midtop")
    ui.text(surf, r_lab, (rect.centerx, rect.bottom - 2), 13, LID if rep_on else INK, True,
            anchor="midbottom")


def _curve(a, b, bulge, n=16):
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + bulge
    return [((1 - t) ** 2 * a[0] + 2 * (1 - t) * t * mx + t * t * b[0],
             (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * my + t * t * b[1])
            for t in (i / n for i in range(n + 1))]


# ---------------------------------------------------------------------- chart
def moving_average(xs, w=20):
    out, total, q = [], 0.0, deque()
    for x in xs:
        q.append(x)
        total += x
        if len(q) > w:
            total -= q.popleft()
        out.append(total / len(q))
    return out


def draw_chart(surf, ui, rect, title, series, min_x=50, note=None):
    """series: list of dict(data, color, width, label)."""
    rect = pygame.Rect(rect)
    pygame.draw.rect(surf, CARD, rect, border_radius=12)
    pygame.draw.rect(surf, EDGE, rect, 1, border_radius=12)
    ui.text(surf, title, (rect.x + 12, rect.y + 8), 14, INK, True)
    plot = pygame.Rect(rect.x + 52, rect.y + 40, rect.w - 66, rect.h - 88)
    vals = [v for s in series for v in s["data"] if v is not None and math.isfinite(v)]
    n = max([min_x] + [len(s["data"]) for s in series])
    if not vals:
        ui.text(surf, note or "Train to see this chart", plot.center, 14, MUTED, anchor="center")
        return
    lo, hi = min(vals + [0]), max(vals + [0])
    if hi - lo < 1e-9:
        hi += 1
    X = lambda i: plot.x + plot.w * i / max(1, n - 1)
    Y = lambda v: plot.bottom - plot.h * (v - lo) / (hi - lo)
    used = []
    for v in (hi, lo, 0):                              # labelled gridlines (skip crowded labels)
        pygame.draw.line(surf, EDGE if v == 0 else LINE, (plot.x, Y(v)), (plot.right, Y(v)),
                         2 if v == 0 else 1)
        if all(abs(Y(v) - u) >= 14 for u in used):
            used.append(Y(v))
            ui.text(surf, f"{v:.3g}", (plot.x - 6, Y(v)), 12, INK if v == 0 else MUTED,
                    anchor="midright")
    pygame.draw.line(surf, EDGE, (plot.x, plot.y), (plot.x, plot.bottom), 1)
    ui.text(surf, "episode", (plot.centerx, plot.bottom + 4), 12, MUTED, anchor="midtop")
    ui.text(surf, f"{n}", (plot.right, plot.bottom + 4), 12, MUTED, anchor="topright")
    for s in series:
        pts = [(X(i), Y(v)) for i, v in enumerate(s["data"]) if v is not None]
        if len(pts) >= 2:
            pygame.draw.lines(surf, s["color"], False, pts, s.get("width", 2))
        elif len(pts) == 1:
            pygame.draw.circle(surf, s["color"], (int(pts[0][0]), int(pts[0][1])), 3)
    x = rect.x + 12
    for s in series:
        if s.get("label"):
            pygame.draw.line(surf, s["color"], (x, rect.bottom - 14), (x + 16, rect.bottom - 14), 4)
            r = ui.text(surf, s["label"], (x + 22, rect.bottom - 14), 12, INK, anchor="midleft")
            x = r.right + 14
            if x > rect.right - 40:
                break
