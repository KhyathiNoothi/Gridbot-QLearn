import { GOAL, GridWorldEnv, PIT, SeededRNG, SMALL, type StateTuple, type StepInfo } from "./env.ts";

export interface EpisodeStep {
  state: StateTuple;
  action: number;
  reward: number;
  next: StateTuple;
  info: StepInfo;
}

export interface EpisodeSummary {
  return: number;
  steps: number;
  maxDq: number;
  end: "goal" | "small" | "pit" | "timeout" | "end";
}

export interface GreedyPathResult {
  path: StateTuple[];
  outcome: "goal" | "small" | "pit" | "loop" | "unknown";
  steps: number;
  bumped?: boolean;
}

export interface QAgentOptions {
  alpha?: number;
  gamma?: number;
  epsilon?: number;
  decayAlpha?: boolean;
  replay?: number;
  reverse?: boolean;
  seed?: number | null;
}

export interface QUpdateTrace {
  s: number;
  a: number;
  r: number;
  s2: number;
  done: boolean;
  alpha: number;
  gamma: number;
  oldQ: number;
  maxNext: number;
  target: number;
  tdError: number;
  newQ: number;
}

type TransitionRecord = [number, number, number, number, boolean];

export class QLearningAgent {
  alpha: number;
  gamma: number;
  epsilon: number;
  decayAlpha: boolean;
  replay: number;
  reverse: boolean;
  Q: number[][];
  N: number[][];
  buffer: TransitionRecord[] = [];
  last: EpisodeSummary = { return: 0, steps: 0, maxDq: 0, end: "timeout" };
  lastUpdate: QUpdateTrace | null = null;
  private rng: SeededRNG;

  constructor(env: GridWorldEnv, opts: QAgentOptions = {}) {
    this.alpha = opts.alpha ?? 0.5;
    this.gamma = opts.gamma ?? 0.9;
    this.epsilon = opts.epsilon ?? 0.2;
    this.decayAlpha = opts.decayAlpha ?? false;
    this.replay = opts.replay ?? 0;
    this.reverse = opts.reverse ?? false;
    this.Q = Array.from({ length: env.indexSize }, () => [0, 0, 0, 0]);
    this.N = Array.from({ length: env.indexSize }, () => [0, 0, 0, 0]);
    this.rng = new SeededRNG(opts.seed);
  }

  greedy(s: number): number {
    const q = this.Q[s];
    const maxVal = Math.max(...q);
    const best: number[] = [];
    for (let a = 0; a < 4; a++) {
      if (q[a] === maxVal) best.push(a);
    }
    return this.rng.choice(best);
  }

  act(s: number): number {
    if (this.rng.next() < this.epsilon) {
      return this.rng.int(4);
    }
    return this.greedy(s);
  }

  update(s: number, a: number, r: number, s2: number, done: boolean, count = true): number {
    if (count) {
      this.N[s][a] += 1;
    }
    const alpha = this.decayAlpha ? 1.0 / Math.max(1, this.N[s][a]) : this.alpha;
    const maxNext = done ? 0.0 : Math.max(...this.Q[s2]);
    const target = r + this.gamma * maxNext;
    const old = this.Q[s][a];
    const newQ = old + alpha * (target - old);
    this.Q[s][a] = newQ;
    if (count) {
      this.lastUpdate = {
        s,
        a,
        r,
        s2,
        done,
        alpha,
        gamma: this.gamma,
        oldQ: old,
        maxNext,
        target,
        tdError: target - old,
        newQ,
      };
    }
    return Math.abs(newQ - old);
  }

  *episode(env: GridWorldEnv, maxSteps = 100): Generator<EpisodeStep, void, unknown> {
    env.reset(this.rng.int(0x7fffffff));
    let sState = env.state;
    let s = env.stateIndex(sState);
    let ret = 0.0;
    let maxDq = 0.0;
    let steps = 0;
    const traj: TransitionRecord[] = [];
    let end: EpisodeSummary["end"] = "timeout";

    for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
      const a = this.act(s);
      const { reward: r, terminated, truncated, info } = env.step(a);
      const s2State = env.state;
      const s2 = env.stateIndex(s2State);
      maxDq = Math.max(maxDq, this.update(s, a, r, s2, terminated));
      traj.push([s, a, r, s2, terminated]);

      if (this.replay > 0) {
        if (this.buffer.length >= 5000) {
          this.buffer.shift();
        }
        this.buffer.push([s, a, r, s2, terminated]);
        for (let k = 0; k < this.replay; k++) {
          const j = this.rng.int(this.buffer.length);
          const [bs, ba, br, bs2, bdone] = this.buffer[j];
          maxDq = Math.max(maxDq, this.update(bs, ba, br, bs2, bdone, false));
        }
      }

      ret += r;
      steps += 1;
      yield { state: sState, action: a, reward: r, next: s2State, info };
      s = s2;
      sState = s2State;

      if (terminated) {
        if (info.cell === GOAL) end = "goal";
        else if (info.cell === SMALL) end = "small";
        else if (info.cell === PIT) end = "pit";
        else end = "end";
        break;
      }
      if (truncated) {
        break;
      }
    }

    if (this.reverse) {
      for (let i = traj.length - 1; i >= 0; i--) {
        const [ts, ta, tr, ts2, tdone] = traj[i];
        maxDq = Math.max(maxDq, this.update(ts, ta, tr, ts2, tdone, false));
      }
    }

    this.last = { return: ret, steps, maxDq, end };
  }

  runEpisode(env: GridWorldEnv, maxSteps = 100): EpisodeSummary {
    const gen = this.episode(env, maxSteps);
    // eslint-disable-next-line no-empty
    while (!gen.next().done) {}
    return this.last;
  }
}

export function argmax(arr: readonly number[]): number {
  let bestIdx = 0;
  let bestVal = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > bestVal) {
      bestVal = arr[i];
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function greedyPath(env: GridWorldEnv, Q: number[][], maxLen?: number): GreedyPathResult {
  const limit = maxLen ?? env.rows * env.cols * 2;
  let s: StateTuple = [...env.startState] as StateTuple;
  const path: StateTuple[] = [s];
  const seen = new Set<string>([`${s[0]},${s[1]},${s[2]}`]);

  for (let step = 1; step <= limit; step++) {
    const q = Q[env.stateIndex(s)];
    if (!q || !q.some((v) => v !== 0)) {
      return { path, outcome: "unknown", steps: step - 1 };
    }
    const a = argmax(q);
    const [nxt, bumped] = env.move(s, a);
    const [, term] = env.rewardFor(nxt, bumped);
    path.push(nxt);
    if (term) {
      const ch = env.cell(nxt[0], nxt[1]);
      const outcome = ch === GOAL ? "goal" : ch === SMALL ? "small" : "pit";
      return { path, outcome, steps: step };
    }
    const key = `${nxt[0]},${nxt[1]},${nxt[2]}`;
    if (seen.has(key)) {
      return { path, outcome: "loop", steps: step, bumped };
    }
    seen.add(key);
    s = nxt;
  }
  return { path, outcome: "loop", steps: limit };
}
