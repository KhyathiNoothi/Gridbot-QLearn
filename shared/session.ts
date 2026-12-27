import {
  CHAPTER_TITLES,
  DEFAULT_CFG,
  EXPERIMENTS,
  MISSIONS,
  SORT_SCENARIOS,
  createStats,
  type ExperimentDef,
  type LabConfig,
  type MissionDef,
  type Stats,
} from "./content.ts";
import { ARROWS, GOAL, GridWorldEnv, PIT, SMALL, WALL, type StateTuple, type StepInfo } from "./env.ts";
import { MAPS } from "./maps.ts";
import { QLearningAgent, argmax, greedyPath, type EpisodeStep, type EpisodeSummary, type GreedyPathResult, type QUpdateTrace } from "./qlearning.ts";

export const MISSION_BY_ID: Record<string, MissionDef> = Object.fromEntries(
  MISSIONS.map((m) => [m.id, m])
);
export const EXPERIMENT_BY_ID: Record<string, ExperimentDef> = Object.fromEntries(
  EXPERIMENTS.map((e) => [e.id, e])
);

export function fmt(v: number): string {
  const abs = Math.abs(v);
  let s: string;
  if (Math.abs(v - Math.round(v)) < 1e-9) {
    s = String(Math.abs(Math.round(v)));
  } else {
    s = abs.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  }
  return (v > 0 ? "+" : v < 0 ? "−" : "") + s;
}

export function corridorValues(
  gamma: number,
  step = -1.0,
  small = 5.0,
  big = 20.0,
  leftMoves = 2,
  rightMoves = 6
): [[number[], number], [number[], number]] {
  const total = (n: number, end: number): [number[], number] => {
    const rewards = Array(n - 1).fill(step).concat([end]);
    const val = rewards.reduce((acc, r, k) => acc + Math.pow(gamma, k) * r, 0);
    return [rewards, val];
  };
  return [total(leftMoves, small), total(rightMoves, big)];
}

export interface PlayStepLog {
  t: number;
  s: StateTuple;
  a: number;
  actual: number;
  r: number;
  s2: StateTuple;
  slipped: boolean;
  bumped: boolean;
}

export class PlaySession {
  static readonly TARGET: [number, number] = [2, 2];

  mission: MissionDef;
  env: GridWorldEnv;
  gamma = 0.9;
  stateView: "pos" | "key" = "pos";
  highlight: string | null = null;
  previewAction: number | null = null;
  message = "";
  stats: Stats;
  episode = 0;
  log: PlayStepLog[] = [];
  last: PlayStepLog | null = null;

  state: StateTuple = [0, 0, 0];
  t = 0;
  ret = 0;
  dret = 0;
  path: StateTuple[] = [];
  over = false;
  ending: "goal" | "pit" | "limit" | null = null;
  aliasCount = 0;

  constructor(mission: MissionDef) {
    this.mission = mission;
    this.env = new GridWorldEnv(MAPS[mission.map], mission.env ?? {});
    this.stats = createStats();
    this.newEpisode();
  }

  newEpisode(): void {
    this.env.reset();
    this.state = [...this.env.state] as StateTuple;
    this.episode += 1;
    this.t = 0;
    this.ret = 0.0;
    this.dret = 0.0;
    this.path = [this.state];
    this.over = false;
    this.ending = null;
    this.notePosition(this.state);
    this.updateAlias();
  }

  private notePosition(s: StateTuple): void {
    const posKey = `${s[0]},${s[1]}`;
    (s[2] ? this.stats.posWithKey : this.stats.posNoKey).add(posKey);
    this.stats.visited.add(`${s[0]},${s[1]},${s[2]}`);
  }

  private updateAlias(): void {
    this.aliasCount = this.env.fog ? this.env.aliases(this.state).length : 0;
    if (this.aliasCount > 0) {
      this.stats.aliasSeen += 1;
    }
  }

  act(a: number): PlayStepLog | null {
    if (this.over) {
      this.newEpisode();
      return null;
    }
    const prev = [...this.state] as StateTuple;
    const { reward: r, terminated, truncated, info } = this.env.step(a);
    const st = this.stats;
    this.dret += Math.pow(this.gamma, this.t) * r;
    this.t += 1;
    this.ret += r;
    this.state = [...this.env.state] as StateTuple;
    this.path.push(this.state);
    st.moves += 1;
    st.actionsUsed.add(a);
    st.rewardsSeen.add(r);
    if (info.bumped) st.bumps += 1;
    const slippery = this.env.slip > 0;
    if (slippery) {
      st.slipMoves += 1;
      st.slips += info.slipped ? 1 : 0;
    }
    const saKey = `${prev[0]},${prev[1]},${a},${slippery ? 1 : 0}`;
    if (!st.sameSa[saKey]) st.sameSa[saKey] = [];
    st.sameSa[saKey].push([this.state[0], this.state[1]]);
    this.notePosition(this.state);
    if (this.state[0] === PlaySession.TARGET[0] && this.state[1] === PlaySession.TARGET[1]) {
      st.reachedTarget = true;
    }
    this.last = {
      t: this.t,
      s: prev,
      a,
      actual: info.actual,
      r,
      s2: this.state,
      slipped: info.slipped,
      bumped: info.bumped,
    };
    this.log.unshift(this.last);
    if (this.log.length > 7) this.log.length = 7;
    this.message = "";

    if (terminated || truncated) {
      this.over = true;
      st.episodesDone += 1;
      st.epLens.push(this.t);
      const cell = info.cell;
      if (cell === GOAL || cell === SMALL) {
        st.goals += 1;
        this.ending = "goal";
      } else if (cell === PIT) {
        st.pits += 1;
        this.ending = "pit";
      } else {
        this.ending = "limit";
      }
      if (this.stateView === "key") {
        st.keyViewEpisodes += 1;
      }
    }
    this.updateAlias();
    return this.last;
  }

  clickCell(r: number, c: number): void {
    if (r === this.state[0] && c === this.state[1]) {
      this.stats.clickedAgent = true;
      this.message = "That is the AGENT: the robot that chooses the moves.";
    } else {
      this.stats.clickedEnv = true;
      const ch = this.env.cell(r, c);
      const whatMap: Record<string, string> = {
        "#": "a wall",
        G: "the goal",
        g: "an exit",
        P: "the pit",
        K: "the key",
        D: "the door",
        C: "a coin",
      };
      const what = whatMap[ch] ?? "a floor square";
      this.message = `That is ${what}: part of the ENVIRONMENT, which the robot acts in.`;
    }
  }

  toggleHighlight(sym: string): void {
    this.highlight = this.highlight === sym ? null : sym;
    this.stats.tupleClicked.add(sym);
  }

  setSlippery(on: boolean): void {
    this.env.slip = on ? 0.2 : 0.0;
  }

  setGamma(g: number): void {
    const rounded = Math.round(Number(g) * 100) / 100;
    this.gamma = rounded;
    this.stats.gammasTried.add(rounded);
    const [[, left], [, right]] = corridorValues(rounded);
    if (Math.abs(left - right) > 1e-9) {
      this.stats.decisionsSeen.add(left > right ? "left" : "right");
    }
  }

  sortAnswer(i: number, labelIndex: number): boolean {
    if (SORT_SCENARIOS[i][1] === labelIndex) {
      this.stats.sortedOk.add(i);
      return true;
    }
    return false;
  }

  stateText(s?: StateTuple): string {
    const [r, c, k] = s ?? this.state;
    if (this.stateView === "key") {
      return `(${r}, ${c}, ${k ? "has key" : "no key"})`;
    }
    return `(${r}, ${c})`;
  }

  markovWarning(): boolean {
    const [r, c, k] = this.state;
    const other = k ? this.stats.posNoKey : this.stats.posWithKey;
    return this.stateView === "pos" && this.env.hasKey && other.has(`${r},${c}`);
  }

  transitionPreview() {
    const a = this.previewAction !== null ? this.previewAction : this.last ? this.last.a : 1;
    return { action: a, outcomes: this.env.transitions(this.state, a) };
  }

  mdpSummary(): Record<string, string> {
    const env = this.env;
    let sText = `${env.nStates} states`;
    if (env.hasKey) sText += " (squares × has_key)";
    const rSet = new Set<number>([env.stepReward, env.goalReward, env.pitReward]);
    if (env.gridRows().some((r) => r.includes(SMALL))) rSet.add(env.smallReward);
    if (env.hasCoin) rSet.add(env.coinReward);
    const rewards = Array.from(rSet).sort((a, b) => b - a);
    const p =
      env.slip > 0
        ? `${Math.round(100 - env.slip * 100)}% where you aim, ${Math.round(env.slip * 50)}% each side`
        : "deterministic: 100% where you aim";
    return {
      S: sText,
      A: ARROWS.join(" "),
      P: p,
      R: rewards.map(fmt).join(", "),
      γ: `${this.gamma}`,
    };
  }

  stepText(e: PlayStepLog): string {
    const short = (s: StateTuple) =>
      this.stateView === "key" ? `(${s[0]},${s[1]},${s[2] ? "key" : "-"})` : `(${s[0]},${s[1]})`;
    const extra = e.slipped ? "  slipped" : e.bumped ? "  bumped" : "";
    return `t=${e.t}  ${short(e.s)} ${ARROWS[e.a]} ${short(e.s2)}  r=${fmt(e.r)}${extra}`;
  }
}

// ============================================================================
// Chapter 3
// ============================================================================
export const PIN_COLORS = ["#7B61FF", "#FF6A3D", "#0E8F8A", "#C58B00"] as const;

export interface PinnedRun {
  label: string;
  returns: number[];
  second: {
    dq: number[];
    frontier: number[];
  };
  color: string;
}

export interface SerializedLabState {
  cfg: LabConfig;
  mapName: string;
  rows: string[];
  goalMoved: boolean;
  Q: number[][];
  N: number[][];
  returns: number[];
  maxDq: number[];
  frontier: number[];
  greedyOk: boolean[];
  solvedAt: number | null;
  firstGoal: number | null;
  tags: Record<string, number>;
  pins: PinnedRun[];
  numbers: boolean;
  message: string;
}

export class LabSession {
  static readonly MAX_STEPS = 100;
  static readonly BRUSHES: [string, string][] = [
    [".", "Floor"],
    ["#", "Wall"],
    ["S", "Start"],
    ["G", "Goal +10"],
    ["g", "Exit +2"],
    ["P", "Pit −10"],
    ["C", "Coin"],
  ];

  cfg: LabConfig = { ...DEFAULT_CFG };
  pins: PinnedRun[] = [];
  tags: Record<string, number> = {};
  mapName = "starter";
  rows: string[] = [...MAPS.starter];
  goalMoved = false;
  tested: { env: GridWorldEnv; path: StateTuple[]; outcome: string; text: string } | null = null;

  env!: GridWorldEnv;
  agent!: QLearningAgent;
  returns: number[] = [];
  maxDq: number[] = [];
  frontier: number[] = [];
  greedyOk: boolean[] = [];
  solvedAt: number | null = null;
  firstGoal: number | null = null;

  private runner: Generator<EpisodeStep | { state: StateTuple; action: number; reward: number; next: StateTuple; info: StepInfo }, void, unknown> | null = null;
  watching: "learn" | "greedy" | null = null;
  curState: StateTuple = [0, 0, 0];
  curPath: StateTuple[] = [];
  greedy: GreedyPathResult = { path: [], outcome: "unknown", steps: 0 };
  inspectedCell: [number, number] | null = null;
  message = "";

  constructor() {
    this.buildEnv();
  }

  buildEnv(): void {
    this.env = new GridWorldEnv(this.rows, {
      maxSteps: LabSession.MAX_STEPS,
      smallReward: 2.0,
    });
    this.applyCfg();
    this.resetLearning();
  }

  loadMap(name: string, rows?: string[]): void {
    this.mapName = name;
    this.rows = [...(rows ?? MAPS[name])];
    this.goalMoved = false;
    this.tested = null;
    this.buildEnv();
  }

  applyCfg(): void {
    const c = this.cfg;
    this.env.slip = c.slip;
    this.env.stepReward = c.step_reward;
    this.env.coinReward = c.coin_reward;
    if (this.agent) {
      this.agent.alpha = c.alpha;
      this.agent.gamma = c.gamma;
      this.agent.epsilon = c.epsilon;
      this.agent.decayAlpha = c.decay_alpha;
      this.agent.replay = c.replay;
      this.agent.reverse = c.reverse;
    }
  }

  setupExperiment(exp: ExperimentDef): void {
    this.cfg = { ...DEFAULT_CFG, ...exp.cfg };
    this.tags = {};
    this.pins = [];
    this.loadMap(exp.map);
  }

  resetLearning(): void {
    const c = this.cfg;
    this.agent = new QLearningAgent(this.env, {
      alpha: c.alpha,
      gamma: c.gamma,
      epsilon: c.epsilon,
      decayAlpha: c.decay_alpha,
      replay: c.replay,
      reverse: c.reverse,
    });
    this.returns = [];
    this.maxDq = [];
    this.frontier = [];
    this.greedyOk = [];
    this.solvedAt = null;
    this.firstGoal = null;
    this.runner = null;
    this.watching = null;
    this.curState = [...this.env.startState] as StateTuple;
    this.curPath = [this.curState];
    this.greedy = greedyPath(this.env, this.agent.Q);
    this.inspectedCell = [this.env.startState[0], this.env.startState[1]];
    this.message = "Learning reset: all Q-values are 0.";
  }

  get episodes(): number {
    return this.returns.length;
  }

  train(n: number): void {
    this.stop();
    for (let i = 0; i < n; i++) {
      this.finishEpisode(this.agent.runEpisode(this.env, LabSession.MAX_STEPS));
    }
    this.curState = [...this.env.startState] as StateTuple;
    this.curPath = [...this.greedy.path];
    this.message = `Trained ${n} episode${n !== 1 ? "s" : ""}.`;
  }

  watchEpisode(): void {
    this.stop();
    this.runner = this.agent.episode(this.env, LabSession.MAX_STEPS);
    this.watching = "learn";
    this.curState = [...this.env.startState] as StateTuple;
    this.curPath = [this.curState];
  }

  watchGreedy(): void {
    this.stop();
    this.runner = this.greedyRunner();
    this.watching = "greedy";
    this.curState = [...this.env.startState] as StateTuple;
    this.curPath = [this.curState];
  }

  private *greedyRunner() {
    const env = this.env;
    const Q = this.agent.Q;
    env.reset();
    let ret = 0.0;
    for (let t = 0; t < LabSession.MAX_STEPS; t++) {
      const s = [...env.state] as StateTuple;
      const q = Q[env.stateIndex(s)];
      const a = argmax(q);
      const { reward: r, terminated, truncated, info } = env.step(a);
      ret += r;
      yield { state: s, action: a, reward: r, next: [...env.state] as StateTuple, info };
      if (terminated || truncated) break;
    }
    const cell = env.cell(env.state[0], env.state[1]);
    const endMap: Record<string, string> = {
      [GOAL]: "reached the goal",
      [SMALL]: "took the small exit",
      [PIT]: "fell in the pit",
    };
    const end = endMap[cell] ?? `was still wandering after ${LabSession.MAX_STEPS} moves`;
    this.message = `Greedy run: ${end}. Return ${fmt(ret)}.`;
  }

  tick(): boolean {
    if (!this.runner) return false;
    const res = this.runner.next();
    if (!res.done) {
      this.curState = res.value.next;
      this.curPath.push(this.curState);
      return true;
    }
    if (this.watching === "learn") {
      this.finishEpisode(this.agent.last);
      this.tags.watched = (this.tags.watched ?? 0) + 1;
      this.message = `Episode ${this.episodes}: ${this.agent.last.end}, return ${fmt(this.agent.last.return)}.`;
    } else if (this.watching === "greedy") {
      this.tags.greedy_runs = (this.tags.greedy_runs ?? 0) + 1;
    }
    this.runner = null;
    this.watching = null;
    return false;
  }

  inspectCell(r: number, c: number): boolean {
    if (this.env.cell(r, c) === WALL) {
      this.message = "Walls are not states, so they have no Q-values.";
      return false;
    }
    this.inspectedCell = [r, c];
    this.tags.inspected = (this.tags.inspected ?? 0) + 1;
    const q = this.agent.Q[this.env.stateIndex([r, c, 0])];
    const bestA = argmax(q);
    this.message = `Inspected state (${r}, ${c}): best action ${ARROWS[bestA]} (${fmt(Math.round(q[bestA] * 100) / 100)}).`;
    return true;
  }

  lastTdTrace(): (QUpdateTrace & { sState: StateTuple; s2State: StateTuple }) | null {
    const u = this.agent.lastUpdate;
    if (!u) return null;
    return {
      ...u,
      sState: this.env.indexState(u.s),
      s2State: this.env.indexState(u.s2),
    };
  }

  stop(): void {
    if (this.runner && this.watching === "learn" && typeof this.runner.return === "function") {
      this.runner.return(undefined);
    }
    this.runner = null;
    this.watching = null;
  }

  private finishEpisode(summary: EpisodeSummary): void {
    this.returns.push(summary.return);
    this.maxDq.push(summary.maxDq);
    this.frontier.push(this.knowsTheWay());
    this.greedy = greedyPath(this.env, this.agent.Q);
    const ok = this.greedy.outcome === "goal";
    this.greedyOk.push(ok);
    if (ok && this.solvedAt === null) {
      this.solvedAt = this.episodes;
    }
    if (summary.end === "goal" && this.firstGoal === null) {
      this.firstGoal = this.episodes;
    }
    this.tagEpisode();
  }

  private tagEpisode(): void {
    const c = this.cfg;
    const names = [
      "all",
      c.epsilon === 0 ? "eps0" : c.epsilon >= 0.9 ? "eps1" : "eps_mid",
      c.replay > 0 ? "replay1" : "replay0",
      c.slip > 0 ? "slip1" : "slip0",
      c.reverse ? "rev1" : "rev0",
    ];
    if (c.decay_alpha) names.push("alpha_decay");
    else if (c.alpha >= 0.99) names.push("alpha1");
    if (c.alpha <= 0.2 + 1e-9) names.push("alpha_low");
    if (c.alpha >= 0.8 - 1e-9) names.push("alpha_high");

    if (this.env.hasCoin) {
      names.push(c.coin_reward >= 2 ? "coin_hi" : c.coin_reward <= 0 ? "coin0" : "coin_mid");
    }
    if (this.goalMoved) names.push("after_move");
    for (const n of names) {
      this.tags[n] = (this.tags[n] ?? 0) + 1;
    }
  }

  knowsTheWay(): number {
    return this.env.states().filter((s) => Math.max(...this.agent.Q[this.env.stateIndex(s)]) > 1e-9).length;
  }

  greedyText(): string {
    const g = this.greedy;
    const map: Record<GreedyPathResult["outcome"], string> = {
      goal: `reaches the goal in ${g.steps} moves`,
      small: `takes the small exit in ${g.steps} moves`,
      pit: "walks into the pit",
      loop: "goes round in a loop",
      unknown: "not learned yet",
    };
    return map[g.outcome];
  }

  partProgress(exp: ExperimentDef): [string, number, number][] {
    return exp.parts.map(([label, tag, need]) => {
      const have = tag === "tested" ? (this.tested ? 1 : 0) : (this.tags[tag] ?? 0);
      return [label, Math.min(have, need), need];
    });
  }

  experimentDone(exp: ExperimentDef): boolean {
    return this.partProgress(exp).every(([, h, n]) => h >= n);
  }

  pin(): void {
    const c = this.cfg;
    const alpha = c.decay_alpha ? "1/visits" : `${c.alpha}`;
    let label = `ε ${c.epsilon}, α ${alpha}, slip ${c.slip}`;
    if (c.replay) label += `, replay ${c.replay}`;
    if (c.reverse) label += ", backwards";
    if (this.env.hasCoin) label += `, coin ${c.coin_reward}`;
    if (this.solvedAt) label += ` (solved ep ${this.solvedAt})`;
    const color = PIN_COLORS[this.pins.length % PIN_COLORS.length];
    this.pins = [
      ...this.pins,
      {
        label,
        returns: [...this.returns],
        second: { dq: [...this.maxDq], frontier: [...this.frontier] },
        color,
      },
    ].slice(-4);
    this.message = `Pinned: ${label}`;
  }

  moveGoal(): void {
    this.stop();
    if (this.mapName !== "starter" && this.mapName !== "moved_goal") {
      this.message = "Moving the goal works on the starter maze.";
      return;
    }
    this.goalMoved = !this.goalMoved;
    this.mapName = this.goalMoved ? "moved_goal" : "starter";
    this.rows = [...MAPS[this.mapName]];
    this.env.setGrid(this.rows);
    this.greedy = greedyPath(this.env, this.agent.Q);
    this.curState = [...this.env.startState] as StateTuple;
    this.curPath = [this.curState];
    this.message = this.goalMoved
      ? "The goal moved to the top row. The Q-table still remembers the old world."
      : "The goal is back in its old place.";
  }

  testLayout(): void {
    this.stop();
    const nextEnv = new GridWorldEnv(MAPS.new_layout);
    if (nextEnv.rows !== this.env.rows || nextEnv.cols !== this.env.cols) {
      this.message = "The test maze must be the same size: load the Starter maze first.";
      return;
    }
    const g = greedyPath(nextEnv, this.agent.Q);
    const last = g.path[g.path.length - 1];
    const textMap: Record<GreedyPathResult["outcome"], string> = {
      goal: "It reached the goal. Lucky this time: the old arrows happened to fit.",
      pit: "It walked into the pit.",
      small: "It took a small exit.",
      unknown: `It reached square (${last[0]}, ${last[1]}), which it never visited in training, so every Q-value there is 0: it has no idea.`,
      loop: `It got stuck at (${last[0]}, ${last[1]}), ${g.bumped ? "bumping into a wall forever." : "walking in a loop."}`,
    };
    const text = textMap[g.outcome];
    this.tested = { env: nextEnv, path: g.path, outcome: g.outcome, text };
    this.message = "New layout: " + text;
  }

  paint(r: number, c: number, ch: string): void {
    const rows = this.rows.map((x) => x.split(""));
    if (rows[r][c] === "S" && ch !== "S") {
      this.message = "Every map needs a start. Place a new S somewhere else first.";
      return;
    }
    if (ch === "S") {
      for (let rr = 0; rr < rows.length; rr++) {
        for (let cc = 0; cc < rows[rr].length; cc++) {
          if (rows[rr][cc] === "S") rows[rr][cc] = ".";
        }
      }
    }
    rows[r][c] = ch;
    this.rows = rows.map((x) => x.join(""));
    this.mapName = "custom";
    this.goalMoved = false;
    this.tested = null;
    this.buildEnv();
    this.message = "Map changed: learning reset.";
  }

  resize(dRows: number, dCols: number): void {
    const R = Math.min(8, Math.max(3, this.rows.length + dRows));
    const C = Math.min(10, Math.max(3, this.rows[0].length + dCols));
    const rows = this.rows.slice(0, R).map((r) => r.slice(0, C).padEnd(C, ".").split(""));
    while (rows.length < R) {
      rows.push(Array(C).fill("."));
    }
    if (!rows.some((r) => r.includes("S"))) {
      rows[0][0] = "S";
    }
    this.rows = rows.map((r) => r.join(""));
    this.mapName = "custom";
    this.buildEnv();
    this.message = `Map is now ${R} × ${C}: learning reset.`;
  }

  serialize(numbers = true): SerializedLabState {
    return {
      cfg: { ...this.cfg },
      mapName: this.mapName,
      rows: [...this.rows],
      goalMoved: this.goalMoved,
      Q: this.agent.Q.map((row) => [...row]),
      N: this.agent.N.map((row) => [...row]),
      returns: [...this.returns],
      maxDq: [...this.maxDq],
      frontier: [...this.frontier],
      greedyOk: [...this.greedyOk],
      solvedAt: this.solvedAt,
      firstGoal: this.firstGoal,
      tags: { ...this.tags },
      pins: this.pins.map((p) => ({
        ...p,
        returns: [...p.returns],
        second: { dq: [...p.second.dq], frontier: [...p.second.frontier] },
      })),
      numbers,
      message: this.message,
    };
  }

  hydrate(saved: SerializedLabState): void {
    this.stop();
    this.cfg = { ...DEFAULT_CFG, ...saved.cfg };
    this.mapName = saved.mapName;
    this.rows = [...saved.rows];
    this.goalMoved = Boolean(saved.goalMoved);
    this.tested = null;
    this.env = new GridWorldEnv(this.rows, {
      maxSteps: LabSession.MAX_STEPS,
      smallReward: 2.0,
    });
    this.applyCfg();
    this.agent = new QLearningAgent(this.env, {
      alpha: this.cfg.alpha,
      gamma: this.cfg.gamma,
      epsilon: this.cfg.epsilon,
      decayAlpha: this.cfg.decay_alpha,
      replay: this.cfg.replay,
      reverse: this.cfg.reverse,
    });
    if (Array.isArray(saved.Q) && saved.Q.length === this.env.indexSize) {
      this.agent.Q = saved.Q.map((row) => [...row]);
    }
    if (Array.isArray(saved.N) && saved.N.length === this.env.indexSize) {
      this.agent.N = saved.N.map((row) => [...row]);
    }
    this.returns = [...(saved.returns ?? [])];
    this.maxDq = [...(saved.maxDq ?? [])];
    this.frontier = [...(saved.frontier ?? [])];
    this.greedyOk = [...(saved.greedyOk ?? [])];
    this.solvedAt = saved.solvedAt ?? null;
    this.firstGoal = saved.firstGoal ?? null;
    this.tags = { ...(saved.tags ?? {}) };
    this.pins = (saved.pins ?? []).slice(-4);
    this.curState = [...this.env.startState] as StateTuple;
    this.greedy = greedyPath(this.env, this.agent.Q);
    this.curPath = this.returns.length > 0 ? [...this.greedy.path] : [this.curState];
    this.message = saved.message || "Restored saved experiment state.";
  }
}

export interface ProgressData {
  task: Record<string, boolean>;
  done: Record<string, boolean>;
  answer: Record<string, string>;
  predict: Record<string, [string, boolean]>;
  sortOk: Record<string, number[]>;
  activeChapter: 1 | 2 | 3;
  activeMissionId: string;
  activeExperimentId: string;
}

export function createEmptyProgress(): ProgressData {
  return {
    task: {},
    done: {},
    answer: {},
    predict: {},
    sortOk: {},
    activeChapter: 1,
    activeMissionId: "c1-agent",
    activeExperimentId: "q-table",
  };
}

export function countProgress(progress: ProgressData, chapter?: 1 | 2 | 3): [number, number] {
  const ids: string[] = [];
  for (const m of MISSIONS) {
    if (chapter == null || chapter === m.chapter) {
      ids.push(m.id);
    }
  }
  if (chapter == null || chapter === 3) {
    for (const e of EXPERIMENTS) {
      ids.push(e.id);
    }
  }
  const doneCount = ids.filter((id) => Boolean(progress.done[id])).length;
  return [doneCount, ids.length];
}

export function exportProgressMarkdown(progress: ProgressData): string {
  const lines: string[] = ["# Gridbot: my answers", ""];
  for (const ch of [1, 2] as const) {
    lines.push(`## Chapter ${ch}: ${CHAPTER_TITLES[ch]}`, "");
    for (const m of MISSIONS) {
      if (m.chapter !== ch) continue;
      const mark = progress.done[m.id] ? "x" : " ";
      lines.push(`- [${mark}] **${m.question}**`);
      if (progress.answer[m.id]) {
        lines.push(`  - My answer: ${progress.answer[m.id]}`);
      }
    }
    lines.push("");
  }
  lines.push("## Chapter 3: RL Learning Studio", "");
  for (const e of EXPERIMENTS) {
    const mark = progress.done[e.id] ? "x" : " ";
    lines.push(`- [${mark}] **${e.question}**`);
    if (progress.predict[e.id]) {
      const [text, ok] = progress.predict[e.id];
      lines.push(`  - My prediction: ${text} (${ok ? "right" : "not quite"})`);
    }
    if (progress.done[e.id]) {
      lines.push(`  - Takeaway: ${e.take.join(" ")}`);
    }
  }
  return lines.join("\n") + "\n";
}
