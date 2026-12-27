import { DELTAS, GridWorldEnv, type StateTuple, type TransitionOutcome } from "../../shared/env.ts";
import { fmt } from "../../shared/session.ts";

export const COLORS = {
  BG: "#FAF9FD",
  INK: "#1C1A29",
  MUTED: "#4A4662",
  LINE: "#E0DDEA",
  EDGE: "#B2ADC6",
  PANEL: "#F2F0F8",
  CARD: "#FFFFFF",
  TILE: "#EAE7F3",
  WALL: "#3B3752",
  LID: "#FF6A3D",
  LID_DARK: "#DE4E26",
  GOLD: "#FFC62B",
  GOOD: "#0E8F8A",
  GOOD_SOFT: "#D6F0EE",
  BAD: "#D8343C",
  BAD_SOFT: "#FBE1E2",
  FOG: "#C4BFD6",
  DOOR: "#8A5A2B",
  WHITE: "#FFFFFF",
} as const;

const DARK_COLORS = {
  BG: "#06080F",
  INK: "#F3F4F6",
  MUTED: "#9CA3AF",
  LINE: "#1F2937",
  EDGE: "#374151",
  PANEL: "#141925",
  CARD: "#0D111A",
  TILE: "#1A2233",
  WALL: "#3B4963",
  LID: "#FF6A3D",
  LID_DARK: "#DE4E26",
  GOLD: "#FFC62B",
  GOOD: "#14B8A6",
  GOOD_SOFT: "#0F2F2E",
  BAD: "#F87171",
  BAD_SOFT: "#3B171B",
  FOG: "#273244",
  DOOR: "#B47B44",
  WHITE: "#FFFFFF",
} as const;

const DARK_ON_BRIGHT = "#1C1A29";

export function getColors() {
  if (typeof document !== "undefined" && document.documentElement.dataset.appTheme === "dark") {
    return DARK_COLORS;
  }
  return COLORS;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function mix(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(a[0] + (b[0] - a[0]) * clamped);
  const g = Math.round(a[1] + (b[1] - a[1]) * clamped);
  const bl = Math.round(a[2] + (b[2] - a[2]) * clamped);
  return `rgb(${r}, ${g}, ${bl})`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, r));
}

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: string
) {
  roundRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  stroke: string,
  lineWidth = 1
) {
  roundRect(ctx, x, y, w, h, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawText(
  ctx: CanvasRenderingContext2D,
  txt: string,
  x: number,
  y: number,
  size: number,
  color: string,
  bold = false,
  align: CanvasTextAlign = "left",
  baseline: CanvasTextBaseline = "top"
) {
  ctx.font = `${bold ? "700" : "500"} ${Math.round(size)}px "Inter", "Segoe UI", "DejaVu Sans", sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(txt, x, y);
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  color: string,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  width: number
) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();

  const ang = Math.atan2(by - ay, bx - ax);
  const size = width * 3 + 4;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx - size * Math.cos(ang - 0.5), by - size * Math.sin(ang - 0.5));
  ctx.lineTo(bx - size * Math.cos(ang + 0.5), by - size * Math.sin(ang + 0.5));
  ctx.closePath();
  ctx.fill();
}

function bfsDistances(env: GridWorldEnv, state: StateTuple | null): Record<string, number> {
  if (!state) return {};
  const seen: Record<string, number> = { [`${state[0]},${state[1]}`]: 0 };
  const queue: StateTuple[] = [state];
  while (queue.length > 0) {
    const s = queue.shift()!;
    if (env.isTerminal(s) && (s[0] !== state[0] || s[1] !== state[1])) continue;
    for (let a = 0; a < 4; a++) {
      const [nxt, bumped] = env.move(s, a);
      const key = `${nxt[0]},${nxt[1]}`;
      if (!bumped && !(key in seen)) {
        seen[key] = seen[`${s[0]},${s[1]}`] + 1;
        queue.push(nxt);
      }
    }
  }
  return seen;
}

function drawKeyIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, cs: number) {
  const pal = getColors();
  const r = Math.max(5, cs / 9);
  ctx.fillStyle = pal.GOLD;
  ctx.beginPath();
  ctx.arc(cx - r, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.INK;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + r * 2, cy);
  ctx.moveTo(cx + r * 2, cy);
  ctx.lineTo(cx + r * 2, cy + r);
  ctx.moveTo(cx + r, cy);
  ctx.lineTo(cx + r, cy + r * 0.7);
  ctx.stroke();
}

function drawDoorIcon(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  cs: number,
  opened: boolean
) {
  const pal = getColors();
  if (opened) {
    strokeRoundRect(ctx, bx, by, bw, bh, cs / 8, pal.DOOR, 3);
    return;
  }
  fillRoundRect(ctx, bx, by, bw, bh, cs / 8, pal.DOOR);
  const inset = cs / 8;
  strokeRoundRect(
    ctx,
    bx + inset,
    by + inset,
    bw - inset * 2,
    bh - inset * 2,
    4,
    mix(pal.DOOR, pal.WHITE, 0.2),
    2
  );
  ctx.fillStyle = pal.GOLD;
  ctx.beginPath();
  ctx.arc(bx + bw - cs / 5, by + bh / 2, Math.max(3, cs / 18), 0, Math.PI * 2);
  ctx.fill();
}

export function drawRobot(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cs: number,
  hasKey = false
) {
  const pal = getColors();
  const w = cs * 0.5;
  const h = cs * 0.42;

  // Shadow
  ctx.fillStyle = mix(pal.TILE, DARK_ON_BRIGHT, 0.35);
  ctx.beginPath();
  ctx.ellipse(cx, cy + h / 2 + cs / 14, w * 0.45, Math.max(2, cs / 24), 0, 0, Math.PI * 2);
  ctx.fill();

  const top = cy - h / 2;
  ctx.strokeStyle = pal.INK;
  ctx.lineWidth = Math.max(2, cs / 30);
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.lineTo(cx, top - cs / 9);
  ctx.stroke();

  ctx.fillStyle = pal.GOLD;
  ctx.beginPath();
  ctx.arc(cx, top - cs / 9, Math.max(3, cs / 20), 0, Math.PI * 2);
  ctx.fill();

  const bx = cx - w / 2;
  fillRoundRect(ctx, bx, top, w, h, Math.max(4, cs / 10), pal.LID);
  strokeRoundRect(ctx, bx, top, w, h, Math.max(4, cs / 10), DARK_ON_BRIGHT, Math.max(1, cs / 40));

  const fw = w * 0.72;
  const fh = h * 0.5;
  const fx = cx - fw / 2;
  const fy = cy - h / 10 - fh / 2;
  fillRoundRect(ctx, fx, fy, fw, fh, Math.max(3, cs / 16), pal.WHITE);

  ctx.fillStyle = DARK_ON_BRIGHT;
  for (const dx of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(cx + (dx * w) / 6, cy - h / 10, Math.max(2, cs / 24), 0, Math.PI * 2);
    ctx.fill();
  }

  if (hasKey) {
    const kx = bx + w - cs / 12;
    const ky = top + h - cs / 12;
    const kr = Math.max(3, cs / 16);
    ctx.fillStyle = pal.GOLD;
    ctx.beginPath();
    ctx.arc(kx, ky, kr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = DARK_ON_BRIGHT;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function drawQTriangles(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  q: number[],
  qmax: number,
  numbers: boolean,
  cs: number
) {
  const pal = getColors();
  const cx = bx + bw / 2;
  const cy = by + bh / 2;
  const corners: [[number, number], [number, number]][] = [
    [
      [bx, by],
      [bx + bw, by],
    ],
    [
      [bx + bw, by],
      [bx + bw, by + bh],
    ],
    [
      [bx + bw, by + bh],
      [bx, by + bh],
    ],
    [
      [bx, by + bh],
      [bx, by],
    ],
  ];

  for (let a = 0; a < 4; a++) {
    const [p1, p2] = corners[a];
    const v = q[a] ?? 0;
    const t = v / qmax;
    const col =
      t >= 0
        ? mix(pal.TILE, pal.GOOD, Math.min(1, t) * 0.9)
        : mix(pal.TILE, pal.BAD, Math.min(1, -t) * 0.9);

    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = mix(pal.TILE, pal.LINE, 0.6);
    ctx.lineWidth = 1;
    ctx.stroke();

    if (numbers && cs >= 52 && Math.abs(v) >= 0.05) {
      const [dr, dc] = DELTAS[a];
      const label = Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1);
      const px = cx + dc * bw * 0.31;
      const py = cy + dr * bh * 0.35;
      ctx.font = `700 11px "Inter", "Segoe UI", sans-serif`;
      const tw = ctx.measureText(label).width + 6;
      const th = 15;
      fillRoundRect(ctx, px - tw / 2, py - th / 2, tw, th, 4, mix(col, pal.CARD, 0.55));
      drawText(ctx, label, px, py, 11, pal.INK, true, "center", "middle");
    }
  }

  if (q.some((v) => v !== 0)) {
    let best = 0;
    for (let i = 1; i < 4; i++) {
      if (q[i] > q[best]) best = i;
    }
    const [dr, dc] = DELTAS[best];
    drawArrow(
      ctx,
      pal.INK,
      cx - dc * cs * 0.14,
      cy - dr * cs * 0.14,
      cx + dc * cs * 0.2,
      cy + dr * cs * 0.2,
      Math.max(2, cs / 22)
    );
  }
}

export interface BoardGeometry {
  cs: number;
  ox: number;
  oy: number;
  rows: number;
  cols: number;
}

export interface DrawBoardOptions {
  path?: StateTuple[];
  Q?: number[][] | null;
  fog?: boolean;
  highlight?: string | null;
  probs?: TransitionOutcome[] | null;
  numbers?: boolean;
  gamma?: number;
  showRewards?: boolean;
}

export function drawBoard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  env: GridWorldEnv,
  state: StateTuple | null,
  opts: DrawBoardOptions = {}
): BoardGeometry {
  const pal = getColors();
  ctx.clearRect(0, 0, width, height);

  const cs = Math.floor(Math.min(width / env.cols, height / env.rows));
  const ox = Math.floor((width - cs * env.cols) / 2);
  const oy = Math.floor((height - cs * env.rows) / 2);
  const pad = Math.max(2, Math.floor(cs / 28));
  const Q = opts.Q ?? null;

  let qmax = 1.0;
  if (Q) {
    for (const row of Q) {
      for (const v of row) {
        if (Math.abs(v) > qmax) qmax = Math.abs(v);
      }
    }
  }

  const hasKey = Boolean(state && state[2]);
  const hidden = (r: number, c: number) =>
    Boolean(opts.fog && state && (Math.abs(r - state[0]) > 1 || Math.abs(c - state[1]) > 1));
  const dist = opts.highlight === "γ" ? bfsDistances(env, state) : {};
  const centerOf = (r: number, c: number): [number, number] => [
    ox + c * cs + cs / 2,
    oy + r * cs + cs / 2,
  ];

  for (let r = 0; r < env.rows; r++) {
    for (let c = 0; c < env.cols; c++) {
      const bx = ox + c * cs + pad;
      const by = oy + r * cs + pad;
      const bw = cs - 2 * pad;
      const bh = cs - 2 * pad;
      const cx = bx + bw / 2;
      const cy = by + bh / 2;
      const ch = env.grid[r][c];

      if (hidden(r, c)) {
        fillRoundRect(ctx, bx, by, bw, bh, cs / 8, pal.FOG);
        drawText(ctx, "?", cx, cy, Math.max(12, cs / 4), mix(pal.FOG, pal.INK, 0.45), true, "center", "middle");
        continue;
      }

      if (ch === "#") {
        fillRoundRect(ctx, bx, by, bw, bh, cs / 8, pal.WALL);
        fillRoundRect(
          ctx,
          bx + 4,
          by + 4,
          Math.max(4, bw - 8),
          Math.max(3, cs / 14),
          3,
          mix(pal.WALL, pal.WHITE, 0.18)
        );
        continue;
      }

      if (ch === "G" || ch === "g") {
        fillRoundRect(
          ctx,
          bx,
          by,
          bw,
          bh,
          cs / 8,
          ch === "G" ? pal.GOLD : mix(pal.GOLD, pal.TILE, 0.5)
        );
        const val = ch === "G" ? env.goalReward : env.smallReward;
        const goalInk = ch === "G" ? DARK_ON_BRIGHT : pal.INK;
        drawText(ctx, fmt(val), cx, cy - cs / 14, Math.max(13, cs / 4), goalInk, true, "center", "middle");
        drawText(ctx, ch === "G" ? "goal" : "exit", cx, cy + cs / 5, Math.max(10, cs / 8), goalInk, false, "center", "middle");
        continue;
      }

      if (ch === "P") {
        fillRoundRect(ctx, bx, by, bw, bh, cs / 8, pal.TILE);
        for (let i = 6; i >= 1; i--) {
          ctx.fillStyle = mix("#0C0A12", pal.TILE, (i - 1) / 7);
          ctx.beginPath();
          ctx.arc(cx, cy, (bw * 0.45 * i) / 6, 0, Math.PI * 2);
          ctx.fill();
        }
        drawText(ctx, fmt(env.pitReward), cx, cy, Math.max(12, cs / 5), pal.WHITE, true, "center", "middle");
        continue;
      }

      fillRoundRect(ctx, bx, by, bw, bh, cs / 8, pal.TILE);
      if (Q) {
        const qRow = Q[env.stateIndex([r, c, 0])] ?? [0, 0, 0, 0];
        drawQTriangles(ctx, bx, by, bw, bh, qRow, qmax, Boolean(opts.numbers), cs);
      }

      if (ch === "S") {
        drawText(ctx, "S", bx + 5, by + 3, Math.max(11, cs / 8), pal.MUTED, true, "left", "top");
      } else if (ch === "K" && !hasKey) {
        drawKeyIcon(ctx, cx, cy, cs);
      } else if (ch === "D") {
        drawDoorIcon(ctx, bx, by, bw, bh, cs, hasKey);
      } else if (ch === "C") {
        ctx.fillStyle = pal.GOLD;
        ctx.beginPath();
        ctx.arc(cx, cy, cs / 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = DARK_ON_BRIGHT;
        ctx.lineWidth = 2;
        ctx.stroke();
        drawText(ctx, fmt(env.coinReward), cx, cy, Math.max(10, cs / 8), DARK_ON_BRIGHT, true, "center", "middle");
      }

      if (opts.showRewards && ".SKC".includes(ch)) {
        const val = ch === "C" ? env.coinReward : env.stepReward;
        drawText(
          ctx,
          `r = ${fmt(val)}`,
          cx,
          by + bh - 4,
          Math.max(10, cs / 9),
          val < 0 ? pal.BAD : pal.GOOD,
          true,
          "center",
          "bottom"
        );
      }

      const dKey = `${r},${c}`;
      if (opts.highlight === "γ" && dKey in dist && dist[dKey] > 0) {
        const mult = Math.pow(opts.gamma ?? 0.9, dist[dKey] - 1).toFixed(2);
        drawText(ctx, `×${mult}`, cx, by + bh - 4, Math.max(10, cs / 9), pal.GOOD, true, "center", "bottom");
      }
    }
  }

  if (opts.highlight === "S") {
    for (const [r, c, k] of env.states()) {
      if (k === 0) {
        strokeRoundRect(ctx, ox + c * cs + 1, oy + r * cs + 1, cs - 2, cs - 2, cs / 8, pal.GOOD, 3);
      }
    }
  }

  if (opts.path && opts.path.length > 1) {
    ctx.strokeStyle = mix(pal.LID, pal.TILE, 0.35);
    ctx.lineWidth = Q ? 3 : Math.max(3, cs / 12);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    opts.path.forEach((s, idx) => {
      const [px, py] = centerOf(s[0], s[1]);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  if (opts.probs && state) {
    const [cx, cy] = centerOf(state[0], state[1]);
    for (const { prob, nextState } of opts.probs) {
      const [tx, ty] = centerOf(nextState[0], nextState[1]);
      if (tx !== cx || ty !== cy) {
        drawArrow(
          ctx,
          pal.INK,
          cx + (tx - cx) * 0.3,
          cy + (ty - cy) * 0.3,
          cx + (tx - cx) * 0.78,
          cy + (ty - cy) * 0.78,
          Math.max(2, cs / 26)
        );
      }
      const label = `${Math.round(prob * 100)}%`;
      const fs = Math.max(11, cs / 7);
      ctx.font = `700 ${Math.round(fs)}px "Inter", "Segoe UI", sans-serif`;
      const pw = ctx.measureText(label).width + 12;
      const ph = Math.max(18, cs / 5);
      const px = tx !== cx || ty !== cy ? tx : cx;
      const py = tx !== cx || ty !== cy ? ty - cs * 0.34 : cy + cs * 0.36;
      fillRoundRect(ctx, px - pw / 2, py - ph / 2, pw, ph, ph / 2, DARK_ON_BRIGHT);
      drawText(ctx, label, px, py, fs, pal.WHITE, true, "center", "middle");
    }
  }

  if (state) {
    if (opts.highlight === "A") {
      const [cx, cy] = centerOf(state[0], state[1]);
      for (const [dr, dc] of DELTAS) {
        drawArrow(
          ctx,
          pal.GOOD,
          cx + dc * cs * 0.33,
          cy + dr * cs * 0.33,
          cx + dc * cs * 0.62,
          cy + dr * cs * 0.62,
          Math.max(3, cs / 18)
        );
      }
    }
    const [rx, ry] = centerOf(state[0], state[1]);
    drawRobot(ctx, rx, ry, cs, hasKey);
  }

  return { cs, ox, oy, rows: env.rows, cols: env.cols };
}

function quadCurve(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  bulge: number,
  n = 16
): [number, number][] {
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2 + bulge;
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = (1 - t) ** 2 * ax + 2 * (1 - t) * t * mx + t * t * bx;
    const y = (1 - t) ** 2 * ay + 2 * (1 - t) * t * my + t * t * by;
    pts.push([x, y]);
  }
  return pts;
}

export function drawLoopDiagram(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  last: { a: number; r: number; s2: StateTuple } | null,
  pulse: number,
  stateText: (s: StateTuple) => string
) {
  const pal = getColors();
  ctx.clearRect(0, 0, width, height);
  const bw = width * 0.34;
  const bh = height * 0.46;
  const cy = height / 2;

  const boxes = [
    { x: 2, y: cy - bh / 2, name: "Agent", sub: "the robot" },
    { x: width - bw - 2, y: cy - bh / 2, name: "Environment", sub: "the grid" },
  ];

  for (const b of boxes) {
    fillRoundRect(ctx, b.x, b.y, bw, bh, 12, pal.CARD);
    strokeRoundRect(ctx, b.x, b.y, bw, bh, 12, pal.INK, 2);
    drawText(ctx, b.name, b.x + bw / 2, b.y + bh / 2 - 10, 14, pal.INK, true, "center", "middle");
    drawText(ctx, b.sub, b.x + bw / 2, b.y + bh / 2 + 12, 12, pal.MUTED, false, "center", "middle");
  }

  const actOn = last !== null && pulse >= 0 && pulse < 0.5;
  const repOn = last !== null && pulse >= 0.5 && pulse < 1;

  const topPts = quadCurve(
    boxes[0].x + bw,
    boxes[0].y + bh * 0.3,
    boxes[1].x,
    boxes[1].y + bh * 0.3,
    -height * 0.32
  );
  const botPts = quadCurve(
    boxes[1].x,
    boxes[1].y + bh * 0.7,
    boxes[0].x + bw,
    boxes[0].y + bh * 0.7,
    height * 0.32
  );

  for (const [pts, on] of [
    [topPts, actOn],
    [botPts, repOn],
  ] as const) {
    const col = on ? pal.LID : mix(pal.LINE, pal.INK, 0.3);
    ctx.strokeStyle = col;
    ctx.lineWidth = on ? 4 : 2.5;
    ctx.beginPath();
    pts.forEach(([x, y], idx) => {
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    const pPrev = pts[pts.length - 3];
    const pEnd = pts[pts.length - 1];
    drawArrow(ctx, col, pPrev[0], pPrev[1], pEnd[0], pEnd[1], on ? 4 : 2.5);
  }

  const arrows = ["↑", "→", "↓", "←"];
  const aLabel = last ? `action a_t = ${arrows[last.a]}` : "action a_t";
  const rLabel = last
    ? `state s_t+1 = ${stateText(last.s2)},  reward = ${fmt(last.r)}`
    : "next state s_t+1 and reward r_t+1";

  drawText(ctx, aLabel, width / 2, 2, 13, actOn ? pal.LID : pal.INK, true, "center", "top");
  drawText(ctx, rLabel, width / 2, height - 2, 12, repOn ? pal.LID : pal.INK, true, "center", "bottom");
}

export function movingAverage(xs: readonly number[], w = 20): number[] {
  const out: number[] = [];
  const q: number[] = [];
  let total = 0;
  for (const x of xs) {
    q.push(x);
    total += x;
    if (q.length > w) total -= q.shift()!;
    out.push(total / q.length);
  }
  return out;
}

export interface ChartSeries {
  data: number[];
  color: string;
  width?: number;
  label?: string;
}

export function drawChart(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  title: string,
  series: ChartSeries[],
  minX = 50,
  note = "Train to see this chart"
) {
  const pal = getColors();
  ctx.clearRect(0, 0, width, height);
  drawText(ctx, title, 10, 6, 13, pal.INK, true, "left", "top");

  const plot = {
    x: 48,
    y: 34,
    w: width - 60,
    h: height - 76,
  };
  const plotBottom = plot.y + plot.h;
  const plotRight = plot.x + plot.w;

  const vals: number[] = [];
  let n = minX;
  for (const s of series) {
    if (s.data.length > n) n = s.data.length;
    for (const v of s.data) {
      if (Number.isFinite(v)) vals.push(v);
    }
  }

  if (vals.length === 0) {
    drawText(ctx, note, plot.x + plot.w / 2, plot.y + plot.h / 2, 13, pal.MUTED, false, "center", "middle");
    return;
  }

  const lo = Math.min(...vals, 0);
  let hi = Math.max(...vals, 0);
  if (hi - lo < 1e-9) hi += 1;

  const X = (i: number) => plot.x + (plot.w * i) / Math.max(1, n - 1);
  const Y = (v: number) => plotBottom - (plot.h * (v - lo)) / (hi - lo);

  const usedY: number[] = [];
  for (const v of [hi, lo, 0]) {
    const y = Y(v);
    ctx.strokeStyle = v === 0 ? pal.EDGE : pal.LINE;
    ctx.lineWidth = v === 0 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();

    if (usedY.every((u) => Math.abs(y - u) >= 14)) {
      usedY.push(y);
      drawText(ctx, Number(v.toPrecision(3)).toString(), plot.x - 6, y, 11, v === 0 ? pal.INK : pal.MUTED, false, "right", "middle");
    }
  }

  ctx.strokeStyle = pal.EDGE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plot.x, plot.y);
  ctx.lineTo(plot.x, plotBottom);
  ctx.stroke();

  drawText(ctx, "episode", plot.x + plot.w / 2, plotBottom + 4, 11, pal.MUTED, false, "center", "top");
  drawText(ctx, String(n), plotRight, plotBottom + 4, 11, pal.MUTED, false, "right", "top");

  for (const s of series) {
    if (s.data.length >= 2) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width ?? 2;
      ctx.beginPath();
      s.data.forEach((v, idx) => {
        const px = X(idx);
        const py = Y(v);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    } else if (s.data.length === 1) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(X(0), Y(s.data[0]), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  let lx = 10;
  const ly = height - 12;
  for (const s of series) {
    if (!s.label) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx + 14, ly);
    ctx.stroke();

    ctx.font = `500 11px "Inter", "Segoe UI", sans-serif`;
    const tw = ctx.measureText(s.label).width;
    drawText(ctx, s.label, lx + 18, ly, 11, pal.INK, false, "left", "middle");
    lx += 18 + tw + 12;
    if (lx > width - 36) break;
  }
}
