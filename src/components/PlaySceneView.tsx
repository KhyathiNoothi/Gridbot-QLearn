import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MISSIONS,
  SORT_HINTS,
  SORT_LABELS,
  SORT_SCENARIOS,
  type MissionDef,
  type MultipleChoiceQuiz,
} from "../../shared/content.ts";
import { ARROWS, GridWorldEnv } from "../../shared/env.ts";
import { PlaySession, corridorValues, fmt, type ProgressData } from "../../shared/session.ts";
import { BoardCanvas, LoopCanvas } from "./CanvasWidgets.tsx";

interface PlaySceneViewProps {
  chapter: 1 | 2;
  progress: ProgressData;
  onUpdateProgress: (updater: (prev: ProgressData) => ProgressData) => void;
  onSwitchChapter: (ch: 1 | 2 | 3) => void;
  onSay: (msg: string, secs?: number) => void;
  resetToken: number;
}

const MATCH_ORDER = [2, 0, 4, 1, 3]; // deterministic shuffle matching Python Random(7).sample(range(5), 5)

export const PlaySceneView: React.FC<PlaySceneViewProps> = ({
  chapter,
  progress,
  onUpdateProgress,
  onSwitchChapter,
  onSay,
  resetToken,
}) => {
  const missions = useMemo(() => MISSIONS.filter((m) => m.chapter === chapter), [chapter]);

  const [mission, setMission] = useState<MissionDef>(() => {
    const saved = missions.find((m) => m.id === progress.activeMissionId);
    return saved ?? missions.find((m) => !progress.done[m.id]) ?? missions[0];
  });

  const sessionRef = useRef<PlaySession>(new PlaySession(mission));
  const [tickCount, setTickCount] = useState(0);
  const bump = useCallback(() => setTickCount((n) => n + 1), []);

  const [pulse, setPulse] = useState(1.0);
  const [peek, setPeek] = useState(false);
  const [quizWrong, setQuizWrong] = useState<Record<string, Record<number, boolean>>>({});
  const [matchSel, setMatchSel] = useState<Record<string, (number | null)[]>>({});
  const [matchChecked, setMatchChecked] = useState<Record<string, boolean>>({});
  const [sortFeedback, setSortFeedback] = useState<Record<number, [boolean, string]>>({});
  const cardRef = useRef<HTMLDivElement>(null);

  const openMission = useCallback(
    (m: MissionDef) => {
      setMission(m);
      const s = new PlaySession(m);
      // Restore previously sorted items for c1-types
      const savedSorted = progress.sortOk[m.id];
      if (Array.isArray(savedSorted)) {
        for (const idx of savedSorted) {
          s.stats.sortedOk.add(idx);
        }
      }
      sessionRef.current = s;
      setPulse(1.0);
      setPeek(false);
      setSortFeedback({});
      if (cardRef.current) cardRef.current.scrollTop = 0;
      onUpdateProgress((prev) => ({
        ...prev,
        activeChapter: chapter,
        activeMissionId: m.id,
      }));
      bump();
    },
    [bump, chapter, onUpdateProgress, progress.sortOk]
  );

  // Sync mission when chapter changes
  useEffect(() => {
    const inChapter = missions.find((m) => m.id === mission.id);
    if (!inChapter) {
      const target =
        missions.find((m) => m.id === progress.activeMissionId) ??
        missions.find((m) => !progress.done[m.id]) ??
        missions[0];
      openMission(target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter]);

  // Reset UI local states on global reset
  useEffect(() => {
    if (resetToken > 0) {
      setQuizWrong({});
      setMatchSel({});
      setMatchChecked({});
      setSortFeedback({});
      openMission(missions[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetToken]);

  // Pulse animation
  useEffect(() => {
    if (pulse >= 1.0) return;
    let lastTs = performance.now();
    let raf = 0;
    const step = (ts: number) => {
      const dt = (ts - lastTs) / 1000;
      lastTs = ts;
      setPulse((p) => {
        const next = Math.min(1.0, p + dt / 1.1);
        if (next < 1.0) {
          raf = requestAnimationFrame(step);
        }
        return next;
      });
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [pulse]);

  const checkTask = useCallback(() => {
    const s = sessionRef.current;
    if (!progress.task[mission.id] && mission.done(s.stats, s)) {
      onUpdateProgress((prev) => ({
        ...prev,
        task: { ...prev.task, [mission.id]: true },
      }));
      onSay("Task done! The question below is unlocked.");
    }
  }, [mission, onSay, onUpdateProgress, progress.task]);

  const move = useCallback(
    (a: number) => {
      const s = sessionRef.current;
      if (s.act(a) !== null) {
        setPulse(0.0);
      }
      checkTask();
      bump();
    },
    [bump, checkTask]
  );

  // Keyboard controls (disabled while typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const keyMap: Record<string, number> = {
        ArrowUp: 0,
        w: 0,
        W: 0,
        ArrowRight: 1,
        d: 1,
        D: 1,
        ArrowDown: 2,
        s: 2,
        S: 2,
        ArrowLeft: 3,
        a: 3,
        A: 3,
      };
      const s = sessionRef.current;
      if (e.key in keyMap) {
        e.preventDefault();
        move(keyMap[e.key]);
      } else if ((e.key === "n" || e.key === "N" || e.key === "Enter" || e.key === " ") && s.over) {
        e.preventDefault();
        s.newEpisode();
        bump();
      } else if (e.key === "b" || e.key === "B") {
        e.preventDefault();
        s.newEpisode();
        bump();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bump, move]);

  const s = sessionRef.current;
  const env = s.env;
  const probs =
    (mission.tools?.includes("tally") || s.highlight === "P")
      ? s.transitionPreview().outcomes
      : null;

  const boardOptions = useMemo(
    () => ({
      path: s.path,
      fog: env.fog && !peek,
      highlight: s.highlight,
      probs,
      gamma: s.gamma,
      showRewards: s.highlight === "R",
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickCount, peek]
  );

  const last = s.last;
  let actLabel = "-";
  if (last) {
    actLabel = ARROWS[last.a];
    if (last.slipped) actLabel += `  (slipped ${ARROWS[last.actual]})`;
    else if (last.bumped) actLabel += "  (bumped)";
  }

  const taskDone = Boolean(progress.task[mission.id]);
  const quizDone = Boolean(progress.done[mission.id]);
  const quizObj = typeof mission.quiz === "function" ? mission.quiz(s.stats) : mission.quiz;
  const missionIdx = missions.findIndex((m) => m.id === mission.id);

  // Mini 3x3 observation env for c2-pomdp
  const obsMiniEnv = useMemo(() => {
    if (!mission.tools?.includes("observation")) return null;
    const view = s.env.localView(s.state).map((row) => row.split(""));
    view[1][1] = "S";
    return new GridWorldEnv(view.map((r) => r.join("")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission.id, tickCount]);

  return (
    <div className="gb-main">
      {/* Mission chips */}
      <div
        className="gb-chip-row"
        style={{ gridTemplateColumns: `repeat(${missions.length}, minmax(110px, 1fr))` }}
      >
        {missions.map((m, idx) => {
          const sel = m.id === mission.id;
          const done = Boolean(progress.done[m.id]);
          return (
            <button
              key={m.id}
              type="button"
              className={`gb-chip-btn ${sel ? "selected" : ""}`}
              onClick={() => openMission(m)}
            >
              <span>
                {idx + 1} {m.short}
              </span>
              {done && <span className="gb-tick">✓</span>}
            </button>
          );
        })}
      </div>

      {/* Main two-column area */}
      <div className="gb-grid-play">
        {/* Left column: Board + Controls + HUD + Loop & Log */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="gb-board-card">
            <div className="gb-board-wrap">
              <BoardCanvas
                env={env}
                state={s.state}
                options={boardOptions}
                renderKey={`${mission.id}-${tickCount}-${peek}`}
                onCellClick={(r, c) => {
                  s.clickCell(r, c);
                  checkTask();
                  bump();
                }}
              />
            </div>

            {s.over && (
              <div className="gb-banner">
                <div className="gb-banner-title">
                  Terminal state: the robot{" "}
                  {s.ending === "goal"
                    ? "reached the goal"
                    : s.ending === "pit"
                    ? "fell in the pit"
                    : "hit the step limit"}
                  .
                </div>
                <div className="gb-banner-sub">
                  Episode {s.episode} ended after {s.t} time steps. Return {fmt(s.ret)}.
                </div>
                <div className="gb-banner-hint">
                  Press N, Enter or any arrow to start the next episode.
                </div>
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="gb-controls-row">
            {[3, 0, 2, 1].map((a) => (
              <button
                key={a}
                type="button"
                className="gb-btn gb-arrow-btn"
                aria-label={`Move ${ARROWS[a]}`}
                onMouseEnter={() => {
                  s.previewAction = a;
                  bump();
                }}
                onMouseLeave={() => {
                  s.previewAction = null;
                  bump();
                }}
                onClick={() => move(a)}
              >
                {ARROWS[a]}
              </button>
            ))}

            <button
              type="button"
              className="gb-btn primary"
              style={{ height: 44, marginLeft: 6 }}
              disabled={!s.over}
              onClick={() => {
                s.newEpisode();
                bump();
              }}
            >
              Next episode (N)
            </button>
            <button
              type="button"
              className="gb-btn"
              style={{ height: 44 }}
              onClick={() => {
                s.newEpisode();
                bump();
              }}
            >
              Back to start (B)
            </button>
          </div>

          <div className={`gb-msg ${s.message ? "active" : ""}`}>
            {s.message || "Use the arrow keys (or WASD) or the buttons to move the robot."}
          </div>

          {/* HUD */}
          <div className="gb-hud-grid">
            <div>
              <div className="gb-hud-label">Episode</div>
              <div className="gb-hud-value">{s.episode}</div>
            </div>
            <div>
              <div className="gb-hud-label">Time step t</div>
              <div className="gb-hud-value">{s.t}</div>
            </div>
            <div>
              <div className="gb-hud-label">State</div>
              <div className="gb-hud-value">{s.stateText()}</div>
            </div>
            <div>
              <div className="gb-hud-label">Last action</div>
              <div className="gb-hud-value">{actLabel}</div>
            </div>
            <div>
              <div className="gb-hud-label">Last reward</div>
              <div className="gb-hud-value">{last && s.t !== 0 ? fmt(last.r) : "-"}</div>
            </div>
            <div>
              <div className="gb-hud-label">
                {chapter === 1 ? "Return (sum of rewards)" : "Return / discounted"}
              </div>
              <div className="gb-hud-value">
                {chapter === 1
                  ? fmt(s.ret)
                  : `${fmt(s.ret)}  /  ${fmt(Math.round(s.dret * 100) / 100)}`}
              </div>
            </div>
          </div>

          {/* Loop + History log */}
          <div className="gb-bottom-play">
            <LoopCanvas
              last={last}
              pulse={pulse}
              stateText={(st) => s.stateText(st)}
              renderKey={`${mission.id}-${tickCount}-${pulse}`}
            />
            <div>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: "var(--muted)",
                  marginBottom: 4,
                }}
              >
                What happened (newest first)
              </div>
              <div className="gb-log-list">
                {s.log.slice(0, 5).map((entry, idx) => (
                  <div
                    key={`${entry.t}-${idx}`}
                    style={{
                      color: idx === 0 ? "var(--ink)" : "var(--muted)",
                      fontWeight: idx === 0 ? 700 : 400,
                    }}
                  >
                    {s.stepText(entry)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right column: Scrollable Mission Card */}
        <div ref={cardRef} className="gb-card gb-scroll-card">
          <div>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              Chapter {mission.chapter} · Question {missionIdx + 1} of {missions.length}
            </div>
            <h2 style={{ margin: "6px 0 0", fontSize: 21, lineHeight: 1.25 }}>
              {mission.question}
            </h2>
          </div>

          {/* YOUR TASK box */}
          <div className={`gb-task-box ${taskDone ? "done" : ""}`}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 4,
              }}
            >
              <span
                className="gb-section-label"
                style={{ color: taskDone ? "var(--good)" : "var(--lid)" }}
              >
                YOUR TASK
              </span>
              {taskDone && <span className="gb-tick">✓</span>}
            </div>
            <div style={{ fontSize: 15, lineHeight: 1.45 }}>{mission.task}</div>
            <div
              style={{
                marginTop: 6,
                fontSize: 13,
                fontWeight: 700,
                color: taskDone ? "var(--good)" : "var(--muted)",
              }}
            >
              {taskDone ? "Done." : mission.progress(s.stats, s)}
            </div>
          </div>

          {/* Mission tools */}
          {mission.tools?.includes("sort") && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="gb-section-label">SORT THE EXAMPLES</div>
              {SORT_SCENARIOS.map(([text, ans, why], i) => {
                const fb = sortFeedback[i];
                const isSolved = s.stats.sortedOk.has(i) || taskDone;
                return (
                  <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ fontSize: 14, lineHeight: 1.4 }}>{text}</div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                      {SORT_LABELS.map((lab, j) => (
                        <button
                          key={lab}
                          type="button"
                          className={`gb-btn compact ${isSolved && j === ans ? "selected" : ""}`}
                          onClick={() => {
                            if (s.sortAnswer(i, j)) {
                              setSortFeedback((prev) => ({ ...prev, [i]: [true, why] }));
                              const arr = Array.from(s.stats.sortedOk);
                              onUpdateProgress((prev) => ({
                                ...prev,
                                sortOk: { ...prev.sortOk, [mission.id]: arr },
                              }));
                            } else {
                              setSortFeedback((prev) => ({
                                ...prev,
                                [i]: [false, SORT_HINTS[j]],
                              }));
                            }
                            checkTask();
                            bump();
                          }}
                        >
                          {lab}
                        </button>
                      ))}
                    </div>
                    {fb && (
                      <div
                        style={{
                          fontSize: 13,
                          color: fb[0] ? "var(--good)" : "var(--bad)",
                        }}
                      >
                        {fb[1]}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {mission.tools?.includes("state_view") && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="gb-section-label">WHAT COUNTS AS THE STATE?</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button
                  type="button"
                  className={`gb-btn ${s.stateView === "pos" ? "selected" : ""}`}
                  onClick={() => {
                    s.stateView = "pos";
                    bump();
                  }}
                >
                  (row, col)
                </button>
                <button
                  type="button"
                  className={`gb-btn ${s.stateView === "key" ? "selected" : ""}`}
                  onClick={() => {
                    s.stateView = "key";
                    checkTask();
                    bump();
                  }}
                >
                  (row, col, has_key)
                </button>
              </div>
              {s.markovWarning() && (
                <div className="gb-warning-box">
                  Same state {s.stateText()} as before, but the future is different now:{" "}
                  {s.state[2] ? "with" : "without"} the key the door{" "}
                  {s.state[2] ? "opens" : "stays shut"}. (row, col) is not Markov here.
                </div>
              )}
            </div>
          )}

          {mission.tools?.includes("slip_toggle") && (
            <div>
              <button
                type="button"
                className="gb-toggle-btn"
                onClick={() => {
                  s.setSlippery(!(s.env.slip > 0));
                  bump();
                }}
              >
                <span className={`gb-toggle-pill ${s.env.slip > 0 ? "on" : ""}`}>
                  <span className="gb-toggle-knob" />
                </span>
                <span>Slippery floor (20% chance to slide sideways)</span>
              </button>
            </div>
          )}

          {mission.tools?.includes("same_sa") && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div className="gb-section-label">SAME SQUARE, SAME MOVE: WHERE DID YOU LAND?</div>
              {(() => {
                const rows = Object.entries(s.stats.sameSa).filter(([, v]) => v.length >= 2);
                if (rows.length === 0) {
                  return (
                    <div style={{ fontSize: 13, color: "var(--muted)" }}>
                      Repeat one move from the same square to see results here.
                    </div>
                  );
                }
                return rows.slice(-6).map(([k, lands]) => {
                  const [r, c, a, slipFlag] = k.split(",").map(Number);
                  const counts: Record<string, number> = {};
                  for (const [lr, lc] of lands) {
                    const lk = `(${lr}, ${lc})`;
                    counts[lk] = (counts[lk] ?? 0) + 1;
                  }
                  const out = Object.entries(counts)
                    .map(([pos, n]) => `${pos} ×${n}`)
                    .join(",  ");
                  const multi = Object.keys(counts).length > 1;
                  return (
                    <div
                      key={k}
                      style={{
                        fontSize: 13,
                        color: multi ? "var(--bad)" : "var(--ink)",
                      }}
                    >
                      From ({r}, {c}) pressing {ARROWS[a]} [floor {slipFlag ? "ON" : "OFF"}]: {out}
                    </div>
                  );
                });
              })()}
            </div>
          )}

          {mission.tools?.includes("tally") && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div className="gb-section-label">TRANSITION PROBABILITIES</div>
              <div style={{ fontSize: 13, color: "var(--muted)" }}>
                The percentages on the board show P(s' | s, {ARROWS[s.transitionPreview().action]})
                from where the robot stands. Hover over another arrow button to change the action.
              </div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                Your moves: {s.stats.slipMoves} &nbsp;&nbsp; slipped: {s.stats.slips} (
                {s.stats.slipMoves
                  ? Math.round((100 * s.stats.slips) / s.stats.slipMoves)
                  : 0}
                %) &nbsp;&nbsp; expected: 20%
              </div>
            </div>
          )}

          {mission.tools?.includes("gamma") &&
            (() => {
              const [[lrew, lv], [rrew, rv]] = corridorValues(
                s.gamma,
                env.stepReward,
                env.smallReward,
                env.goalReward
              );
              const big = Math.max(1.0, Math.abs(lv), Math.abs(rv));
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="gb-section-label">CHOOSE γ AND COMPARE THE TWO EXITS</div>
                  <div className="gb-slider-wrap">
                    <div className="gb-slider-head">
                      <span>Discount factor γ</span>
                      <span>{s.gamma.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      className="gb-range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={s.gamma}
                      onChange={(e) => {
                        s.setGamma(Number(e.target.value));
                        checkTask();
                        bump();
                      }}
                    />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                    {[0.0, 0.5, 0.9, 1.0].map((v) => (
                      <button
                        key={v}
                        type="button"
                        className={`gb-btn compact ${Math.abs(s.gamma - v) < 1e-9 ? "selected" : ""}`}
                        onClick={() => {
                          s.setGamma(v);
                          checkTask();
                          bump();
                        }}
                      >
                        γ = {v}
                      </button>
                    ))}
                  </div>
                  {[
                    { name: "LEFT to +5 (2 moves)", rews: lrew, val: lv },
                    { name: "RIGHT to +20 (6 moves)", rews: rrew, val: rv },
                  ].map((item) => (
                    <div key={item.name} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, fontWeight: 700 }}>
                        <span>Go {item.name}</span>
                        <span>= {fmt(Math.round(item.val * 100) / 100)}</span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        {item.rews.map((r, k) => `${fmt(r)}×${Math.pow(s.gamma, k).toFixed(2)}`).join("  ")}
                      </div>
                      <div
                        style={{
                          height: 12,
                          borderRadius: 6,
                          width: `${Math.max(2, (100 * Math.abs(item.val)) / big)}%`,
                          background: item.val >= 0 ? "var(--good)" : "var(--bad)",
                        }}
                      />
                    </div>
                  ))}
                  <div style={{ fontSize: 15, fontWeight: 700 }}>
                    {Math.abs(lv - rv) < 1e-9
                      ? "A tie: with γ = 0 only the very next reward (−1 both ways) counts."
                      : lv > rv
                      ? "Best: LEFT. The far +20 shrinks too much, so the close +5 wins."
                      : "Best: RIGHT. The big +20 is worth the long walk."}
                  </div>
                </div>
              );
            })()}

          {mission.tools?.includes("observation") && obsMiniEnv && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="gb-section-label">WHAT THE ROBOT OBSERVES</div>
              <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
                <div
                  style={{
                    width: 132,
                    height: 132,
                    background: "var(--panel)",
                    borderRadius: 12,
                    padding: 4,
                    flexShrink: 0,
                  }}
                >
                  <BoardCanvas
                    env={obsMiniEnv}
                    state={[1, 1, 0]}
                    options={{}}
                    renderKey={`obs-${tickCount}`}
                  />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div
                    style={{
                      fontSize: 16,
                      fontWeight: 700,
                      color: s.aliasCount ? "var(--bad)" : "var(--ink)",
                    }}
                  >
                    This 3×3 view matches {s.aliasCount} other square
                    {s.aliasCount !== 1 ? "s" : ""}.
                  </div>
                  <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.4 }}>
                    From the inside, the robot cannot tell those squares apart. Its observation is
                    not the full state.
                  </div>
                  <button
                    type="button"
                    className="gb-toggle-btn"
                    onClick={() => setPeek((p) => !p)}
                  >
                    <span className={`gb-toggle-pill ${peek ? "on" : ""}`}>
                      <span className="gb-toggle-knob" />
                    </span>
                    <span>Peek: lift the fog</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Chapter 2 MDP Card */}
          {mission.chapter === 2 &&
            (() => {
              const info = { ...s.mdpSummary() };
              if (mission.id === "c2-mdp") {
                const seen = new Set(Array.from(s.stats.visited).map((v) => v.split(",").slice(0, 2).join(",")));
                info.S = `${seen.size} squares visited so far, of ${s.env.nStates}`;
                info.R = s.stats.rewardsSeen.size
                  ? "seen so far: " +
                    Array.from(s.stats.rewardsSeen)
                      .sort((a, b) => b - a)
                      .map(fmt)
                      .join(", ")
                  : "none seen yet: make a move";
              }
              const names: Record<string, string> = {
                S: "States",
                A: "Actions",
                P: "Transitions",
                R: "Rewards",
                γ: "Discount",
              };
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="gb-section-label">THE MDP OF THIS BOARD (click a part to see it)</div>
                  {(["S", "A", "P", "R", "γ"] as const).map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      className={`gb-mdp-row ${s.highlight === sym ? "active" : ""}`}
                      onClick={() => {
                        s.toggleHighlight(sym);
                        checkTask();
                        bump();
                      }}
                    >
                      <span className="gb-mdp-sym">{sym}</span>
                      <span className="gb-mdp-name">{names[sym]}</span>
                      <span className="gb-mdp-val">{info[sym]}</span>
                    </button>
                  ))}
                </div>
              );
            })()}

          {/* CHECK YOUR UNDERSTANDING Quiz */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="gb-section-label">CHECK YOUR UNDERSTANDING</div>
            <div style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.4 }}>{quizObj.prompt}</div>
            {!taskDone && (
              <div style={{ fontSize: 13, color: "var(--muted)" }}>
                Finish the task above to unlock this question.
              </div>
            )}

            {quizObj.type === "match" ? (
              (() => {
                const pairs = quizObj.pairs;
                const n = pairs.length;
                const sel = matchSel[mission.id] ?? Array(n).fill(null);
                const displaySel = quizDone
                  ? Array.from({ length: n }, (_, i) => MATCH_ORDER.indexOf(i))
                  : sel;
                const checked = Boolean(matchChecked[mission.id]);
                const wrongCount = checked
                  ? displaySel.filter((v, i) => v === null || MATCH_ORDER[v] !== i).length
                  : 0;
                const ready = displaySel.every((v) => v !== null) && taskDone;

                return (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ fontSize: 13, color: "var(--muted)" }}>
                      Click a meaning to cycle through the options.
                    </div>
                    {pairs.map(([sym], i) => {
                      const chosenIdx = displaySel[i];
                      const label =
                        chosenIdx !== null
                          ? pairs[MATCH_ORDER[chosenIdx]][1]
                          : "Click to choose…";
                      let stateClass = "";
                      if (quizDone) stateClass = "right";
                      else if (checked && chosenIdx !== null) {
                        stateClass = MATCH_ORDER[chosenIdx] === i ? "right" : "wrong";
                      }
                      return (
                        <div key={sym} style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
                          <div
                            style={{
                              width: 44,
                              borderRadius: 10,
                              background: "var(--ink)",
                              color: "var(--bg)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: 20,
                              fontWeight: 800,
                              flexShrink: 0,
                            }}
                          >
                            {sym}
                          </div>
                          <button
                            type="button"
                            className={`gb-choice ${stateClass}`}
                            disabled={!taskDone || quizDone}
                            onClick={() => {
                              const nextSel = [...displaySel];
                              nextSel[i] = nextSel[i] === null ? 0 : (nextSel[i]! + 1) % n;
                              setMatchSel((prev) => ({ ...prev, [mission.id]: nextSel }));
                              setMatchChecked((prev) => ({ ...prev, [mission.id]: false }));
                            }}
                          >
                            {label}
                          </button>
                        </div>
                      );
                    })}
                    {!quizDone && (
                      <div style={{ marginTop: 4 }}>
                        <button
                          type="button"
                          className="gb-btn primary"
                          disabled={!ready}
                          onClick={() => {
                            setMatchChecked((prev) => ({ ...prev, [mission.id]: true }));
                            if (displaySel.every((v, i) => v !== null && MATCH_ORDER[v] === i)) {
                              onUpdateProgress((prev) => ({
                                ...prev,
                                done: { ...prev.done, [mission.id]: true },
                                answer: {
                                  ...prev.answer,
                                  [mission.id]: "matched all five components",
                                },
                              }));
                              onSay("All five matched!");
                            }
                          }}
                        >
                          Check matches
                        </button>
                        {checked && wrongCount > 0 && (
                          <div style={{ fontSize: 13, color: "var(--bad)", marginTop: 6 }}>
                            {wrongCount} still wrong (red). Click them to try another meaning.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {(quizObj as MultipleChoiceQuiz).options.map(([text, ok, why], i) => {
                  const wrongMap = quizWrong[mission.id] ?? {};
                  const isRightShown =
                    quizDone && (ok || text === progress.answer[mission.id]);
                  const isWrongShown = Boolean(wrongMap[i]);
                  const stateClass = isRightShown ? "right" : isWrongShown ? "wrong" : "";
                  return (
                    <div key={i}>
                      <button
                        type="button"
                        className={`gb-choice ${stateClass}`}
                        disabled={!taskDone || quizDone}
                        onClick={() => {
                          if (ok) {
                            onUpdateProgress((prev) => ({
                              ...prev,
                              done: { ...prev.done, [mission.id]: true },
                              answer: { ...prev.answer, [mission.id]: text },
                            }));
                            onSay("Correct! Read the explanation below.");
                          } else {
                            setQuizWrong((prev) => ({
                              ...prev,
                              [mission.id]: { ...(prev[mission.id] ?? {}), [i]: true },
                            }));
                          }
                        }}
                      >
                        {text}
                      </button>
                      {isWrongShown && why && (
                        <div style={{ fontSize: 13, color: "var(--bad)", padding: "4px 12px" }}>
                          Not quite: {why}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {quizDone && (
              <>
                <div className="gb-explain-box">
                  <div className="gb-section-label" style={{ color: "var(--good)", marginBottom: 4 }}>
                    WHY
                  </div>
                  <div>{quizObj.explain}</div>
                </div>
                <div style={{ marginTop: 4 }}>
                  {missionIdx + 1 < missions.length ? (
                    <button
                      type="button"
                      className="gb-btn primary"
                      onClick={() => openMission(missions[missionIdx + 1])}
                    >
                      Next question →
                    </button>
                  ) : chapter === 1 ? (
                    <button
                      type="button"
                      className="gb-btn primary"
                      onClick={() => onSwitchChapter(2)}
                    >
                      On to Chapter 2 →
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="gb-btn primary"
                      onClick={() => onSwitchChapter(3)}
                    >
                      On to the RL Learning Studio →
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
