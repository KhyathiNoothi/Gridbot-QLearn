import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Moon, Shield, Sun } from "lucide-react";
import { CHAPTER_TITLES } from "../shared/content.ts";
import {
  countProgress,
  createEmptyProgress,
  exportProgressMarkdown,
  type ProgressData,
  type SerializedLabState,
} from "../shared/session.ts";
import { api, type UserInfo } from "./api.ts";
import { AdminPage } from "./components/AdminPage.tsx";
import { AuthScreen } from "./components/AuthScreen.tsx";
import BackgroundPixelStars from "./components/BackgroundPixelStars.tsx";
import { LabSceneView } from "./components/LabSceneView.tsx";
import { GlassFilter, LiquidButton, MetalButton } from "./components/LiquidGlassButton.tsx";
import { PlaySceneView } from "./components/PlaySceneView.tsx";

type AppTheme = "dark" | "light";
const APP_THEME_KEY = "gridbot_app_theme";

function getInitialAppTheme(): AppTheme {
  if (typeof window === "undefined") return "dark";
  return window.localStorage.getItem(APP_THEME_KEY) === "light" ? "light" : "dark";
}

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
  const [appTheme, setAppTheme] = useState<AppTheme>(getInitialAppTheme);
  const [routePath, setRoutePath] = useState<string>(() =>
    typeof window !== "undefined" ? window.location.pathname : "/"
  );

  const navigateTo = useCallback((path: string) => {
    if (typeof window !== "undefined" && window.location.pathname !== path) {
      window.history.pushState(null, "", path);
    }
    setRoutePath(path);
  }, []);

  useEffect(() => {
    const onPopState = () => setRoutePath(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const isAdminRoute = routePath === "/admin" || (routePath.startsWith("/admin/") && routePath !== "/admin/login");

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (user) {
      document.documentElement.dataset.appTheme = appTheme;
    } else {
      delete document.documentElement.dataset.appTheme;
    }
  }, [appTheme, user]);

  const toggleAppTheme = useCallback(() => {
    setAppTheme((prev) => {
      const next: AppTheme = prev === "dark" ? "light" : "dark";
      window.localStorage.setItem(APP_THEME_KEY, next);
      return next;
    });
  }, []);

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
    const path = window.location.pathname;
    if (path === "/admin/login") {
      const next = user.role === "admin" ? "/admin" : "/";
      window.history.replaceState(null, "", next);
      setRoutePath(next);
      return;
    }
    if (isAdminRoute) return;
    document.title = "Gridbot: learn reinforcement learning by playing";
    if (path === "/login" || path === "/signup") {
      window.history.replaceState(null, "", "/");
      setRoutePath("/");
    }
  }, [user, isAdminRoute]);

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
    setRoutePath("/login");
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
        onAuthenticated={(u, redirectPath) => {
          setUser(u);
          if (redirectPath) {
            navigateTo(redirectPath);
          }
          loadUserData();
        }}
      />
    );
  }

  if (isAdminRoute) {
    return (
      <>
        <AdminPage
          user={user}
          appTheme={appTheme}
          onToggleTheme={toggleAppTheme}
          onBackToApp={() => navigateTo("/")}
          onLogout={handleLogout}
          onSay={say}
        />
        {toast && <div className="gb-toast">{toast}</div>}
      </>
    );
  }

  if (!dataLoaded) {
    return (
      <div className="app-shell" data-app-theme={appTheme}>
        <BackgroundPixelStars variant={appTheme} />
        <header className="gb-header">
          <div className="gb-brand">
            <div className="gb-brand-title">Gridbot</div>
            <div className="gb-brand-sub">Loading your saved workspace…</div>
          </div>
        </header>
        <div
          style={{
            position: "relative",
            zIndex: 1,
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
    <div className="app-shell" data-app-theme={appTheme}>
      <BackgroundPixelStars variant={appTheme} />
      <GlassFilter />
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
              <LiquidButton
                key={ch}
                size="sm"
                variant={chapter === ch ? "selected" : "default"}
                onClick={() => {
                  setConfirmReset(false);
                  updateProgress((prev) => ({ ...prev, activeChapter: ch }));
                }}
              >
                {ch} &nbsp;{CHAPTER_TITLES[ch]} &nbsp; {d}/{t}
              </LiquidButton>
            );
          })}
        </div>

        <div className="gb-header-actions">
          <LiquidButton
            size="sm"
            onClick={toggleAppTheme}
            aria-label={appTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={appTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {appTheme === "dark" ? <Sun size={14} strokeWidth={2.2} /> : <Moon size={14} strokeWidth={2.2} />}
            <span>{appTheme === "dark" ? "Light" : "Dark"}</span>
          </LiquidButton>

          <MetalButton variant={appTheme === "dark" ? "white" : "black"} onClick={handleSaveAnswers}>
            <Download size={14} strokeWidth={2.2} />
            <span>Save answers</span>
          </MetalButton>

          <LiquidButton size="sm" onClick={handleResetProgress}>
            {confirmReset ? "Sure? Click again" : "Reset progress"}
          </LiquidButton>

          <div className="gb-user-pill" title={`Logged in as ${user.email}`}>
            <span className={`gb-sync-dot ${syncStatus}`} />
            <span>{user.displayName}</span>
            <span className="gb-user-pill-status">
              {syncStatus === "saving" ? "Saving…" : syncStatus === "error" ? "Sync error" : "Saved"}
            </span>
          </div>

          {user.role === "admin" && (
            <LiquidButton
              size="sm"
              onClick={() => navigateTo("/admin")}
              title="Open admin analytics console"
            >
              <Shield size={14} strokeWidth={2.2} />
              <span>Admin</span>
            </LiquidButton>
          )}

          <LiquidButton size="sm" onClick={handleLogout}>
            Log out
          </LiquidButton>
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
          appTheme={appTheme}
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
