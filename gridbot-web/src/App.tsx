import React, { useCallback, useEffect, useRef, useState } from "react";
import { CHAPTER_TITLES } from "../shared/content.ts";
import {
  countProgress,
  createEmptyProgress,
  exportProgressMarkdown,
  type ProgressData,
  type SerializedLabState,
} from "../shared/session.ts";
import { api, type UserInfo } from "./api.ts";
import { AuthScreen } from "./components/AuthScreen.tsx";
import { LabSceneView } from "./components/LabSceneView.tsx";
import { PlaySceneView } from "./components/PlaySceneView.tsx";

export const App: React.FC = () => {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [progress, setProgress] = useState<ProgressData>(createEmptyProgress());
  const [labStates, setLabStates] = useState<Record<string, SerializedLabState>>({});
  const [dataLoaded, setDataLoaded] = useState(false);

  const [syncStatus, setSyncStatus] = useState<"saved" | "saving" | "error">("saved");
  const [toast, setToast] = useState<string>("");
  const toastTimer = useRef<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetToken, setResetToken] = useState(0);

  const say = useCallback((msg: string, secs = 3.5) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), secs * 1000);
  }, []);

  const loadUserData = useCallback(async () => {
    setDataLoaded(false);
    try {
      const [progRes, labRes] = await Promise.all([api.getProgress(), api.getLabStates()]);
      setProgress(progRes.progress);
      setLabStates(labRes.states);
      setSyncStatus("saved");
      setDataLoaded(true);
    } catch (err) {
      setSyncStatus("error");
      say(err instanceof Error ? err.message : "Failed to load saved progress.");
      setDataLoaded(true);
    }
  }, [say]);

  // Check active session on mount
  useEffect(() => {
    api
      .me()
      .then((res) => {
        setUser(res.user);
        return loadUserData();
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setAuthChecked(true);
      });
  }, [loadUserData]);

  // Progress persistence queue
  const progressTimer = useRef<number | null>(null);
  const updateProgress = useCallback((updater: (prev: ProgressData) => ProgressData) => {
    setProgress((prev) => {
      const next = updater(prev);
      setSyncStatus("saving");
      if (progressTimer.current) window.clearTimeout(progressTimer.current);
      progressTimer.current = window.setTimeout(() => {
        api
          .saveProgress(next)
          .then(() => setSyncStatus("saved"))
          .catch(() => setSyncStatus("error"));
      }, 150);
      return next;
    });
  }, []);

  // Lab state persistence queue per experiment key
  const labTimers = useRef<Record<string, number>>({});
  const persistLabState = useCallback((experimentKey: string, state: SerializedLabState) => {
    setLabStates((prev) => ({ ...prev, [experimentKey]: state }));
    setSyncStatus("saving");
    if (labTimers.current[experimentKey]) {
      window.clearTimeout(labTimers.current[experimentKey]);
    }
    labTimers.current[experimentKey] = window.setTimeout(() => {
      api
        .saveLabState(experimentKey, state)
        .then(() => setSyncStatus("saved"))
        .catch(() => setSyncStatus("error"));
    }, 300);
  }, []);

  const handleSaveAnswers = () => {
    const md = exportProgressMarkdown(progress);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "my_answers.md";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    say("Downloaded my_answers.md.", 5);
  };

  const handleResetProgress = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    setSyncStatus("saving");
    try {
      const res = await api.resetProgress();
      setProgress(res.progress);
      setLabStates({});
      setResetToken((t) => t + 1);
      setSyncStatus("saved");
      say("Progress reset.");
    } catch {
      setSyncStatus("error");
      say("Could not reset progress.");
    }
  };

  useEffect(() => {
    if (!user) return;
    document.title = "Gridbot: learn reinforcement learning by playing";
    const path = window.location.pathname;
    if (path === "/login" || path === "/signup") {
      window.history.replaceState(null, "", "/");
    }
  }, [user]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setUser(null);
    setProgress(createEmptyProgress());
    setLabStates({});
    setDataLoaded(false);
    window.history.replaceState(null, "", "/login");
  };

  if (!authChecked) {
    const savedTheme =
      typeof window !== "undefined" && window.localStorage.getItem("gridbot_auth_theme") === "light"
        ? "light"
        : "dark";
    return (
      <div className="gb-auth-page" data-theme={savedTheme} aria-busy="true">
        <div className="gb-auth-loading">Loading Gridbot…</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(u) => {
          setUser(u);
          loadUserData();
        }}
      />
    );
  }

  if (!dataLoaded) {
    return (
      <div className="app-shell">
        <header className="gb-header">
          <div className="gb-brand">
            <div className="gb-brand-title">Gridbot</div>
            <div className="gb-brand-sub">Loading your saved workspace…</div>
          </div>
        </header>
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            color: "var(--muted)",
            fontWeight: 600,
          }}
        >
          Restoring your progress and experiments…
        </div>
      </div>
    );
  }

  const [doneTotal, countTotal] = countProgress(progress);
  const chapter = progress.activeChapter;

  return (
    <div className="app-shell">
      <header className="gb-header">
        <div className="gb-brand">
          <div className="gb-brand-title">Gridbot</div>
          <div className="gb-brand-sub">
            Learn RL by playing · {doneTotal} of {countTotal} answered
          </div>
        </div>

        <div className="gb-chapters">
          {([1, 2, 3] as const).map((ch) => {
            const [d, t] = countProgress(progress, ch);
            return (
              <button
                key={ch}
                type="button"
                className={`gb-btn chip ${chapter === ch ? "selected" : ""}`}
                onClick={() => {
                  setConfirmReset(false);
                  updateProgress((prev) => ({ ...prev, activeChapter: ch }));
                }}
              >
                {ch} &nbsp;{CHAPTER_TITLES[ch]} &nbsp; {d}/{t}
              </button>
            );
          })}
        </div>

        <div className="gb-header-actions">
          <button type="button" className="gb-btn ghost compact" onClick={handleSaveAnswers}>
            Save answers
          </button>
          <button type="button" className="gb-btn ghost compact" onClick={handleResetProgress}>
            {confirmReset ? "Sure? Click again" : "Reset progress"}
          </button>

          <div className="gb-user-pill" title={`Logged in as ${user.email}`}>
            <span className={`gb-sync-dot ${syncStatus}`} />
            <span>{user.displayName}</span>
            <span style={{ color: "var(--muted)", fontWeight: 500, fontSize: 12 }}>
              {syncStatus === "saving" ? "Saving…" : syncStatus === "error" ? "Sync error" : "Saved"}
            </span>
          </div>

          <button type="button" className="gb-btn ghost compact" onClick={handleLogout}>
            Log out
          </button>
        </div>
      </header>

      {chapter === 3 ? (
        <LabSceneView
          progress={progress}
          labStates={labStates}
          onUpdateProgress={updateProgress}
          onPersistLabState={persistLabState}
          onSay={say}
          resetToken={resetToken}
        />
      ) : (
        <PlaySceneView
          chapter={chapter}
          progress={progress}
          onUpdateProgress={updateProgress}
          onSwitchChapter={(ch) => updateProgress((prev) => ({ ...prev, activeChapter: ch }))}
          onSay={say}
          resetToken={resetToken}
        />
      )}

      {toast && <div className="gb-toast">{toast}</div>}
    </div>
  );
};

export default App;
