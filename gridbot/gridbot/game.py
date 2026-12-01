"""The Pygame window: header, Chapters 1–2 (PlayScene) and Chapter 3 (LabScene)."""
from __future__ import annotations

import random

import pygame

from . import content
from .env import ARROWS, GridWorldEnv
from .maps import LAB_MAPS, MAP_TITLES, MAPS
from .render import Board, draw_chart, draw_loop, moving_average
from .session import LabSession, PlaySession, Progress, corridor_values, fmt
from .ui import (BAD, BAD_SOFT, BG, CARD, EDGE, GOOD, GOOD_SOFT, INK, LID, LINE, MUTED, PANEL, TILE,
                 UI, WHITE, Scroll, mix)

W, H = 1280, 800
KEY_ACTIONS = {pygame.K_UP: 0, pygame.K_w: 0, pygame.K_RIGHT: 1, pygame.K_d: 1,
               pygame.K_DOWN: 2, pygame.K_s: 2, pygame.K_LEFT: 3, pygame.K_a: 3}


class App:
    def __init__(self, progress_path="gridbot_progress.json"):
        pygame.init()
        pygame.display.set_caption("Gridbot: learn reinforcement learning by playing")
        self.screen = pygame.display.set_mode((W, H), pygame.SCALED | pygame.RESIZABLE)
        self.clock = pygame.time.Clock()
        self.ui = UI()
        self.progress = Progress(progress_path)
        self.chapter = 1
        self.play = PlayScene(self)
        self.lab = LabScene(self)
        self.toast, self.toast_left = "", 0.0
        self.confirm_reset = False
        self.running = True
        self.play.open_chapter(1)

    def say(self, msg, secs=3.5):
        self.toast, self.toast_left = msg, secs

    def set_chapter(self, ch):
        if ch == self.chapter:
            return
        self.chapter = ch
        if ch == 3:
            self.lab.open_chapter()
        else:
            self.play.open_chapter(ch)

    # ---------------------------------------------------------------- loop
    def frame(self):
        dt = self.clock.tick(60) / 1000
        events = pygame.event.get()
        for e in events:
            if e.type == pygame.QUIT:
                self.running = False
        self.ui.begin(events)
        self.screen.fill(BG)
        scene = self.lab if self.chapter == 3 else self.play
        scene.update(dt)
        scene.draw(self.screen)
        self.draw_header()
        self.draw_toast(dt)
        pygame.display.flip()

    def run(self):
        while self.running:
            self.frame()
        pygame.quit()

    # ---------------------------------------------------------------- header
    def draw_header(self):
        ui, s = self.ui, self.screen
        pygame.draw.rect(s, LID, (0, 0, W, 64))
        ui.text(s, "Gridbot", (24, 10), 28, INK, True)
        done, total = self.progress.count()
        ui.text(s, f"Learn RL by playing  ·  {done} of {total} answered",
                (24, 42), 13, INK)
        x = 470
        for ch in (1, 2, 3):
            d, t = self.progress.count(ch)
            label = f"{ch}  {content.CHAPTER_TITLES[ch]}   {d}/{t}"
            r = pygame.Rect(x, 12, 180, 40)
            if ui.button(s, r, label, "chip", selected=self.chapter == ch, size=14):
                self.set_chapter(ch)
            x += 188
        if ui.button(s, (x + 6, 12, 110, 40), "Save answers", "ghost", size=13):
            path = self.progress.export_markdown()
            self.say(f"Saved to {path}" if path else "Could not write my_answers.md here.", 6)
        label = "Sure? Click again" if self.confirm_reset else "Reset progress"
        if ui.button(s, (x + 124, 12, W - 16 - (x + 124), 40), label, "ghost", size=12):
            if self.confirm_reset:
                self.progress.reset()
                self.play.forget()
                self.say("Progress reset.")
            self.confirm_reset = not self.confirm_reset

    def draw_toast(self, dt):
        if self.toast_left <= 0:
            return
        self.toast_left -= dt
        ui, s = self.ui, self.screen
        w = min(900, ui.text_width(self.toast, 15, True) + 40)
        r = pygame.Rect(0, 0, w, 40)
        r.midbottom = (W // 2, H - 14)
        pygame.draw.rect(s, INK, r, border_radius=20)
        ui.text(s, self.toast, r.center, 15, WHITE, True, anchor="center")


# ============================================================================
# Chapters 1 and 2: the student is the agent
# ============================================================================
class PlayScene:
    BOARD = pygame.Rect(24, 128, 640, 372)
    CARD = pygame.Rect(688, 128, 568, 660)

    def __init__(self, app):
        self.app, self.ui = app, app.ui
        self.board, self.obs_board, self.scroll = Board(), Board(), Scroll()
        self.session = self.mission = None
        self.pulse = 1.0
        self.peek = False
        self.forget()

    def forget(self):
        self.quiz_state, self.match_sel, self.match_checked, self.sort_feedback = {}, {}, {}, {}
        self.match_order = {}

    @property
    def P(self):
        return self.app.progress

    def missions(self):
        return [m for m in content.MISSIONS if m["chapter"] == self.app.chapter]

    def open_chapter(self, ch):
        ms = [m for m in content.MISSIONS if m["chapter"] == ch]
        self.open(next((m for m in ms if not self.P.done.get(m["id"])), ms[0]))

    def open(self, m):
        self.mission = m
        self.session = PlaySession(m)
        self.scroll.reset()
        self.pulse = 1.0
        self.peek = False
        self.sort_feedback = {}

    # ---------------------------------------------------------------- input
    def update(self, dt):
        self.pulse = min(1.0, self.pulse + dt / 1.1)
        s = self.session
        for e in self.ui.keys:
            if e.key in KEY_ACTIONS:
                self.move(KEY_ACTIONS[e.key])
            elif e.key in (pygame.K_n, pygame.K_RETURN, pygame.K_SPACE) and s.over:
                s.new_episode()
            elif e.key == pygame.K_b:
                s.new_episode()

    def move(self, a):
        if self.session.act(a) is not None:
            self.pulse = 0.0
        self.check_task()

    def check_task(self):
        m, P = self.mission, self.P
        if not P.task.get(m["id"]) and m["done"](self.session.stats, self.session):
            P.task[m["id"]] = True
            P.save()
            self.app.say("Task done! The question below is unlocked.")

    # ---------------------------------------------------------------- draw
    def draw(self, surf):
        ui, s = self.ui, self.session
        self.draw_chips(surf)
        env = s.env
        probs = None
        if "tally" in self.mission.get("tools", []) or s.highlight == "P":
            probs = s.transition_preview()[1]
        pygame.draw.rect(surf, CARD, self.BOARD.inflate(16, 16), border_radius=16)
        self.board.draw(surf, ui, self.BOARD, env, s.state, path=s.path,
                        fog=env.fog and not self.peek, highlight=s.highlight, probs=probs,
                        gamma=s.gamma, show_rewards=s.highlight == "R")
        if ui.clicked(self.BOARD):
            cell = self.board.cell_at(ui.click)
            if cell:
                s.click_cell(*cell)
                self.check_task()
        if s.over:
            self.draw_banner(surf)
        self.draw_controls(surf)
        self.draw_hud(surf)
        self.draw_card(surf)

    def draw_chips(self, surf):
        ui, ms = self.ui, self.missions()
        gap, x = 8, 24
        w = (W - 48 - gap * (len(ms) - 1)) / len(ms)
        for i, m in enumerate(ms):
            r = pygame.Rect(int(x), 76, int(w), 40)
            sel = m is self.mission
            if ui.button(surf, r, f"{i + 1}  {m['short']}", "chip", selected=sel, size=13):
                self.open(m)
            if self.P.done.get(m["id"]):
                ui.tick(surf, (r.right - 14, r.centery), 6, WHITE if sel else GOOD)
            x += w + gap

    def draw_banner(self, surf):
        ui, s = self.ui, self.session
        r = pygame.Rect(self.BOARD.x, self.BOARD.bottom - 78, self.BOARD.w, 78)
        pygame.draw.rect(surf, INK, r, border_radius=12)
        what = {"goal": "reached the goal", "pit": "fell in the pit",
                "limit": "hit the step limit"}[s.ending]
        ui.text(surf, f"Terminal state: the robot {what}.", (r.x + 16, r.y + 9), 16, WHITE, True)
        ui.text(surf, f"Episode {s.episode} ended after {s.t} time steps.  Return {fmt(s.ret)}.",
                (r.x + 16, r.y + 33), 14, WHITE)
        ui.text(surf, "Press N, Enter or any arrow to start the next episode.",
                (r.x + 16, r.y + 54), 13, mix(WHITE, INK, .3))

    def draw_controls(self, surf):
        ui, s = self.ui, self.session
        y = 516
        s.preview_action = None
        x = 24
        for a in (3, 0, 2, 1):
            r = pygame.Rect(x, y, 56, 44)
            if ui.hovered(r):
                s.preview_action = a
            if ui.button(surf, r, ARROWS[a], size=22):
                self.move(a)
            x += 62
        if ui.button(surf, (x + 10, y, 170, 44), "Next episode (N)", "primary", enabled=s.over):
            s.new_episode()
        if ui.button(surf, (x + 188, y, 170, 44), "Back to start (B)"):
            s.new_episode()
        msg = s.message or ("Use the arrow keys (or WASD) or the buttons to move the robot.")
        ui.text(surf, msg, (24, y + 54), 13, MUTED if not s.message else INK, bool(s.message))

    def draw_hud(self, surf):
        ui, s = self.ui, self.session
        last = s.last
        act = "-"
        if last:
            act = ARROWS[last["a"]]
            if last["slipped"]:
                act += f"  (slipped {ARROWS[last['actual']]})"
            elif last["bumped"]:
                act += "  (bumped)"
        fields = [("Episode", str(s.episode)), ("Time step t", str(s.t)),
                  ("State", s.state_text()), ("Last action", act),
                  ("Last reward", fmt(last["r"]) if last and not (s.t == 0) else "-"),
                  ("Return (sum of rewards)" if self.app.chapter == 1 else
                   "Return  /  discounted",
                   fmt(s.ret) if self.app.chapter == 1 else f"{fmt(s.ret)}  /  {fmt(round(s.dret, 2))}")]
        y0 = 598
        for i, (k, v) in enumerate(fields):
            x = 24 + (i % 3) * 216
            y = y0 + (i // 3) * 40
            ui.text(surf, k, (x, y), 12, MUTED)
            ui.text(surf, v, (x, y + 15), 17, INK, True)
        draw_loop(surf, ui, pygame.Rect(24, 690, 340, 98), s.last, self.pulse, s.state_text)
        ui.text(surf, "What happened (newest first)", (384, 684), 13, MUTED, True)
        for i, e in enumerate(list(s.log)[:5]):
            ui.text(surf, s.step_text(e), (384, 704 + i * 17), 12, INK if i == 0 else MUTED,
                    bold=(i == 0))

    # ---------------------------------------------------------------- card
    def draw_card(self, surf):
        ui, m, s, P = self.ui, self.mission, self.session, self.P
        pygame.draw.rect(surf, CARD, self.CARD, border_radius=16)
        pygame.draw.rect(surf, LINE, self.CARD, 1, border_radius=16)
        inner = self.CARD.inflate(-36, -28)
        y = self.scroll.begin(ui, surf, inner)
        x, w = inner.x, inner.w - 12
        ms = self.missions()
        ui.text(surf, f"Chapter {m['chapter']} · Question {ms.index(m) + 1} of {len(ms)}",
                (x, y), 13, MUTED)
        y = ui.para(surf, m["question"], x, y + 22, w, 21, INK, True) + 10

        # task box
        task_done = P.task.get(m["id"], False)
        progress = "Done." if task_done else m["progress"](s.stats, s)
        h = ui.para_height(m["task"], w - 32, 15) + ui.para_height(progress, w - 32, 13) + 44
        box = pygame.Rect(x, y, w, h)
        pygame.draw.rect(surf, GOOD_SOFT if task_done else PANEL, box, border_radius=12)
        ui.text(surf, "YOUR TASK", (x + 16, y + 12), 12, GOOD if task_done else LID, True)
        if task_done:
            ui.tick(surf, (box.right - 22, y + 20), 7)
        yy = ui.para(surf, m["task"], x + 16, y + 32, w - 32, 15)
        ui.para(surf, progress, x + 16, yy + 2, w - 32, 13, GOOD if task_done else MUTED, True)
        y = box.bottom + 16

        for tool in m.get("tools", []):
            y = getattr(self, f"tool_{tool}")(surf, x, y, w) + 12
        if m["chapter"] == 2:
            y = self.tool_mdp(surf, x, y, w) + 12

        y = self.draw_quiz(surf, x, y + 4, w, locked=not task_done)
        self.scroll.end(ui, surf, y + 16)

    def draw_quiz(self, surf, x, y, w, locked):
        ui, m, s, P = self.ui, self.mission, self.session, self.P
        mid = m["id"]
        q = m["quiz"](s.stats) if callable(m["quiz"]) else m["quiz"]
        ui.text(surf, "CHECK YOUR UNDERSTANDING", (x, y), 12, LID, True)
        y = ui.para(surf, q["prompt"], x, y + 20, w, 16, INK, True) + 6
        if locked:
            y = ui.para(surf, "Finish the task above to unlock this question.", x, y, w, 13,
                        MUTED) + 4
        done = bool(P.done.get(mid))
        if q.get("type") == "match":
            y = self.draw_match(surf, q, x, y, w, locked, done)
        else:
            states = self.quiz_state.setdefault(mid, {})
            if done and "right" not in states.values():
                answer = P.answer.get(mid)
                for i, opt in enumerate(q["options"]):
                    if opt[1] or opt[0] == answer:
                        states[i] = "right"
                        break
            for i, (text, ok, why) in enumerate(q["options"]):
                h = ui.choice_height(text, w)
                if ui.choice(surf, (x, y, w, h), text, states.get(i), enabled=not locked and not done):
                    if ok:
                        states[i] = "right"
                        P.done[mid] = True
                        P.answer[mid] = text
                        P.save()
                        self.app.say("Correct! Read the explanation below.")
                    else:
                        states[i] = "wrong"
                y += h + 6
                if states.get(i) == "wrong" and why:
                    y = ui.para(surf, "Not quite: " + why, x + 14, y, w - 28, 13, BAD) + 6
        if P.done.get(mid):
            y = self.draw_explain(surf, q["explain"], x, y + 6, w)
            ms = self.missions()
            i = ms.index(m)
            if i + 1 < len(ms):
                if ui.button(surf, (x, y + 12, 220, 42), "Next question  →", "primary"):
                    self.open(ms[i + 1])
            elif self.app.chapter == 1:
                if ui.button(surf, (x, y + 12, 260, 42), "On to Chapter 2  →", "primary"):
                    self.app.set_chapter(2)
            else:
                if ui.button(surf, (x, y + 12, 260, 42), "On to the research lab  →", "primary"):
                    self.app.set_chapter(3)
            y += 58
        return y

    def draw_explain(self, surf, text, x, y, w):
        ui = self.ui
        h = ui.para_height(text, w - 32, 14) + 40
        pygame.draw.rect(surf, GOOD_SOFT, (x, y, w, h), border_radius=12)
        ui.text(surf, "WHY", (x + 16, y + 12), 12, GOOD, True)
        ui.para(surf, text, x + 16, y + 30, w - 32, 14)
        return y + h

    def draw_match(self, surf, q, x, y, w, locked, done):
        ui, mid, P = self.ui, self.mission["id"], self.P
        pairs = q["pairs"]
        n = len(pairs)
        order = self.match_order.setdefault(mid, random.Random(7).sample(range(n), n))
        sel = self.match_sel.setdefault(mid, [None] * n)
        if done:
            sel[:] = [order.index(i) for i in range(n)]
        checked = self.match_checked.get(mid)
        ui.text(surf, "Click a meaning to cycle through the options.", (x, y), 13, MUTED)
        y += 22
        for i, (sym, _) in enumerate(pairs):
            label = pairs[order[sel[i]]][1] if sel[i] is not None else "Click to choose…"
            h = max(44, ui.choice_height(label, w - 56))
            badge = pygame.Rect(x, y, 44, h)
            pygame.draw.rect(surf, INK, badge, border_radius=10)
            ui.text(surf, sym, badge.center, 20, WHITE, True, anchor="center")
            state = None
            if done:
                state = "right"
            elif checked and sel[i] is not None:
                state = "right" if order[sel[i]] == i else "wrong"
            if ui.choice(surf, (x + 54, y, w - 54, h), label, state,
                         enabled=not locked and not done):
                sel[i] = 0 if sel[i] is None else (sel[i] + 1) % n
                self.match_checked[mid] = False
            y += h + 6
        if not done:
            ready = all(v is not None for v in sel) and not locked
            if ui.button(surf, (x, y + 4, 180, 40), "Check matches", "primary", enabled=ready):
                self.match_checked[mid] = True
                if all(order[sel[i]] == i for i in range(n)):
                    P.done[mid] = True
                    P.answer[mid] = "matched all five components"
                    P.save()
                    self.app.say("All five matched!")
            y += 50
            if checked:
                wrong = sum(1 for i in range(n) if order[sel[i]] != i)
                if wrong:
                    y = ui.para(surf, f"{wrong} still wrong (red). Click them to try another "
                                      "meaning.", x, y, w, 13, BAD) + 4
        return y

    # ---------------------------------------------------------------- tools
    def section(self, surf, title, x, y):
        self.ui.text(surf, title, (x, y), 12, LID, True)
        return y + 20

    def tool_sort(self, surf, x, y, w):
        ui, s = self.ui, self.session
        y = self.section(surf, "SORT THE EXAMPLES", x, y)
        done = self.P.task.get(self.mission["id"])
        for i, (text, ans, why) in enumerate(content.SORT_SCENARIOS):
            y = ui.para(surf, text, x, y, w, 14) + 4
            bw = (w - 16) // 3
            for j, lab in enumerate(content.SORT_LABELS):
                ok = (i in s.stats.sorted_ok or done) and j == ans
                r = pygame.Rect(x + j * (bw + 8), y, bw, 36)
                if ui.button(surf, r, lab, selected=ok, size=13):
                    if s.sort_answer(i, j):
                        self.sort_feedback[i] = (True, why)
                    else:
                        self.sort_feedback[i] = (False, content.SORT_HINTS[j])
                    self.check_task()
            y += 42
            fb = self.sort_feedback.get(i)
            if fb:
                y = ui.para(surf, fb[1], x, y, w, 13, GOOD if fb[0] else BAD) + 4
            y += 6
        return y

    def tool_mdp(self, surf, x, y, w):
        ui, s = self.ui, self.session
        y = self.section(surf, "THE MDP OF THIS BOARD  (click a part to see it)", x, y)
        info = s.mdp_summary()
        if self.mission["id"] == "c2-mdp":
            seen = {v[:2] for v in s.stats.visited}
            info["S"] = f"{len(seen)} squares visited so far, of {s.env.n_states}"
            info["R"] = ("seen so far: " + ", ".join(fmt(r) for r in sorted(s.stats.rewards_seen,
                                                                            reverse=True))
                         if s.stats.rewards_seen else "none seen yet: make a move")
        names = {"S": "States", "A": "Actions", "P": "Transitions", "R": "Rewards", "γ": "Discount"}
        for sym in ("S", "A", "P", "R", "γ"):
            r = pygame.Rect(x, y, w, 38)
            on = s.highlight == sym
            pygame.draw.rect(surf, INK if on else (PANEL if ui.hovered(r) else CARD), r,
                             border_radius=10)
            pygame.draw.rect(surf, LINE, r, 1, border_radius=10)
            ink = WHITE if on else INK
            ui.text(surf, sym, (x + 14, r.centery), 18, LID if not on else WHITE, True,
                    anchor="midleft")
            ui.text(surf, names[sym], (x + 44, r.centery), 14, ink, True, anchor="midleft")
            ui.text(surf, info[sym], (x + 150, r.centery), 13, ink, anchor="midleft")
            if ui.clicked(r):
                s.toggle_highlight(sym)
                self.check_task()
            y += 44
        return y

    def tool_state_view(self, surf, x, y, w):
        ui, s = self.ui, self.session
        y = self.section(surf, "WHAT COUNTS AS THE STATE?", x, y)
        bw = (w - 8) // 2
        if ui.button(surf, (x, y, bw, 38), "(row, col)", selected=s.state_view == "pos"):
            s.state_view = "pos"
        if ui.button(surf, (x + bw + 8, y, bw, 38), "(row, col, has_key)",
                     selected=s.state_view == "key"):
            s.state_view = "key"
            self.check_task()
        y += 46
        if s.markov_warning():
            text = (f"Same state {s.state_text()} as before, but the future is different now: "
                    f"{'with' if s.state[2] else 'without'} the key the door "
                    f"{'opens' if s.state[2] else 'stays shut'}. (row, col) is not Markov here.")
            h = ui.para_height(text, w - 28, 14) + 20
            pygame.draw.rect(surf, BAD_SOFT, (x, y, w, h), border_radius=10)
            ui.para(surf, text, x + 14, y + 10, w - 28, 14, BAD, True)
            y += h + 4
        return y

    def tool_slip_toggle(self, surf, x, y, w):
        ui, s = self.ui, self.session
        on = ui.toggle(surf, (x, y, w, 32), "Slippery floor (20% chance to slide sideways)",
                       s.env.slip > 0)
        if on != (s.env.slip > 0):
            s.set_slippery(on)
        return y + 38

    def tool_same_sa(self, surf, x, y, w):
        ui, st = self.ui, self.session.stats
        y = self.section(surf, "SAME SQUARE, SAME MOVE: WHERE DID YOU LAND?", x, y)
        rows = [(k, v) for k, v in st.same_sa.items() if len(v) >= 2]
        if not rows:
            return ui.para(surf, "Repeat one move from the same square to see results here.",
                           x, y, w, 13, MUTED)
        for (r, c, a, slip), lands in rows[-6:]:
            counts = {}
            for p in lands:
                counts[p] = counts.get(p, 0) + 1
            out = ",  ".join(f"({p[0]}, {p[1]}) ×{n}" for p, n in counts.items())
            line = f"From ({r}, {c}) pressing {ARROWS[a]}  [floor {'ON' if slip else 'OFF'}]:  {out}"
            y = ui.para(surf, line, x, y, w, 13, BAD if len(counts) > 1 else INK) + 2
        return y

    def tool_tally(self, surf, x, y, w):
        ui, st, s = self.ui, self.session.stats, self.session
        y = self.section(surf, "TRANSITION PROBABILITIES", x, y)
        a, _ = s.transition_preview()
        y = ui.para(surf, f"The percentages on the board show P(s' | s, {ARROWS[a]}) from where the "
                          "robot stands. Hover over another arrow button to change the action.",
                    x, y, w, 13, MUTED) + 4
        pct = 100 * st.slips / st.slip_moves if st.slip_moves else 0
        return ui.para(surf, f"Your moves: {st.slip_moves}   slipped: {st.slips}  ({pct:.0f}%)   "
                             "expected: 20%", x, y, w, 15, INK, True)

    def tool_gamma(self, surf, x, y, w):
        ui, s = self.ui, self.session
        y = self.section(surf, "CHOOSE γ AND COMPARE THE TWO EXITS", x, y)
        g = ui.slider(surf, "gamma", (x, y, w - 8, 44), s.gamma, 0, 1, 0.05, "Discount factor γ",
                      lambda v: f"{v:.2f}")
        if abs(g - s.gamma) > 1e-9:
            s.set_gamma(g)
            self.check_task()
        y += 52
        bw = (w - 24) // 4
        for i, v in enumerate((0.0, 0.5, 0.9, 1.0)):
            if ui.button(surf, (x + i * (bw + 8), y, bw, 34), f"γ = {v:g}",
                         selected=abs(s.gamma - v) < 1e-9, size=13):
                s.set_gamma(v)
                self.check_task()
        y += 44
        env = s.env
        (lrew, lv), (rrew, rv) = corridor_values(s.gamma, env.step_reward, env.small_reward,
                                                 env.goal_reward)
        big = max(1.0, abs(lv), abs(rv))
        for name, rews, val in (("LEFT to +5 (2 moves)", lrew, lv), ("RIGHT to +20 (6 moves)", rrew, rv)):
            terms = "  ".join(f"{fmt(r)}×{s.gamma ** k:.2f}" for k, r in enumerate(rews))
            ui.text(surf, f"Go {name}", (x, y), 14, INK, True)
            ui.text(surf, f"= {fmt(round(val, 2))}", (x + w - 8, y), 15, INK, True,
                    anchor="topright")
            y = ui.para(surf, terms, x, y + 20, w, 12, MUTED) + 2
            bar = pygame.Rect(x, y, max(3, int((w - 8) * abs(val) / big)), 12)
            pygame.draw.rect(surf, GOOD if val >= 0 else BAD, bar, border_radius=6)
            y += 22
        if abs(lv - rv) < 1e-9:
            dec = "A tie: with γ = 0 only the very next reward (−1 both ways) counts."
        elif lv > rv:
            dec = "Best: LEFT. The far +20 shrinks too much, so the close +5 wins."
        else:
            dec = "Best: RIGHT. The big +20 is worth the long walk."
        return ui.para(surf, dec, x, y + 2, w, 15, INK, True)

    def tool_observation(self, surf, x, y, w):
        ui, s = self.ui, self.session
        y = self.section(surf, "WHAT THE ROBOT OBSERVES", x, y)
        view = [list(r) for r in s.env.local_view(s.state)]
        view[1][1] = "S"
        tiny = GridWorldEnv(["".join(r) for r in view])
        rect = pygame.Rect(x, y, 132, 132)
        pygame.draw.rect(surf, PANEL, rect.inflate(8, 8), border_radius=12)
        self.obs_board.draw(surf, ui, rect, tiny, (1, 1, 0))
        tx = x + 152
        n = s.alias_count
        yy = ui.para(surf, f"This 3×3 view matches {n} other square{'s' if n != 1 else ''}.",
                     tx, y, w - 152, 16, BAD if n else INK, True)
        yy = ui.para(surf, "From the inside, the robot cannot tell those squares apart. Its "
                           "observation is not the full state.", tx, yy + 4, w - 152, 13, MUTED)
        self.peek = ui.toggle(surf, (tx, yy + 8, w - 152, 30), "Peek: lift the fog", self.peek)
        return max(y + 140, yy + 44)


# ============================================================================
# Chapter 3: the research lab
# ============================================================================
SLIDERS_LEFT = [("alpha", "α learning rate", 0.05, 1.0, 0.05),
                ("gamma", "γ discount", 0.0, 0.99, 0.01),
                ("epsilon", "ε exploration", 0.0, 1.0, 0.01)]
SLIDERS_RIGHT = [("slip", "Slip probability", 0.0, 0.4, 0.05),
                 ("step_reward", "Reward per move", -2.0, 0.0, 0.5),
                 ("replay", "Replay per move", 0, 20, 1)]


class LabScene:
    BOARD = pygame.Rect(24, 124, 600, 344)
    CARD = pygame.Rect(648, 128, 608, 392)

    def __init__(self, app):
        self.app, self.ui = app, app.ui
        self.lab = LabSession()
        self.board, self.scroll = Board(), Scroll()
        self.exp = None
        self.build = False
        self.brush = "#"
        self.timer = 0.0
        self.show_test = False
        self.numbers = True

    @property
    def P(self):
        return self.app.progress

    def open_chapter(self):
        if self.exp is None and not self.build:
            self.open(next((e for e in content.EXPERIMENTS if not self.P.done.get(e["id"])),
                           content.EXPERIMENTS[0]))

    def open(self, exp):
        self.exp, self.build, self.show_test = exp, False, False
        self.lab.setup_experiment(exp)
        self.scroll.reset()

    def open_build(self):
        self.lab.stop()
        self.exp, self.build, self.show_test = None, True, False
        self.scroll.reset()

    def check(self):
        e = self.exp
        if e and not self.P.done.get(e["id"]) and e["id"] in self.P.predict \
                and self.lab.experiment_done(e):
            self.P.done[e["id"]] = True
            self.P.save()
            self.app.say("Experiment complete! Read the takeaway.")

    def update(self, dt):
        if self.lab.watching:
            self.timer += dt
            while self.timer >= 0.07:
                self.timer -= 0.07
                if not self.lab.tick():
                    self.check()
                    break
        else:
            self.timer = 0.0

    # ---------------------------------------------------------------- draw
    def draw(self, surf):
        self.draw_chips(surf)
        self.draw_board(surf)
        self.draw_buttons(surf)
        self.draw_sliders(surf)
        self.draw_card(surf)
        self.draw_stats_and_charts(surf)

    def draw_chips(self, surf):
        ui = self.ui
        items = content.EXPERIMENTS + [None]
        gap, x = 6, 24
        w = (W - 48 - gap * (len(items) - 1)) / len(items)
        for i, e in enumerate(items):
            r = pygame.Rect(int(x), 76, int(w), 40)
            if e is None:
                if ui.button(surf, r, "Build a grid", "chip", selected=self.build, size=12):
                    self.open_build()
            else:
                sel = e is self.exp
                if ui.button(surf, r, e["short"], "chip", selected=sel, size=12):
                    self.open(e)
                if self.P.done.get(e["id"]):
                    ui.tick(surf, (r.right - 10, r.y + 10), 4, WHITE if sel else GOOD)
            x += w + gap

    def draw_board(self, surf):
        ui, lab = self.ui, self.lab
        pygame.draw.rect(surf, CARD, self.BOARD.inflate(16, 16), border_radius=16)
        if self.show_test and lab.tested:
            t = lab.tested
            self.board.draw(surf, ui, self.BOARD, t["env"], t["path"][-1], path=t["path"],
                            Q=lab.agent.Q, numbers=self.numbers)
        else:
            self.board.draw(surf, ui, self.BOARD, lab.env, lab.cur_state, path=lab.cur_path,
                            Q=lab.agent.Q, numbers=self.numbers)
        if not self.build:
            self.draw_legend(surf)
        if self.build and ui.clicked(self.BOARD):
            cell = self.board.cell_at(ui.click)
            if cell:
                lab.paint(*cell, self.brush)
        msg = lab.message
        if self.show_test and lab.tested:
            msg = "New layout, same Q-table: " + lab.tested["text"]
        ui.para(surf, msg, 24, self.BOARD.bottom + 12, 600, 13, INK, True, gap=2)

    def draw_legend(self, surf):
        ui = self.ui
        x, y = self.BOARD.x + 8, self.BOARD.y + 10
        ui.text(surf, "Legend", (x, y), 13, INK, True)
        y += 24
        for col, label in ((GOOD, "good"), (BAD, "bad"), (mix(TILE, LINE, .6), "untried")):
            pygame.draw.rect(surf, col, (x, y, 16, 16), border_radius=4)
            pygame.draw.rect(surf, EDGE, (x, y, 16, 16), 1, border_radius=4)
            ui.text(surf, label, (x + 24, y + 8), 13, INK, anchor="midleft")
            y += 24
        rx = self.BOARD.right + 4
        ui.text(surf, "numbers:", (rx, self.BOARD.y + 10), 13, INK, True, anchor="topright")
        ui.text(surf, "Q-values", (rx, self.BOARD.y + 34), 13, INK, anchor="topright")
        ui.text(surf, "arrow:", (rx, self.BOARD.y + 66), 13, INK, True, anchor="topright")
        ui.text(surf, "best move", (rx, self.BOARD.y + 90), 13, INK, anchor="topright")

    def draw_buttons(self, surf):
        ui, lab = self.ui, self.lab
        y = 500
        row = [("Watch 1", lambda: lab.watch_episode(), "primary"),
               ("Train 10", lambda: lab.train(10), None),
               ("Train 100", lambda: lab.train(100), None),
               ("Train 500", lambda: lab.train(500), None),
               ("Greedy run", lambda: lab.watch_greedy(), None),
               ("Stop", lambda: lab.stop(), "ghost")]
        x = 24
        for label, fn, kind in row:
            if ui.button(surf, (x, y, 94, 38), label, kind or "normal", size=14):
                self.show_test = False
                fn()
                self.check()
            x += 101
        y += 42
        row2 = [("Reset learning", lambda: lab.reset_learning()),
                ("Pin run", lambda: lab.pin()),
                ("Clear pins", lambda: setattr(lab, "pins", []))]
        acts = self.exp.get("actions", []) if self.exp else []
        if "move_goal" in acts:
            row2.append(("Move the goal" if not lab.goal_moved else "Put goal back",
                         lambda: lab.move_goal()))
        if "test_layout" in acts:
            if self.show_test:
                row2.append(("Back to training map", lambda: setattr(self, "show_test", False)))
            else:
                row2.append(("Test on new layout", self._test))
        x = 24
        for label, fn in row2:
            wd = 150 if len(label) > 12 else 120
            if ui.button(surf, (x, y, wd, 38), label, size=14):
                fn()
                self.check()
            x += wd + 7

    def _test(self):
        self.lab.test_layout()
        self.show_test = self.lab.tested is not None

    def draw_sliders(self, surf):
        ui, lab = self.ui, self.lab
        cfg = lab.cfg
        changed = False
        groups = [(SLIDERS_LEFT, 24), (SLIDERS_RIGHT, 334)]
        if lab.env.has_coin:
            groups[0] = (SLIDERS_LEFT + [("coin_reward", "Coin reward", 0.0, 5.0, 0.5)], 24)
        for group, x in groups:
            y = 592
            for key, label, lo, hi, step in group:
                v = ui.slider(surf, key, (x, y, 266, 44), cfg[key], lo, hi, step, label,
                              (lambda v: f"{int(v)}") if key == "replay" else None)
                if key == "replay":
                    v = int(round(v))
                if v != cfg[key]:
                    cfg[key] = v
                    changed = True
                y += 44
        tx = 24
        for key, label in (("decay_alpha", "α = 1/visits"), ("reverse", "Backwards replay")):
            v = ui.toggle(surf, (tx, 762, 170, 30), label, cfg[key], 13)
            if v != cfg[key]:
                cfg[key] = v
                changed = True
            tx += 190
        self.numbers = ui.toggle(surf, (tx, 762, 170, 30), "Show Q numbers", self.numbers, 13)
        if changed:
            lab.apply_cfg()

    # ---------------------------------------------------------------- card
    def draw_card(self, surf):
        ui = self.ui
        pygame.draw.rect(surf, CARD, self.CARD, border_radius=16)
        pygame.draw.rect(surf, LINE, self.CARD, 1, border_radius=16)
        inner = self.CARD.inflate(-36, -28)
        y = self.scroll.begin(ui, surf, inner)
        x, w = inner.x, inner.w - 12
        y = self.card_build(surf, x, y, w) if self.build else self.card_experiment(surf, x, y, w)
        self.scroll.end(ui, surf, y + 16)

    def card_experiment(self, surf, x, y, w):
        ui, e, P, lab = self.ui, self.exp, self.P, self.lab
        i = content.EXPERIMENTS.index(e)
        ui.text(surf, f"Research question {i + 1} of {len(content.EXPERIMENTS)}", (x, y), 13,
                MUTED)
        y = ui.para(surf, e["question"], x, y + 22, w, 19, INK, True) + 10

        ui.text(surf, "WHAT TO DO", (x, y), 12, LID, True)
        y += 20
        for n, step in enumerate(e["steps"], 1):
            ui.text(surf, f"{n}.", (x, y), 14, INK, True)
            y = ui.para(surf, step, x + 22, y, w - 22, 14) + 4
        y += 8

        ui.text(surf, "PREDICT FIRST", (x, y), 12, LID, True)
        y = ui.para(surf, e["predict"][0], x, y + 20, w, 15, INK, True) + 6
        made = P.predict.get(e["id"])
        for text, ok in e["predict"][1]:
            h = ui.choice_height(text, w, 14)
            state = None
            if made and made[0] == text:
                state = "right" if ok else "wrong"
            if ui.choice(surf, (x, y, w, h), text, state, enabled=not made, size=14):
                P.predict[e["id"]] = [text, ok]
                P.save()
                self.check()
            y += h + 6
        if made:
            y = ui.para(surf, "Prediction locked in. Now run the experiment and see if you were "
                              "right.", x, y, w, 13, MUTED) + 6
        y += 6

        ui.text(surf, "PROGRESS", (x, y), 12, LID, True)
        y += 22
        for label, have, need in lab.part_progress(e):
            ui.text(surf, label, (x, y), 13, INK)
            ui.text(surf, f"{have} / {need}", (x + w, y), 13, INK, True, anchor="topright")
            bar = pygame.Rect(x, y + 20, w, 6)
            pygame.draw.rect(surf, LINE, bar, border_radius=3)
            pygame.draw.rect(surf, GOOD, (bar.x, bar.y, int(bar.w * have / need), 6),
                             border_radius=3)
            y += 34
        if not made:
            y = ui.para(surf, "Make a prediction above. The takeaway unlocks when the runs are "
                              "done.", x, y, w, 13, MUTED) + 4

        if P.done.get(e["id"]):
            y += 6
            pad = 16
            heights = [ui.para_height(t, w - 2 * pad, 14, bold=t.startswith("Q(")) + 6
                       for t in e["take"]]
            box = pygame.Rect(x, y, w, sum(heights) + 40)
            pygame.draw.rect(surf, GOOD_SOFT, box, border_radius=12)
            ui.text(surf, "TAKEAWAY", (x + pad, y + 12), 12, GOOD, True)
            yy = y + 32
            for t in e["take"]:
                yy = ui.para(surf, t, x + pad, yy, w - 2 * pad, 14, INK, t.startswith("Q(")) + 6
            y = box.bottom + 8
        return y

    def card_build(self, surf, x, y, w):
        ui, lab = self.ui, self.lab
        ui.text(surf, "Build your own grid", (x, y), 21, INK, True)
        y = ui.para(surf, content.BUILD_HELP, x, y + 32, w, 14) + 10
        ui.text(surf, "BRUSH", (x, y), 12, LID, True)
        y += 20
        bx = x
        for ch, label in lab.BRUSHES:
            bw = ui.text_width(label, 13, True) + 28
            if bx + bw > x + w:
                bx, y = x, y + 44
            if ui.button(surf, (bx, y, bw, 38), label, selected=self.brush == ch, size=13):
                self.brush = ch
            bx += bw + 6
        y += 52
        ui.text(surf, f"SIZE  ({len(lab.rows)} rows × {len(lab.rows[0])} columns)", (x, y), 12,
                LID, True)
        y += 20
        for i, (label, dr, dc) in enumerate((("+ row", 1, 0), ("− row", -1, 0), ("+ column", 0, 1),
                                             ("− column", 0, -1))):
            if ui.button(surf, (x + i * 118, y, 110, 36), label, size=13):
                lab.resize(dr, dc)
        y += 50
        ui.text(surf, "START FROM A PRESET", (x, y), 12, LID, True)
        y += 20
        bx = x
        for name in LAB_MAPS:
            label = MAP_TITLES[name]
            bw = ui.text_width(label, 13) + 28
            if bx + bw > x + w:
                bx, y = x, y + 44
            if ui.button(surf, (bx, y, bw, 36), label, size=13):
                lab.load_map(name)
            bx += bw + 6
        return y + 50

    def draw_stats_and_charts(self, surf):
        ui, lab = self.ui, self.lab
        avg = moving_average(lab.returns)[-1] if lab.returns else None
        tiles = [("Episodes", str(lab.episodes)),
                 ("Avg return (last 20)", fmt(round(avg, 1)) if avg is not None else "-"),
                 ("First solved", f"episode {lab.solved_at}" if lab.solved_at else "-"),
                 ("Squares that know the way", str(lab.knows_the_way()))]
        tw = [100, 170, 130, 190]
        x = 648
        for (k, v), w in zip(tiles, tw):
            ui.text(surf, k, (x, 524), 12, MUTED)
            ui.text(surf, v, (x, 541), 16, INK, True)
            x += w + 6
        ui.text(surf, "Greedy path: " + lab.greedy_text(), (648, 566), 14, INK, True)
        faint = mix(LINE, INK, .15)
        series = [dict(data=lab.returns, color=faint, width=1),
                  dict(data=moving_average(lab.returns), color=INK, width=3, label="this run")]
        for p in lab.pins:
            series.append(dict(data=moving_average(p["returns"]), color=p["color"], width=2,
                               label=p["label"][:26]))
        draw_chart(surf, ui, (648, 592, 300, 196), "Return per episode (avg of 20)", series)
        key = "dq" if (self.exp and self.exp["chart"] == "dq") else "frontier"
        data = lab.max_dq if key == "dq" else lab.frontier
        title = "Biggest Q change per episode" if key == "dq" else "Squares that know the way"
        series2 = [dict(data=data, color=LID, width=2, label="this run")]
        for p in lab.pins:
            series2.append(dict(data=p["second"][key], color=p["color"], width=2))
        draw_chart(surf, ui, (956, 592, 300, 196), title, series2)
