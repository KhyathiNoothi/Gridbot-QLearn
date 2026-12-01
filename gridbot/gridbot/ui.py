"""A small immediate-mode UI for pygame.

Every frame the scene simply calls ui.button(...), ui.slider(...) etc. and gets
back whether it was clicked / the new value. No widget objects to keep in sync.
"""
from __future__ import annotations

import pygame

# ---------------------------------------------------------------- colours
BG = (250, 249, 253)
INK = (28, 26, 41)
MUTED = (74, 70, 98)           # darker than before: easier to read
LINE = (224, 221, 234)
EDGE = (178, 173, 198)         # visible outline for buttons and cards
PANEL = (242, 240, 248)
CARD = (255, 255, 255)
TILE = (234, 231, 243)
WALL = (59, 55, 82)
LID = (255, 106, 61)          # coral: header, robot
LID_DARK = (222, 78, 38)
GOLD = (255, 198, 43)
GOOD = (14, 143, 138)          # teal: good values, done
GOOD_SOFT = (214, 240, 238)
BAD = (216, 52, 60)
BAD_SOFT = (251, 225, 226)
FOG = (196, 191, 214)
DOOR = (138, 90, 43)
WHITE = (255, 255, 255)

FONT_NAMES = "dejavusans,segoeui,helveticaneue,helvetica,arial,freesans"


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


class UI:
    def __init__(self):
        self._fonts = {}
        self.mouse = (0, 0)
        self.click = None          # position of a left click this frame
        self.mouse_down = False
        self.wheel = 0
        self.drag_id = None
        self.clip = None           # active clip rect for hit testing
        self.keys = []             # KEYDOWN events this frame

    # -------------------------------------------------------------- frame
    def begin(self, events):
        self.click = None
        self.wheel = 0
        self.keys = []
        for e in events:
            if e.type == pygame.MOUSEMOTION:
                self.mouse = e.pos
            elif e.type == pygame.MOUSEBUTTONDOWN and e.button == 1:
                self.click = e.pos
                self.mouse = e.pos
                self.mouse_down = True
            elif e.type == pygame.MOUSEBUTTONUP and e.button == 1:
                self.mouse_down = False
                self.drag_id = None
            elif e.type == pygame.MOUSEWHEEL:
                self.wheel += e.y
            elif e.type == pygame.KEYDOWN:
                self.keys.append(e)

    # -------------------------------------------------------------- text
    @staticmethod
    def _scale(size):
        """Make the small sizes bigger (11-12 -> 13, 13 -> 14, 14 -> 15, 15 -> 16)."""
        if size <= 12:
            return 13
        return size + 1 if size <= 15 else size

    def font(self, size, bold=False):
        size = self._scale(size)
        key = (size, bold)
        if key not in self._fonts:
            try:
                f = pygame.font.SysFont(FONT_NAMES, size, bold=bold)
            except Exception:  # browser builds have no system fonts
                f = None
            if f is None:
                f = pygame.font.Font(None, int(size * 1.35))
                f.set_bold(bold)
            self._fonts[key] = f
        return self._fonts[key]

    def text(self, surf, txt, pos, size=16, color=INK, bold=False, anchor="topleft"):
        img = self.font(size, bold).render(str(txt), True, color)
        rect = img.get_rect(**{anchor: (int(round(pos[0])), int(round(pos[1])))})
        surf.blit(img, rect)
        return rect

    def text_width(self, txt, size=16, bold=False):
        return self.font(size, bold).size(str(txt))[0]

    def wrap(self, txt, size, width, bold=False):
        f = self.font(size, bold)
        lines = []
        for para in str(txt).split("\n"):
            words, line = para.split(" "), ""
            for w in words:
                trial = w if not line else line + " " + w
                if f.size(trial)[0] <= width or not line:
                    line = trial
                else:
                    lines.append(line)
                    line = w
            lines.append(line)
        return lines

    def para(self, surf, txt, x, y, width, size=16, color=INK, bold=False, gap=4):
        """Draw wrapped text. Returns the y below it."""
        lh = self.font(size, bold).get_linesize()
        for line in self.wrap(txt, size, width, bold):
            self.text(surf, line, (x, y), size, color, bold)
            y += lh + gap - 2
        return y

    def para_height(self, txt, width, size=16, bold=False, gap=4):
        lh = self.font(size, bold).get_linesize()
        return len(self.wrap(txt, size, width, bold)) * (lh + gap - 2)

    # -------------------------------------------------------------- input
    def _inside_clip(self, pos):
        return self.clip is None or self.clip.collidepoint(pos)

    def hovered(self, rect):
        return rect.collidepoint(self.mouse) and self._inside_clip(self.mouse)

    def clicked(self, rect):
        return (self.click is not None and rect.collidepoint(self.click)
                and self._inside_clip(self.click))

    # -------------------------------------------------------------- widgets
    def button(self, surf, rect, label, kind="normal", enabled=True, selected=False, size=15):
        """kind: normal | primary | ghost | chip. Returns True when clicked."""
        rect = pygame.Rect(rect)
        hot = enabled and self.hovered(rect)
        if kind == "primary":
            fill, ink, border = (LID_DARK if hot else LID), INK, None
        elif kind == "ghost":
            fill, ink, border = (PANEL if hot else BG), INK, LINE
        else:
            fill, ink, border = (mix(CARD, PANEL, 0.9) if hot else CARD), INK, LINE
        if selected:
            fill, ink, border = INK, WHITE, None
        if not enabled:
            fill, ink, border = PANEL, MUTED, None
        pygame.draw.rect(surf, fill, rect, border_radius=10)
        if border:
            pygame.draw.rect(surf, EDGE if border == LINE else border, rect, 1, border_radius=10)
        bold = kind in ("primary", "chip") or selected
        while size > 10 and self.text_width(label, size, bold) > rect.w - 14:
            size -= 1                      # never let a label spill out of its button
        self.text(surf, label, rect.center, size, ink, bold=bold, anchor="center")
        return enabled and self.clicked(rect)

    def choice(self, surf, rect, label, state=None, enabled=True, size=15):
        """A quiz option: a wrapped block of text. state: None | 'right' | 'wrong'."""
        rect = pygame.Rect(rect)
        hot = enabled and self.hovered(rect) and state is None
        fill = {"right": GOOD_SOFT, "wrong": BAD_SOFT}.get(state, PANEL if hot else CARD)
        edge = {"right": GOOD, "wrong": BAD}.get(state, INK if hot else EDGE)
        pygame.draw.rect(surf, fill, rect, border_radius=10)
        pygame.draw.rect(surf, edge, rect, 2 if state or hot else 1, border_radius=10)
        self.para(surf, label, rect.x + 14, rect.y + 10, rect.w - 28, size,
                  INK if enabled else MUTED)
        return enabled and self.clicked(rect)

    def choice_height(self, label, width, size=15):
        return self.para_height(label, width - 28, size) + 18

    def slider(self, surf, sid, rect, value, lo, hi, step, label, fmt=None):
        """Horizontal slider with its label above. Returns the (possibly new) value."""
        rect = pygame.Rect(rect)
        fmt = fmt or (lambda v: f"{v:g}")
        self.text(surf, label, (rect.x, rect.y), 14, MUTED)
        self.text(surf, fmt(value), (rect.right, rect.y), 14, INK, bold=True, anchor="topright")
        track = pygame.Rect(rect.x, rect.y + 26, rect.w, 6)
        hit = pygame.Rect(rect.x - 6, rect.y + 16, rect.w + 12, 26)
        if self.clicked(hit):
            self.drag_id = sid
        if self.drag_id == sid and self.mouse_down:
            t = (self.mouse[0] - track.x) / max(1, track.w)
            raw = lo + max(0.0, min(1.0, t)) * (hi - lo)
            value = round(round(raw / step) * step, 6)
            value = max(lo, min(hi, value))
        t = (value - lo) / (hi - lo) if hi > lo else 0
        pygame.draw.rect(surf, LINE, track, border_radius=3)
        pygame.draw.rect(surf, INK, (track.x, track.y, int(track.w * t), track.h), border_radius=3)
        knob = (track.x + int(track.w * t), track.centery)
        pygame.draw.circle(surf, CARD, knob, 10)
        pygame.draw.circle(surf, INK, knob, 10, 2)
        return value

    def toggle(self, surf, rect, label, value, size=14):
        rect = pygame.Rect(rect)
        box = pygame.Rect(rect.x, rect.centery - 10, 36, 20)
        pygame.draw.rect(surf, GOOD if value else LINE, box, border_radius=10)
        pygame.draw.circle(surf, CARD, (box.right - 10 if value else box.x + 10, box.centery), 8)
        self.text(surf, label, (box.right + 8, rect.centery), size, INK, anchor="midleft")
        if self.clicked(rect):
            return not value
        return value

    def tick(self, surf, center, size=9, color=GOOD):
        x, y = center
        pygame.draw.lines(surf, color, False, [(x - size, y), (x - size // 3, y + size * 2 // 3),
                                               (x + size, y - size * 2 // 3)], 3)


class Scroll:
    """A clipped, mouse-wheel-scrollable region drawn directly on the screen."""

    def __init__(self):
        self.offset = 0
        self.content_h = 0

    def begin(self, ui, surf, rect):
        self.rect = pygame.Rect(rect)
        if ui.wheel and self.rect.collidepoint(ui.mouse):
            self.offset -= ui.wheel * 40
        self.offset = max(0, min(self.offset, max(0, self.content_h - self.rect.h)))
        self._prev_clip = surf.get_clip()
        surf.set_clip(self.rect)
        ui.clip = self.rect
        return self.rect.y - self.offset

    def end(self, ui, surf, bottom_y):
        self.content_h = bottom_y + self.offset - self.rect.y
        surf.set_clip(self._prev_clip)
        ui.clip = None
        if self.content_h > self.rect.h:   # scrollbar
            frac = self.rect.h / self.content_h
            h = max(30, int(self.rect.h * frac))
            y = self.rect.y + int((self.rect.h - h) * self.offset / (self.content_h - self.rect.h))
            pygame.draw.rect(surf, LINE, (self.rect.right - 5, y, 4, h), border_radius=2)

    def reset(self):
        self.offset = 0
