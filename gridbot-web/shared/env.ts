export const ACTIONS = ["up", "right", "down", "left"] as const;
export const ARROWS = ["↑", "→", "↓", "←"] as const;
export const DELTAS: readonly [number, number][] = [
  [-1, 0],
  [0, 1],
  [1, 0],
  [0, -1],
];

export const WALL = "#";
export const START = "S";
export const EMPTY = ".";
export const GOAL = "G";
export const SMALL = "g";
export const PIT = "P";
export const KEY = "K";
export const DOOR = "D";
export const COIN = "C";
export const TERMINAL_CELLS = new Set([GOAL, SMALL, PIT]);
export const CELL_CODES = [EMPTY, WALL, GOAL, SMALL, PIT, KEY, DOOR, COIN] as const;

export type StateTuple = [number, number, number]; // [row, col, has_key]

export interface StepInfo {
  state: StateTuple;
  t: number;
  prevState: StateTuple;
  intended: number;
  actual: number;
  slipped: boolean;
  bumped: boolean;
  cell: string;
}

export interface TransitionOutcome {
  prob: number;
  nextState: StateTuple;
  reward: number;
  terminated: boolean;
}

export interface GridWorldOptions {
  stepReward?: number;
  goalReward?: number;
  smallReward?: number;
  pitReward?: number;
  coinReward?: number;
  slip?: number;
  fog?: boolean;
  maxSteps?: number | null;
}

export class SeededRNG {
  private s: number;

  constructor(seed?: number | null) {
    if (seed == null) {
      this.s = (Math.random() * 0xffffffff) >>> 0;
    } else {
      this.s = (seed >>> 0) || 1;
    }
  }

  next(): number {
    // Mulberry32
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  choice<T>(items: readonly T[]): T {
    return items[this.int(items.length)];
  }
}

export class GridWorldEnv {
  stepReward: number;
  goalReward: number;
  smallReward: number;
  pitReward: number;
  coinReward: number;
  slip: number;
  fog: boolean;
  maxSteps: number | null;

  grid: string[][] = [];
  rows = 0;
  cols = 0;
  startState: StateTuple = [0, 0, 0];
  hasKey = false;
  hasCoin = false;
  state: StateTuple = [0, 0, 0];
  t = 0;
  private rng = new SeededRNG();

  constructor(grid: string[], opts: GridWorldOptions = {}) {
    this.stepReward = Number(opts.stepReward ?? -1.0);
    this.goalReward = Number(opts.goalReward ?? 10.0);
    this.smallReward = Number(opts.smallReward ?? 5.0);
    this.pitReward = Number(opts.pitReward ?? -10.0);
    this.coinReward = Number(opts.coinReward ?? 2.0);
    this.slip = Number(opts.slip ?? 0.0);
    this.fog = Boolean(opts.fog ?? false);
    this.maxSteps = opts.maxSteps ?? null;

    this.setGrid(grid);
    this.state = [...this.startState] as StateTuple;
    this.t = 0;
  }

  setGrid(grid: string[]): void {
    const rows = grid.map((r) => String(r));
    if (rows.length === 0 || rows.some((r) => r.length !== rows[0].length)) {
      throw new Error("grid rows must all have the same length");
    }
    const starts: [number, number][] = [];
    rows.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (row[c] === START) starts.push([r, c]);
      }
    });
    if (starts.length !== 1) {
      throw new Error("grid needs exactly one S");
    }
    if (this.rows > 0 && (rows.length !== this.rows || rows[0].length !== this.cols)) {
      throw new Error("setGrid cannot change the size; make a new env instead");
    }
    this.grid = rows.map((r) => r.split(""));
    this.rows = rows.length;
    this.cols = rows[0].length;
    this.startState = [starts[0][0], starts[0][1], 0];
    this.hasKey = rows.some((r) => r.includes(KEY));
    this.hasCoin = rows.some((r) => r.includes(COIN));
  }

  gridRows(): string[] {
    return this.grid.map((r) => r.join(""));
  }

  cell(r: number, c: number): string {
    if (r >= 0 && r < this.rows && c >= 0 && c < this.cols) {
      return this.grid[r][c];
    }
    return WALL;
  }

  move(state: StateTuple, action: number): [StateTuple, boolean] {
    const [r, c, k] = state;
    const [dr, dc] = DELTAS[action];
    const nr = r + dr;
    const nc = c + dc;
    const ch = this.cell(nr, nc);
    if (ch === WALL || (ch === DOOR && !k)) {
      return [[r, c, k], true];
    }
    return [[nr, nc, k || ch === KEY ? 1 : 0], false];
  }

  rewardFor(nextState: StateTuple, bumped: boolean): [number, boolean] {
    if (bumped) return [this.stepReward, false];
    const ch = this.cell(nextState[0], nextState[1]);
    if (ch === GOAL) return [this.goalReward, true];
    if (ch === SMALL) return [this.smallReward, true];
    if (ch === PIT) return [this.pitReward, true];
    if (ch === COIN) return [this.coinReward, false];
    return [this.stepReward, false];
  }

  transitions(state: StateTuple, action: number): TransitionOutcome[] {
    const outcomes = new Map<string, TransitionOutcome>();
    const candidates: [number, number][] = [
      [action, 1.0 - this.slip],
      [(action + 1) % 4, this.slip / 2],
      [(action + 3) % 4, this.slip / 2],
    ];
    for (const [a, p] of candidates) {
      if (p <= 0) continue;
      const [nxt, bumped] = this.move(state, a);
      const [reward, terminated] = this.rewardFor(nxt, bumped);
      const key = `${nxt[0]},${nxt[1]},${nxt[2]}|${reward}|${terminated ? 1 : 0}`;
      const existing = outcomes.get(key);
      if (existing) {
        existing.prob += p;
      } else {
        outcomes.set(key, { prob: p, nextState: nxt, reward, terminated });
      }
    }
    return Array.from(outcomes.values());
  }

  isTerminal(state: StateTuple): boolean {
    return TERMINAL_CELLS.has(this.cell(state[0], state[1]));
  }

  states(): StateTuple[] {
    const keys = this.hasKey ? [0, 1] : [0];
    const out: StateTuple[] = [];
    for (const k of keys) {
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          if (this.grid[r][c] !== WALL) {
            out.push([r, c, k]);
          }
        }
      }
    }
    return out;
  }

  get nStates(): number {
    return this.states().length;
  }

  get indexSize(): number {
    return this.rows * this.cols * (this.hasKey ? 2 : 1);
  }

  stateIndex(state: StateTuple): number {
    const [r, c, k] = state;
    return (k * this.rows + r) * this.cols + c;
  }

  indexState(i: number): StateTuple {
    const plane = this.rows * this.cols;
    const k = Math.floor(i / plane);
    const rest = i % plane;
    const r = Math.floor(rest / this.cols);
    const c = rest % this.cols;
    return [r, c, k];
  }

  localView(state: StateTuple): string[] {
    const [r, c, k] = state;
    const out: string[] = [];
    for (const dr of [-1, 0, 1]) {
      let row = "";
      for (const dc of [-1, 0, 1]) {
        let ch = this.cell(r + dr, c + dc);
        if (ch === START) ch = EMPTY;
        if (ch === KEY && k) ch = EMPTY;
        row += ch;
      }
      out.push(row);
    }
    return out;
  }

  aliases(state: StateTuple): StateTuple[] {
    const mine = this.localView(state).join("\n");
    return this.states().filter(
      (s) =>
        (s[0] !== state[0] || s[1] !== state[1]) &&
        s[2] === state[2] &&
        this.localView(s).join("\n") === mine
    );
  }

  observe(state: StateTuple): number[] {
    if (this.fog) {
      const codes: number[] = [];
      for (const row of this.localView(state)) {
        for (const ch of row) {
          codes.push(CELL_CODES.indexOf(ch as (typeof CELL_CODES)[number]));
        }
      }
      return codes;
    }
    if (this.hasKey) return [state[0], state[1], state[2]];
    return [state[0], state[1]];
  }

  reset(seed?: number | null): { obs: number[]; info: { state: StateTuple; t: number } } {
    if (seed != null) {
      this.rng = new SeededRNG(seed);
    }
    this.state = [...this.startState] as StateTuple;
    this.t = 0;
    return {
      obs: this.observe(this.state),
      info: { state: [...this.state] as StateTuple, t: this.t },
    };
  }

  step(action: number): {
    obs: number[];
    reward: number;
    terminated: boolean;
    truncated: boolean;
    info: StepInfo;
  } {
    const intended = Math.trunc(action);
    if (intended < 0 || intended >= 4) {
      throw new Error(`action must be 0-3, got ${action}`);
    }
    let actual = intended;
    let slipped = false;
    if (this.slip > 0 && this.rng.next() < this.slip) {
      actual = (intended + (this.rng.next() < 0.5 ? 1 : 3)) % 4;
      slipped = true;
    }
    const prev = [...this.state] as StateTuple;
    const [nxt, bumped] = this.move(prev, actual);
    const [reward, terminated] = this.rewardFor(nxt, bumped);
    this.state = nxt;
    this.t += 1;
    const truncated = Boolean(this.maxSteps !== null && this.t >= this.maxSteps && !terminated);
    const info: StepInfo = {
      state: [...this.state] as StateTuple,
      t: this.t,
      prevState: prev,
      intended,
      actual,
      slipped,
      bumped,
      cell: this.cell(nxt[0], nxt[1]),
    };
    return {
      obs: this.observe(nxt),
      reward,
      terminated,
      truncated,
      info,
    };
  }
}
