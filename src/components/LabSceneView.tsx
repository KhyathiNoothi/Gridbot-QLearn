import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, FolderOpen, Trash2 } from "lucide-react";
import { BUILD_HELP, EXPERIMENTS, type ExperimentDef, type LabConfig } from "../../shared/content.ts";
import { ARROWS } from "../../shared/env.ts";
import { LAB_MAPS, MAP_TITLES } from "../../shared/maps.ts";
import { LabSession, fmt, type ProgressData, type SerializedLabState } from "../../shared/session.ts";
import { argmax } from "../../shared/qlearning.ts";
import { api, type SnapshotSummary } from "../api.ts";
import { getColors, mix, movingAverage } from "../canvas/renderBoard.ts";
import { BoardCanvas, ChartCanvas } from "./CanvasWidgets.tsx";
import { MetalButton } from "./LiquidGlassButton.tsx";

const SLIDERS_LEFT: [keyof LabConfig, string, number, number, number][] = [
  ["alpha", "α learning rate", 0.05, 1.0, 0.05],
  ["gamma", "γ discount", 0.0, 0.99, 0.01],
  ["epsilon", "ε exploration", 0.0, 1.0, 0.01],
];

const SLIDERS_RIGHT: [keyof LabConfig, string, number, number, number][] = [
  ["slip", "Slip probability", 0.0, 0.4, 0.05],
  ["step_reward", "Reward per move", -2.0, 0.0, 0.5],
  ["replay", "Replay per move", 0, 20, 1],
];

interface LabSceneViewProps {
  progress: ProgressData;
  labStates: Record<string, SerializedLabState>;
  onUpdateProgress: (updater: (prev: ProgressData) => ProgressData) => void;
  onPersistLabState: (experimentKey: string, state: SerializedLabState) => void;
  onSay: (msg: string, secs?: number) => void;
  resetToken: number;
  appTheme?: "light" | "dark";
}

export const LabSceneView: React.FC<LabSceneViewProps> = ({
  progress,
  labStates,
  onUpdateProgress,
  onPersistLabState,
  onSay,
  resetToken,
  appTheme = "light",
}) => {
  const initialExp = useMemo(() => {
    return (
      EXPERIMENTS.find((e) => e.id === progress.activeExperimentId) ??
      EXPERIMENTS.find((e) => !progress.done[e.id]) ??
      EXPERIMENTS[0]
    );
  }, [progress.activeExperimentId, progress.done]);

  const [exp, setExp] = useState<ExperimentDef | null>(initialExp);
  const [buildMode, setBuildMode] = useState(false);
  const [brush, setBrush] = useState("#");
  const [showTest, setShowTest] = useState(false);
  const [numbers, setNumbers] = useState(true);
  const [watching, setWatching] = useState<"learn" | "greedy" | null>(null);
  const [tickCount, setTickCount] = useState(0);

  // Snapshots modal state
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [showSnapshotsModal, setShowSnapshotsModal] = useState(false);
  const [snapshotName, setSnapshotName] = useState("");
  const [snapBusy, setSnapBusy] = useState(false);

  const labRef = useRef<LabSession>(new LabSession());
  const cardRef = useRef<HTMLDivElement>(null);
  const bump = useCallback(() => setTickCount((n) => n + 1), []);

  const currentKey = buildMode ? "__build__" : exp?.id ?? EXPERIMENTS[0].id;

  const persistNow = useCallback(
    (keyOverride?: string, numOverride?: boolean) => {
      const key = keyOverride ?? (buildMode ? "__build__" : exp?.id ?? EXPERIMENTS[0].id);
      onPersistLabState(key, labRef.current.serialize(numOverride ?? numbers));
    },
    [buildMode, exp, numbers, onPersistLabState]
  );

  // Hydrate initial experiment on mount
  useEffect(() => {
    const lab = labRef.current;
    const saved = labStates[initialExp.id];
    if (saved) {
      lab.hydrate(saved);
      setNumbers(saved.numbers ?? true);
    } else {
      lab.setupExperiment(initialExp);
    }
    bump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load snapshot list once
  useEffect(() => {
    api
      .listSnapshots()
      .then((res) => setSnapshots(res.snapshots))
      .catch(() => {});
  }, []);

  // Handle global reset
  useEffect(() => {
    if (resetToken > 0) {
      const first = EXPERIMENTS[0];
      setExp(first);
      setBuildMode(false);
      setShowTest(false);
      setWatching(null);
      labRef.current.setupExperiment(first);
      bump();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetToken]);

  const checkCompletion = useCallback(
    (targetExp: ExperimentDef | null = exp, predictOverride?: Record<string, [string, boolean]>) => {
      if (!targetExp) return;
      const pred = predictOverride ?? progress.predict;
      if (!progress.done[targetExp.id] && targetExp.id in pred && labRef.current.experimentDone(targetExp)) {
        onUpdateProgress((prev) => ({
          ...prev,
          done: { ...prev.done, [targetExp.id]: true },
        }));
        onSay("Experiment complete! Read the takeaway.");
      }
    },
    [exp, onSay, onUpdateProgress, progress.done, progress.predict]
  );

  const openExperiment = useCallback(
    (target: ExperimentDef) => {
      labRef.current.stop();
      setWatching(null);
      setExp(target);
      setBuildMode(false);
      setShowTest(false);
      const saved = labStates[target.id];
      if (saved) {
        labRef.current.hydrate(saved);
        setNumbers(saved.numbers ?? true);
      } else {
        labRef.current.setupExperiment(target);
      }
      if (cardRef.current) cardRef.current.scrollTop = 0;
      onUpdateProgress((prev) => ({
        ...prev,
        activeChapter: 3,
        activeExperimentId: target.id,
      }));
      bump();
    },
    [bump, labStates, onUpdateProgress]
  );

  const openBuild = useCallback(() => {
    labRef.current.stop();
    setWatching(null);
    setExp(null);
    setBuildMode(true);
    setShowTest(false);
    const saved = labStates.__build__;
    if (saved) {
      labRef.current.hydrate(saved);
      setNumbers(saved.numbers ?? true);
    }
    if (cardRef.current) cardRef.current.scrollTop = 0;
    onUpdateProgress((prev) => ({ ...prev, activeChapter: 3 }));
    bump();
  }, [bump, labStates, onUpdateProgress]);

  // Animation loop for Watch 1 / Greedy run (every 70ms like desktop game.py)
  useEffect(() => {
    if (!watching) return;
    const id = window.setInterval(() => {
      const stillRunning = labRef.current.tick();
      bump();
      if (!stillRunning) {
        setWatching(null);
        checkCompletion();
        persistNow();
      }
    }, 70);
    return () => window.clearInterval(id);
  }, [bump, checkCompletion, persistNow, watching]);

  const lab = labRef.current;
  const cfg = lab.cfg;

  const updateSlider = (key: keyof LabConfig, rawVal: number) => {
    const val = key === "replay" ? Math.round(rawVal) : rawVal;
    (lab.cfg[key] as number) = val;
    lab.applyCfg();
    persistNow();
    bump();
  };

  const updateToggle = (key: "decay_alpha" | "reverse", val: boolean) => {
    lab.cfg[key] = val;
    lab.applyCfg();
    persistNow();
    bump();
  };

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshotName.trim()) return;
    setSnapBusy(true);
    try {
      const res = await api.saveSnapshot(
        snapshotName.trim(),
        currentKey,
        lab.serialize(numbers)
      );
      setSnapshots((prev) => [res.snapshot, ...prev]);
      setSnapshotName("");
      onSay(`Saved snapshot "${res.snapshot.name}".`);
    } catch (err) {
      onSay(err instanceof Error ? err.message : "Could not save snapshot.");
    } finally {
      setSnapBusy(false);
    }
  };

  const handleLoadSnapshot = async (id: string) => {
    setSnapBusy(true);
    try {
      const res = await api.loadSnapshot(id);
      lab.stop();
      setWatching(null);
      setShowTest(false);
      lab.hydrate(res.snapshot.state);
      setNumbers(res.snapshot.state.numbers ?? true);
      persistNow();
      setShowSnapshotsModal(false);
      onSay(`Loaded "${res.snapshot.name}".`);
      bump();
    } catch (err) {
      onSay(err instanceof Error ? err.message : "Could not load snapshot.");
    } finally {
      setSnapBusy(false);
    }
  };

  const handleDeleteSnapshot = async (id: string) => {
    try {
      await api.deleteSnapshot(id);
      setSnapshots((prev) => prev.filter((s) => s.id !== id));
    } catch {
      onSay("Could not delete snapshot.");
    }
  };

  const activeEnv = showTest && lab.tested ? lab.tested.env : lab.env;
  const activeState =
    showTest && lab.tested
      ? lab.tested.path[lab.tested.path.length - 1]
      : lab.curState;
  const activePath = showTest && lab.tested ? lab.tested.path : lab.curPath;

  const boardOptions = useMemo(
    () => ({
      path: activePath,
      Q: lab.agent.Q,
      numbers,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickCount, numbers, showTest]
  );

  const avgReturn = useMemo(() => {
    if (lab.returns.length === 0) return null;
    const ma = movingAverage(lab.returns);
    return ma[ma.length - 1];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickCount]);

  const pal = getColors();

  const seriesReturn = useMemo(() => {
    const c = getColors();
    const faint = mix(c.LINE, c.INK, 0.15);
    return [
      { data: lab.returns, color: faint, width: 1 },
      { data: movingAverage(lab.returns), color: c.INK, width: 3, label: "this run" },
      ...lab.pins.map((p) => ({
        data: movingAverage(p.returns),
        color: p.color,
        width: 2,
        label: p.label.slice(0, 26),
      })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickCount, appTheme]);

  const secondKey = exp && exp.chart === "dq" ? "dq" : "frontier";
  const secondTitle =
    secondKey === "dq" ? "Biggest Q change per episode" : "Squares that know the way";
  const seriesSecond = useMemo(() => {
    const c = getColors();
    const data = secondKey === "dq" ? lab.maxDq : lab.frontier;
    return [
      { data, color: c.LID, width: 2, label: "this run" },
      ...lab.pins.map((p) => ({
        data: p.second[secondKey],
        color: p.color,
        width: 2,
      })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickCount, secondKey, appTheme]);

  const leftSliders = lab.env.hasCoin
    ? [...SLIDERS_LEFT, ["coin_reward", "Coin reward", 0.0, 5.0, 0.5] as const]
    : SLIDERS_LEFT;

  const fundamentalExps = useMemo(
    () => EXPERIMENTS.filter((e) => e.group === "fundamentals"),
    []
  );
  const guidedExps = useMemo(
    () => EXPERIMENTS.filter((e) => e.group === "experiments"),
    []
  );
  const fundamentalsDone = fundamentalExps.filter((e) => Boolean(progress.done[e.id])).length;
  const guidedDone = guidedExps.filter((e) => Boolean(progress.done[e.id])).length;

  const inspected = lab.inspectedCell ?? [lab.env.startState[0], lab.env.startState[1]];
  const inspectedIdx = lab.env.stateIndex([inspected[0], inspected[1], 0]);
  const inspectedQ = lab.agent.Q[inspectedIdx] ?? [0, 0, 0, 0];
  const inspectedN = lab.agent.N[inspectedIdx] ?? [0, 0, 0, 0];
  const inspectedBest = argmax(inspectedQ);
  const tdTrace = lab.lastTdTrace();

  return (
    <div className="gb-main">
      {/* Two-group RL Learning Studio Navigation */}
      <div className="gb-studio-nav">
        <div className="gb-studio-group">
          <div className="gb-studio-group-head">
            <span>Part 1 · Q-Learning Fundamentals</span>
            <span>
              {fundamentalsDone}/{fundamentalExps.length}
            </span>
          </div>
          <div className="gb-studio-group-chips">
            {fundamentalExps.map((e, idx) => {
              const sel = !buildMode && exp?.id === e.id;
              const done = Boolean(progress.done[e.id]);
              return (
                <button
                  key={e.id}
                  type="button"
                  className={`gb-chip-btn ${sel ? "selected" : ""}`}
                  style={{ fontSize: 12, padding: "6px 8px" }}
                  onClick={() => openExperiment(e)}
                >
                  <span>
                    {idx + 1}. {e.short}
                  </span>
                  {done && <span className="gb-tick">✓</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="gb-studio-group">
          <div className="gb-studio-group-head">
            <span>Part 2 · Guided Experiments</span>
            <span>
              {guidedDone}/{guidedExps.length}
            </span>
          </div>
          <div className="gb-studio-group-chips">
            {guidedExps.map((e, idx) => {
              const sel = !buildMode && exp?.id === e.id;
              const done = Boolean(progress.done[e.id]);
              return (
                <button
                  key={e.id}
                  type="button"
                  className={`gb-chip-btn ${sel ? "selected" : ""}`}
                  style={{ fontSize: 12, padding: "6px 8px" }}
                  onClick={() => openExperiment(e)}
                >
                  <span>
                    {fundamentalExps.length + idx + 1}. {e.short}
                  </span>
                  {done && <span className="gb-tick">✓</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="gb-studio-group gb-studio-sandbox">
          <div className="gb-studio-group-head">
            <span>Sandbox</span>
          </div>
          <button
            type="button"
            className={`gb-chip-btn ${buildMode ? "selected" : ""}`}
            style={{ fontSize: 12, padding: "6px 10px" }}
            onClick={openBuild}
          >
            Build a grid
          </button>
        </div>
      </div>

      {/* Main two-column Lab area */}
      <div className="gb-grid-lab">
        {/* Left column: Board + Action buttons + Sliders + Toggles */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="gb-board-card">
            <div className="gb-lab-board-wrap">
              <BoardCanvas
                env={activeEnv}
                state={activeState}
                options={boardOptions}
                renderKey={`${currentKey}-${tickCount}-${numbers}-${showTest}`}
                onCellClick={
                  buildMode
                    ? (r, c) => {
                        lab.paint(r, c, brush);
                        persistNow("__build__");
                        bump();
                      }
                    : (r, c) => {
                        if (lab.inspectCell(r, c)) {
                          checkCompletion();
                          persistNow();
                        }
                        bump();
                      }
                }
              />

              {!buildMode && (
                <>
                  <div className="gb-legend-overlay">
                    <div style={{ fontWeight: 700 }}>Legend</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className="gb-legend-swatch" style={{ background: pal.GOOD }} />
                      <span>good</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className="gb-legend-swatch" style={{ background: pal.BAD }} />
                      <span>bad</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span
                        className="gb-legend-swatch"
                        style={{ background: mix(pal.TILE, pal.LINE, 0.6) }}
                      />
                      <span>untried</span>
                    </div>
                  </div>

                  <div className="gb-legend-right">
                    <div>
                      <strong>numbers:</strong> Q-values
                    </div>
                    <div>
                      <strong>arrow:</strong> best move
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="gb-msg active">
            {showTest && lab.tested ? `New layout, same Q-table: ${lab.tested.text}` : lab.message}
          </div>

          {/* Primary train/watch row */}
          <div className="gb-controls-row">
            <button
              type="button"
              className="gb-btn primary"
              onClick={() => {
                setShowTest(false);
                lab.watchEpisode();
                setWatching("learn");
                bump();
              }}
            >
              Watch 1
            </button>
            {[10, 100, 500].map((n) => (
              <button
                key={n}
                type="button"
                className="gb-btn"
                onClick={() => {
                  setShowTest(false);
                  setWatching(null);
                  lab.train(n);
                  checkCompletion();
                  persistNow();
                  bump();
                }}
              >
                Train {n}
              </button>
            ))}
            <button
              type="button"
              className="gb-btn"
              onClick={() => {
                setShowTest(false);
                lab.watchGreedy();
                setWatching("greedy");
                bump();
              }}
            >
              Greedy run
            </button>
            <button
              type="button"
              className="gb-btn ghost"
              onClick={() => {
                lab.stop();
                setWatching(null);
                persistNow();
                bump();
              }}
            >
              Stop
            </button>
          </div>

          {/* Secondary actions + snapshots */}
          <div className="gb-controls-row">
            <button
              type="button"
              className="gb-btn"
              onClick={() => {
                setShowTest(false);
                setWatching(null);
                lab.resetLearning();
                persistNow();
                bump();
              }}
            >
              Reset learning
            </button>
            <button
              type="button"
              className="gb-btn"
              onClick={() => {
                lab.pin();
                persistNow();
                bump();
              }}
            >
              Pin run
            </button>
            <button
              type="button"
              className="gb-btn"
              onClick={() => {
                lab.pins = [];
                persistNow();
                bump();
              }}
            >
              Clear pins
            </button>

            {exp?.actions?.includes("move_goal") && (
              <button
                type="button"
                className="gb-btn"
                onClick={() => {
                  setWatching(null);
                  lab.moveGoal();
                  persistNow();
                  bump();
                }}
              >
                {lab.goalMoved ? "Put goal back" : "Move the goal"}
              </button>
            )}

            {exp?.actions?.includes("test_layout") &&
              (showTest ? (
                <button type="button" className="gb-btn" onClick={() => setShowTest(false)}>
                  Back to training map
                </button>
              ) : (
                <button
                  type="button"
                  className="gb-btn"
                  onClick={() => {
                    lab.testLayout();
                    setShowTest(lab.tested !== null);
                    checkCompletion();
                    persistNow();
                    bump();
                  }}
                >
                  Test on new layout
                </button>
              ))}

            <button
              type="button"
              className="gb-btn ghost"
              onClick={() => setShowSnapshotsModal(true)}
              title="Save or load named Q-learning runs and custom grids in your account"
            >
              <FolderOpen size={15} />
              <span>Saved runs ({snapshots.length})</span>
            </button>
          </div>

          {/* Sliders */}
          <div className="gb-sliders-grid">
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {leftSliders.map(([key, label, lo, hi, step]) => (
                <div key={key} className="gb-slider-wrap">
                  <div className="gb-slider-head">
                    <span>{label}</span>
                    <span>{Number(cfg[key]).toFixed(2).replace(/\.?0+$/, (m) => (m === ".00" ? "" : m))}</span>
                  </div>
                  <input
                    type="range"
                    className="gb-range"
                    min={lo}
                    max={hi}
                    step={step}
                    value={Number(cfg[key])}
                    onChange={(e) => updateSlider(key, Number(e.target.value))}
                  />
                </div>
              ))}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {SLIDERS_RIGHT.map(([key, label, lo, hi, step]) => (
                <div key={key} className="gb-slider-wrap">
                  <div className="gb-slider-head">
                    <span>{label}</span>
                    <span>{key === "replay" ? String(cfg[key]) : String(cfg[key])}</span>
                  </div>
                  <input
                    type="range"
                    className="gb-range"
                    min={lo}
                    max={hi}
                    step={step}
                    value={Number(cfg[key])}
                    onChange={(e) => updateSlider(key, Number(e.target.value))}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Toggles */}
          <div className="gb-controls-row" style={{ gap: 18 }}>
            <button
              type="button"
              className="gb-toggle-btn"
              onClick={() => updateToggle("decay_alpha", !cfg.decay_alpha)}
            >
              <span className={`gb-toggle-pill ${cfg.decay_alpha ? "on" : ""}`}>
                <span className="gb-toggle-knob" />
              </span>
              <span>α = 1/visits</span>
            </button>

            <button
              type="button"
              className="gb-toggle-btn"
              onClick={() => updateToggle("reverse", !cfg.reverse)}
            >
              <span className={`gb-toggle-pill ${cfg.reverse ? "on" : ""}`}>
                <span className="gb-toggle-knob" />
              </span>
              <span>Backwards replay</span>
            </button>

            <button
              type="button"
              className="gb-toggle-btn"
              onClick={() => {
                const next = !numbers;
                setNumbers(next);
                persistNow(currentKey, next);
              }}
            >
              <span className={`gb-toggle-pill ${numbers ? "on" : ""}`}>
                <span className="gb-toggle-knob" />
              </span>
              <span>Show Q numbers</span>
            </button>
          </div>
        </div>

        {/* Right column: Experiment/Build card + Stats + Dual Charts */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div ref={cardRef} className="gb-card gb-lab-card">
            {buildMode ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <h2 style={{ margin: 0, fontSize: 21 }}>Build your own grid</h2>
                <div style={{ fontSize: 14, lineHeight: 1.5 }}>{BUILD_HELP}</div>

                <div>
                  <div className="gb-section-label" style={{ marginBottom: 6 }}>
                    BRUSH
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {LabSession.BRUSHES.map(([ch, label]) => (
                      <button
                        key={ch}
                        type="button"
                        className={`gb-btn compact ${brush === ch ? "selected" : ""}`}
                        onClick={() => setBrush(ch)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="gb-section-label" style={{ marginBottom: 6 }}>
                    SIZE ({lab.rows.length} rows × {lab.rows[0].length} columns)
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {(
                      [
                        ["+ row", 1, 0],
                        ["− row", -1, 0],
                        ["+ column", 0, 1],
                        ["− column", 0, -1],
                      ] as const
                    ).map(([label, dr, dc]) => (
                      <button
                        key={label}
                        type="button"
                        className="gb-btn compact"
                        onClick={() => {
                          lab.resize(dr, dc);
                          persistNow("__build__");
                          bump();
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="gb-section-label" style={{ marginBottom: 6 }}>
                    START FROM A PRESET
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {LAB_MAPS.map((name) => (
                      <button
                        key={name}
                        type="button"
                        className="gb-btn compact"
                        onClick={() => {
                          lab.loadMap(name);
                          persistNow("__build__");
                          bump();
                        }}
                      >
                        {MAP_TITLES[name]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : exp ? (
              <>
                <div>
                  <div style={{ fontSize: 13, color: "var(--muted)", fontWeight: 600 }}>
                    {exp.group === "fundamentals"
                      ? `Part 1 · Q-Learning Fundamentals (${fundamentalExps.findIndex((e) => e.id === exp.id) + 1} of ${fundamentalExps.length})`
                      : `Part 2 · Guided Experiments (${guidedExps.findIndex((e) => e.id === exp.id) + 1} of ${guidedExps.length})`}
                  </div>
                  <h2 style={{ margin: "6px 0 0", fontSize: 19, lineHeight: 1.3 }}>
                    {exp.question}
                  </h2>
                </div>

                {exp.tools?.includes("q_inspector") && (
                  <div className="gb-studio-tool-box">
                    <div className="gb-section-label">
                      Q-TABLE INSPECTOR · STATE ({inspected[0]}, {inspected[1]})
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      Click any open square on the board to inspect its 4 Q(s, a) entries.
                    </div>
                    <div className="gb-qtable-row-grid">
                      {ARROWS.map((arrow, idx) => {
                        const val = Math.round((inspectedQ[idx] ?? 0) * 100) / 100;
                        const visits = inspectedN[idx] ?? 0;
                        const isBest = idx === inspectedBest && inspectedQ.some((v) => v !== 0);
                        return (
                          <div key={arrow} className={`gb-qtable-cell ${isBest ? "best" : ""}`}>
                            <div style={{ fontSize: 15, fontWeight: 800 }}>{arrow}</div>
                            <div style={{ fontSize: 14, fontWeight: 700 }}>{fmt(val)}</div>
                            <div style={{ fontSize: 11, color: "var(--muted)" }}>
                              visits: {visits}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {exp.tools?.includes("td_trace") && (
                  <div className="gb-studio-tool-box">
                    <div className="gb-section-label">LIVE Q-LEARNING UPDATE EQUATION</div>
                    {tdTrace ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                        <div>
                          Step: <strong>({tdTrace.sState[0]}, {tdTrace.sState[1]})</strong>{" "}
                          {ARROWS[tdTrace.a]} →{" "}
                          <strong>({tdTrace.s2State[0]}, {tdTrace.s2State[1]})</strong>{" "}
                          {tdTrace.done ? "(terminal)" : ""}, reward{" "}
                          <strong>{fmt(tdTrace.r)}</strong>
                        </div>
                        <div className="gb-formula-line">
                          target = {fmt(Math.round(tdTrace.r * 100) / 100)} +{" "}
                          {tdTrace.gamma.toFixed(2)} × {fmt(Math.round(tdTrace.maxNext * 100) / 100)}{" "}
                          = <strong>{fmt(Math.round(tdTrace.target * 100) / 100)}</strong>
                        </div>
                        <div className="gb-formula-line">
                          Q_new = {fmt(Math.round(tdTrace.oldQ * 100) / 100)} +{" "}
                          {tdTrace.alpha.toFixed(2)} × (
                          {fmt(Math.round(tdTrace.target * 100) / 100)} −{" "}
                          {fmt(Math.round(tdTrace.oldQ * 100) / 100)}) ={" "}
                          <strong>{fmt(Math.round(tdTrace.newQ * 100) / 100)}</strong>
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        Press <strong>Watch 1</strong> or <strong>Train 10</strong> to see the live Q(s, a) update formula here.
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div className="gb-section-label">WHAT TO DO</div>
                  {exp.steps.map((step, idx) => (
                    <div key={idx} style={{ display: "flex", gap: 8, fontSize: 14, lineHeight: 1.45 }}>
                      <strong>{idx + 1}.</strong>
                      <span>{step}</span>
                    </div>
                  ))}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="gb-section-label">PREDICT FIRST</div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>{exp.predict[0]}</div>
                  {(() => {
                    const made = progress.predict[exp.id];
                    return (
                      <>
                        {exp.predict[1].map(([text, ok]) => {
                          const stateClass =
                            made && made[0] === text ? (ok ? "right" : "wrong") : "";
                          return (
                            <button
                              key={text}
                              type="button"
                              className={`gb-choice ${stateClass}`}
                              disabled={Boolean(made)}
                              onClick={() => {
                                const nextPred: Record<string, [string, boolean]> = {
                                  ...progress.predict,
                                  [exp.id]: [text, ok],
                                };
                                onUpdateProgress((prev) => ({
                                  ...prev,
                                  predict: nextPred,
                                }));
                                checkCompletion(exp, nextPred);
                              }}
                            >
                              {text}
                            </button>
                          );
                        })}
                        {made && (
                          <div style={{ fontSize: 13, color: "var(--muted)" }}>
                            Prediction locked in. Now run the experiment and see if you were right.
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="gb-section-label">PROGRESS</div>
                  {lab.partProgress(exp).map(([label, have, need]) => (
                    <div key={label}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                        <span>{label}</span>
                        <strong>
                          {have} / {need}
                        </strong>
                      </div>
                      <div
                        style={{
                          height: 6,
                          borderRadius: 3,
                          background: "var(--line)",
                          marginTop: 4,
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            height: "100%",
                            width: `${(100 * have) / need}%`,
                            background: "var(--good)",
                            borderRadius: 3,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                  {!progress.predict[exp.id] && (
                    <div style={{ fontSize: 13, color: "var(--muted)" }}>
                      Make a prediction above. The takeaway unlocks when the runs are done.
                    </div>
                  )}
                </div>

                {progress.done[exp.id] && (
                  <div className="gb-explain-box">
                    <div className="gb-section-label" style={{ color: "var(--good)", marginBottom: 4 }}>
                      TAKEAWAY
                    </div>
                    {exp.take.map((t, idx) => (
                      <p
                        key={idx}
                        style={{
                          margin: idx === 0 ? 0 : "8px 0 0",
                          fontWeight: t.startsWith("Q(") ? 700 : 400,
                        }}
                      >
                        {t}
                      </p>
                    ))}
                  </div>
                )}
              </>
            ) : null}
          </div>

          {/* Stats tiles */}
          <div className="gb-stats-tiles">
            <div>
              <div className="gb-hud-label">Episodes</div>
              <div className="gb-hud-value">{lab.episodes}</div>
            </div>
            <div>
              <div className="gb-hud-label">Avg return (last 20)</div>
              <div className="gb-hud-value">
                {avgReturn !== null ? fmt(Math.round(avgReturn * 10) / 10) : "-"}
              </div>
            </div>
            <div>
              <div className="gb-hud-label">First solved</div>
              <div className="gb-hud-value">
                {lab.solvedAt ? `episode ${lab.solvedAt}` : "-"}
              </div>
            </div>
            <div>
              <div className="gb-hud-label">Squares that know the way</div>
              <div className="gb-hud-value">{lab.knowsTheWay()}</div>
            </div>
          </div>

          <div style={{ fontSize: 14, fontWeight: 700 }}>
            Greedy path: {lab.greedyText()}
          </div>

          {/* Dual Charts */}
          <div className="gb-charts-row">
            <div className="gb-chart-box">
              <ChartCanvas
                title="Return per episode (avg of 20)"
                series={seriesReturn}
                renderKey={`${currentKey}-${tickCount}`}
              />
            </div>
            <div className="gb-chart-box">
              <ChartCanvas
                title={secondTitle}
                series={seriesSecond}
                renderKey={`${currentKey}-${secondKey}-${tickCount}`}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Saved Runs / Snapshots Modal */}
      {showSnapshotsModal && (
        <div className="gb-modal-backdrop" onClick={() => setShowSnapshotsModal(false)}>
          <div className="gb-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 19 }}>Saved experiment runs & custom grids</h2>
              <button
                type="button"
                className="gb-btn compact ghost"
                onClick={() => setShowSnapshotsModal(false)}
              >
                Close
              </button>
            </div>
            <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>
              Your active work in every experiment is saved automatically. Use snapshots below to
              save named Q-tables, learning curves, or custom maps to revisit from any device.
            </p>

            <form
              onSubmit={handleSaveSnapshot}
              style={{ display: "flex", gap: 8, marginBottom: 18 }}
            >
              <input
                type="text"
                value={snapshotName}
                onChange={(e) => setSnapshotName(e.target.value)}
                placeholder={`Name this run (e.g., ${MAP_TITLES[lab.mapName] ?? lab.mapName} ep ${lab.episodes})`}
                maxLength={80}
                style={{
                  flex: 1,
                  padding: "9px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--edge)",
                  fontSize: 14,
                }}
              />
              <MetalButton variant="primary" type="submit" disabled={snapBusy || !snapshotName.trim()}>
                <Bookmark size={15} />
                <span>Save snapshot</span>
              </MetalButton>
            </form>

            {snapshots.length === 0 ? (
              <div
                style={{
                  padding: 18,
                  textAlign: "center",
                  background: "var(--panel)",
                  borderRadius: 12,
                  color: "var(--muted)",
                  fontSize: 14,
                }}
              >
                No saved snapshots yet. Train an experiment or build a grid, then save it here.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 12px",
                      border: "1px solid var(--line)",
                      borderRadius: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{snap.name}</div>
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        {MAP_TITLES[snap.mapName] ?? snap.mapName} · {snap.episodes} episodes
                        {snap.solvedAt ? ` · solved ep ${snap.solvedAt}` : ""} ·{" "}
                        {new Date(snap.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className="gb-btn compact"
                        disabled={snapBusy}
                        onClick={() => handleLoadSnapshot(snap.id)}
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        className="gb-btn compact ghost"
                        aria-label={`Delete ${snap.name}`}
                        onClick={() => handleDeleteSnapshot(snap.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
