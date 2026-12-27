import { describe, expect, it } from "vitest";
import { EXPERIMENTS, MISSIONS, SORT_SCENARIOS, createStats } from "../shared/content.ts";
import { GridWorldEnv, type GridWorldOptions } from "../shared/env.ts";
import { MAPS } from "../shared/maps.ts";
import { QLearningAgent, greedyPath, type QAgentOptions } from "../shared/qlearning.ts";
import {
  LabSession,
  PlaySession,
  corridorValues,
  createEmptyProgress,
  exportProgressMarkdown,
} from "../shared/session.ts";

function train(
  mapName: string,
  n: number,
  seed: number,
  envKw: GridWorldOptions = {},
  agentKw: QAgentOptions = {}
) {
  const env = new GridWorldEnv(MAPS[mapName], { maxSteps: 100, ...envKw });
  const agent = new QLearningAgent(env, { seed, ...agentKw });
  for (let i = 0; i < n; i++) {
    agent.runEpisode(env);
  }
  return { env, agent };
}

describe("GridWorldEnv (ported from test_env.py)", () => {
  it("reset and step", () => {
    const env = new GridWorldEnv(MAPS.starter);
    const { obs } = env.reset(0);
    expect(obs).toEqual([0, 0]);
    const step = env.step(1);
    expect(step.obs).toEqual([0, 1]);
    expect(step.reward).toBe(-1);
    expect(step.terminated).toBe(false);
    expect(step.truncated).toBe(false);
  });

  it("bump stays put and costs a step", () => {
    const env = new GridWorldEnv(MAPS.starter);
    env.reset(0);
    const { obs, reward, terminated, info } = env.step(0);
    expect(obs).toEqual([0, 0]);
    expect(reward).toBe(-1);
    expect(info.bumped).toBe(true);
    expect(terminated).toBe(false);
  });

  it("goal and pit are terminal", () => {
    const env = new GridWorldEnv(MAPS.starter);
    env.reset(0);
    let last = env.step(2);
    for (const a of [2, 1, 2, 2, 1, 1, 1]) {
      last = env.step(a);
    }
    expect(last.terminated).toBe(true);
    expect(last.reward).toBe(10);

    env.reset();
    for (const a of [2, 2, 1, 1, 2]) {
      last = env.step(a);
    }
    expect(last.terminated).toBe(true);
    expect(last.reward).toBe(-10);
  });

  it("starter map has 20 states", () => {
    expect(new GridWorldEnv(MAPS.starter).nStates).toBe(20);
  });

  it("key and door mechanics", () => {
    const env = new GridWorldEnv(MAPS.key_door);
    env.reset(0);
    expect(env.observe(env.state).length).toBe(3);
    for (const a of [3, 3, 3]) env.step(a);
    expect(env.state).toEqual([0, 0, 1]);
    for (const a of [1, 1, 1, 1, 2, 2, 3]) {
      const res = env.step(a);
      expect(res.info.bumped).toBe(false);
    }
    expect(env.state.slice(0, 2)).toEqual([2, 3]);

    env.reset();
    for (const a of [1, 2, 2, 3]) env.step(a);
    expect(env.state.slice(0, 2)).toEqual([2, 4]); // blocked without key
  });

  it("slip probabilities sum to 1 and match samples", () => {
    const env = new GridWorldEnv(MAPS.starter, { slip: 0.2 });
    const s: [number, number, number] = [2, 1, 0];
    const probs = env.transitions(s, 1);
    const totalP = probs.reduce((acc, p) => acc + p.prob, 0);
    expect(Math.abs(totalP - 1)).toBeLessThan(1e-9);

    const expected = new Map<string, number>();
    for (const p of probs) {
      expected.set(`${p.nextState[0]},${p.nextState[1]}`, p.prob);
    }
    env.reset(1);
    const counts = new Map<string, number>();
    for (let i = 0; i < 20000; i++) {
      env.state = [...s];
      env.step(1);
      const k = `${env.state[0]},${env.state[1]}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const [cell, p] of expected.entries()) {
      expect(Math.abs((counts.get(cell) ?? 0) / 20000 - p)).toBeLessThan(0.015);
    }
  });

  it("fog observation and aliasing", () => {
    const env = new GridWorldEnv(MAPS.open_room, { fog: true });
    const { obs } = env.reset(0);
    expect(obs.length).toBe(9);
    expect(env.aliases([2, 2, 0]).length).toBeGreaterThan(0);
  });

  it("truncation at maxSteps", () => {
    const env = new GridWorldEnv(MAPS.starter, { maxSteps: 3 });
    env.reset(0);
    const out = [env.step(0), env.step(0), env.step(0)];
    expect(out[2].truncated).toBe(true);
    expect(out[2].terminated).toBe(false);
  });

  it("coin pays every visit but not when bumping", () => {
    const env = new GridWorldEnv(MAPS.coin_trap, { coinReward: 3 });
    env.reset(0);
    expect(env.step(1).reward).toBe(3);
    expect(env.step(0).reward).toBe(-1);
    expect(env.step(3).reward).toBe(-1);
    expect(env.step(1).reward).toBe(3);
  });
});

describe("QLearningAgent & Experiments (ported from test_learning.py)", () => {
  it("learns starter maze in 8 steps", () => {
    const { env, agent } = train("starter", 200, 1);
    const g = greedyPath(env, agent.Q);
    expect(g.outcome).toBe("goal");
    expect(g.steps).toBe(8);
  });

  it("exploration: eps=0 takes small exit, eps=1 finds goal", () => {
    const kw = { stepReward: 0, smallReward: 2 };
    const small = [1, 2, 3, 4, 5].map(
      (s) => greedyPath(train("two_exits", 100, s, kw, { epsilon: 0 }).env, train("two_exits", 100, s, kw, { epsilon: 0 }).agent.Q).outcome
    );
    expect(small.filter((o) => o === "small").length).toBe(5);

    const goal = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((s) => {
      const { env, agent } = train("two_exits", 100, s, kw, { epsilon: 1.0 });
      return greedyPath(env, agent.Q).outcome;
    });
    expect(goal.filter((o) => o === "goal").length).toBeGreaterThanOrEqual(8);
  });

  it("first success makes exactly one Q positive", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const env = new GridWorldEnv(MAPS.starter, { stepReward: 0, maxSteps: 100 });
      const agent = new QLearningAgent(env, { alpha: 1.0, epsilon: 0.3, seed });
      while (agent.runEpisode(env).end !== "goal") {
        // loop
      }
      const posCount = agent.Q.flat().filter((v) => v > 0).length;
      expect(posCount).toBe(1);
    }
  });

  it("backwards replay spreads credit faster", () => {
    const known = (reverse: boolean) => {
      let sum = 0;
      for (let s = 1; s <= 10; s++) {
        const { agent } = train("starter", 20, s, { stepReward: 0 }, { alpha: 1.0, epsilon: 0.3, reverse });
        sum += agent.Q.filter((row) => Math.max(...row) > 0).length;
      }
      return sum / 10;
    };
    expect(known(true)).toBeGreaterThan(known(false) + 2);
  });

  it("coin causes loop when reward=3, goal when reward=0", () => {
    const r1 = train("coin_trap", 300, 1, { coinReward: 3 });
    expect(greedyPath(r1.env, r1.agent.Q).outcome).toBe("loop");
    const r2 = train("coin_trap", 300, 1, { coinReward: 0 });
    expect(greedyPath(r2.env, r2.agent.Q).outcome).toBe("goal");
  });

  it("slip moves path away from cliff", () => {
    const tops: number[] = [];
    for (let s = 1; s <= 6; s++) {
      const { env, agent } = train("cliff", 500, s, { slip: 0.2 }, { alpha: 0.3, epsilon: 0.1 });
      tops.push(Math.min(...greedyPath(env, agent.Q).path.map((p) => p[0])));
    }
    const meanTop = tops.reduce((a, b) => a + b, 0) / tops.length;
    expect(meanTop).toBeLessThanOrEqual(1.5);

    const det = train("cliff", 300, 1, { slip: 0.0 }, { alpha: 0.3, epsilon: 0.1 });
    expect(Math.min(...greedyPath(det.env, det.agent.Q).path.map((p) => p[0]))).toBe(2);
  });

  it("decaying alpha settles dq on slippery floor", () => {
    const lastDq = (opts: QAgentOptions) => {
      const env = new GridWorldEnv(MAPS.starter, { slip: 0.2, maxSteps: 100 });
      const a = new QLearningAgent(env, { seed: 1, ...opts });
      const dqs: number[] = [];
      for (let i = 0; i < 300; i++) dqs.push(a.runEpisode(env).maxDq);
      const tail = dqs.slice(-50);
      return tail.reduce((x, y) => x + y, 0) / tail.length;
    };
    expect(lastDq({ decayAlpha: true })).toBeLessThan(lastDq({ alpha: 1.0 }) / 5);
  });

  it("experience replay solves sooner", () => {
    const solved = (replay: number) => {
      let total = 0;
      for (let s = 1; s <= 10; s++) {
        const env = new GridWorldEnv(MAPS.starter, { maxSteps: 100 });
        const a = new QLearningAgent(env, { seed: s, replay });
        let found = 151;
        for (let i = 0; i < 150; i++) {
          a.runEpisode(env);
          if (greedyPath(env, a.Q).outcome === "goal") {
            found = i + 1;
            break;
          }
        }
        total += found;
      }
      return total / 10;
    };
    expect(solved(10)).toBeLessThan(solved(0) / 2);
  });

  it("generalisation fails on new layout", () => {
    const { agent } = train("starter", 300, 1);
    expect(greedyPath(new GridWorldEnv(MAPS.new_layout), agent.Q).outcome).not.toBe("goal");
  });

  it("gamma switch point matches 0.79", () => {
    const [[, l7], [, r7]] = corridorValues(0.75);
    const [[, l8], [, r8]] = corridorValues(0.8);
    expect(l7).toBeGreaterThan(r7);
    expect(r8).toBeGreaterThan(l8);
  });

  it("every mission task can be completed and every quiz has exactly 1 right answer", () => {
    const byId = Object.fromEntries(MISSIONS.map((m) => [m.id, m]));
    for (const m of MISSIONS) {
      const q = typeof m.quiz === "function" ? m.quiz(createStats()) : m.quiz;
      if (q.type === "match") {
        expect(q.pairs.length).toBe(5);
      } else {
        expect(q.options.filter((o) => o[1]).length).toBe(1);
      }
    }
    expect(EXPERIMENTS.length).toBe(8);
    expect(EXPERIMENTS.filter((e) => e.group === "fundamentals").length).toBe(4);
    expect(EXPERIMENTS.filter((e) => e.group === "experiments").length).toBe(4);
    for (const e of EXPERIMENTS) {
      expect(e.predict[1].filter((o) => o[1]).length).toBe(1);
    }

    const sAgent = new PlaySession(byId["c1-agent"]);
    sAgent.clickCell(0, 0);
    sAgent.clickCell(4, 4);
    expect(byId["c1-agent"].done(sAgent.stats, sAgent)).toBe(true);

    const sState = new PlaySession(byId["c1-state"]);
    for (const a of [2, 2, 1, 1]) sState.act(a);
    expect(byId["c1-state"].done(sState.stats, sState)).toBe(true);

    const sTypes = new PlaySession(byId["c1-types"]);
    SORT_SCENARIOS.forEach((sc, i) => {
      expect(sTypes.sortAnswer(i, (sc[1] + 1) % 3)).toBe(false);
      expect(sTypes.sortAnswer(i, sc[1])).toBe(true);
    });
    expect(byId["c1-types"].done(sTypes.stats, sTypes)).toBe(true);
  });

  it("every experiment can be completed and LabSession serializes/hydrates cleanly", () => {
    const cfgRuns: Record<string, Record<string, unknown>[]> = {
      "q-alpha": [{ alpha: 0.1 }, { alpha: 0.9 }],
      "r-explore": [{ epsilon: 0.0 }, { epsilon: 1.0 }],
      "r-reward": [{ coin_reward: 3.0 }, { coin_reward: 0.0 }],
      "r-uncertain": [{ slip: 0.0 }, { slip: 0.2 }],
    };

    for (const e of EXPERIMENTS) {
      const lab = new LabSession();
      lab.setupExperiment(e);
      for (const cfg of cfgRuns[e.id] ?? [{}]) {
        Object.assign(lab.cfg, cfg);
        lab.applyCfg();
        lab.resetLearning();
        if (e.id === "q-table") {
          expect(lab.inspectCell(0, 0)).toBe(true);
        }
        if (e.id === "q-update") {
          for (let w = 0; w < 2; w++) {
            lab.watchEpisode();
            while (lab.tick()) {}
          }
          expect(lab.lastTdTrace()).not.toBeNull();
        }
        const need = Math.max(...lab.partProgress(e).map(([, , n]) => n));
        lab.train(need);
        if (e.id === "q-policy") {
          lab.watchGreedy();
          while (lab.tick()) {}
        }
      }
      expect(lab.experimentDone(e)).toBe(true);

      const snapshot = lab.serialize(false);
      const restored = new LabSession();
      restored.hydrate(snapshot);
      expect(restored.episodes).toBe(lab.episodes);
      expect(restored.agent.Q).toEqual(lab.agent.Q);
      expect(restored.tags).toEqual(lab.tags);
    }

    const p = createEmptyProgress();
    p.done["c1-agent"] = true;
    p.answer["c1-agent"] = "test";
    expect(exportProgressMarkdown(p)).toContain("My answer: test");
  });

  it("map editor paint and resize", () => {
    const lab = new LabSession();
    lab.paint(1, 0, "#");
    expect(lab.env.cell(1, 0)).toBe("#");
    expect(lab.mapName).toBe("custom");
    lab.paint(4, 0, "S");
    expect(lab.env.startState).toEqual([4, 0, 0]);
    expect(lab.env.cell(0, 0)).toBe(".");
    lab.resize(1, 1);
    expect([lab.env.rows, lab.env.cols]).toEqual([6, 6]);
  });
});
