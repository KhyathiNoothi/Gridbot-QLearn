import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  FlaskConical,
  Moon,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  Target,
  Users,
  X,
  XCircle,
} from "lucide-react";
import type {
  ActivityBucket,
  AdminExperimentsResponse,
  AdminOverviewResponse,
  AdminSnapshotsResponse,
  AdminUserDetailResponse,
  AdminUserSummary,
  UserRole,
} from "../../shared/analytics.ts";
import { CHAPTER_TITLES, EXPERIMENTS, MISSIONS } from "../../shared/content.ts";
import { exportProgressMarkdown } from "../../shared/session.ts";
import { adminApi, type UserInfo } from "../api.ts";
import BackgroundPixelStars from "./BackgroundPixelStars.tsx";
import { GlassFilter, LiquidButton, MetalButton } from "./LiquidGlassButton.tsx";
import "./AdminPage.css";

type AdminTab = "overview" | "learners" | "experiments" | "cloud";

interface AdminPageProps {
  user: UserInfo;
  appTheme: "dark" | "light";
  onToggleTheme: () => void;
  onBackToApp: () => void;
  onLogout: () => void;
  onSay: (msg: string, secs?: number) => void;
}

const EXP_BY_ID = Object.fromEntries(EXPERIMENTS.map((e) => [e.id, e]));
const TOTAL_ITEMS = MISSIONS.length + EXPERIMENTS.length;
const CH1_COUNT = MISSIONS.filter((m) => m.chapter === 1).length;
const CH2_COUNT = MISSIONS.filter((m) => m.chapter === 2).length;

function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString();
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toLocaleString();
}

// ------------------------------------------------------------------ Mini SVG Activity Chart
const ActivityChart: React.FC<{ data: ActivityBucket[] }> = ({ data }) => {
  const width = 560;
  const height = 168;
  const padL = 28;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.activeUsers, d.signups))
  );
  const slotW = data.length > 0 ? innerW / data.length : innerW;
  const barW = Math.max(5, slotW * 0.34);

  return (
    <div className="adm-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", minWidth: 360, display: "block" }}
        role="img"
        aria-label="14-day learner activity and signup chart"
      >
        {[0, 0.5, 1].map((frac) => {
          const y = padT + innerH * (1 - frac);
          const label = Math.round(maxVal * frac);
          return (
            <g key={frac}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity={frac === 0 ? 0.25 : 0.1}
                strokeDasharray={frac === 0 ? undefined : "3 4"}
              />
              <text
                x={padL - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="currentColor"
                opacity={0.6}
              >
                {label}
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const cx = padL + i * slotW + slotW / 2;
          const activeH = (d.activeUsers / maxVal) * innerH;
          const signupH = (d.signups / maxVal) * innerH;
          const showLabel = i % 2 === 0 || i === data.length - 1;
          return (
            <g key={d.date}>
              <rect
                x={cx - barW - 1}
                y={padT + innerH - activeH}
                width={barW}
                height={Math.max(0, activeH)}
                rx={3}
                fill="#0e8f8a"
                opacity={0.92}
              >
                <title>{`${d.date}: ${d.activeUsers} active`}</title>
              </rect>
              <rect
                x={cx + 1}
                y={padT + innerH - signupH}
                width={barW}
                height={Math.max(0, signupH)}
                rx={3}
                fill="#ff6a3d"
                opacity={0.92}
              >
                <title>{`${d.date}: ${d.signups} signup${d.signups === 1 ? "" : "s"}`}</title>
              </rect>
              {showLabel && (
                <text
                  x={cx}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="currentColor"
                  opacity={0.6}
                >
                  {d.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

// ------------------------------------------------------------------ Inline SVG Learning Curve
const LearningCurveChart: React.FC<{
  returns: number[];
  pins?: { label: string; color: string; returns: number[] }[];
  height?: number;
}> = ({ returns, pins = [], height = 110 }) => {
  const width = 520;
  const padL = 36;
  const padR = 10;
  const padT = 10;
  const padB = 18;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const allSeries = [returns, ...pins.map((p) => p.returns)].filter((s) => s.length > 0);
  if (allSeries.length === 0) {
    return (
      <div style={{ fontSize: 12, color: "var(--muted)", padding: "8px 0" }}>
        No episode returns recorded yet.
      </div>
    );
  }

  const maxLen = Math.max(2, ...allSeries.map((s) => s.length));
  const flat = allSeries.flat();
  const minY = Math.min(...flat, -10);
  const maxY = Math.max(...flat, 10);
  const spanY = Math.max(1, maxY - minY);

  const toPath = (series: number[]) =>
    series
      .map((v, i) => {
        const x = padL + (series.length <= 1 ? 0 : (i / (maxLen - 1)) * innerW);
        const y = padT + (1 - (v - minY) / spanY) * innerH;
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

  const zeroY = padT + (1 - (0 - minY) / spanY) * innerH;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: "100%", display: "block" }}
      role="img"
      aria-label="Episode return learning curve"
    >
      <text x={padL - 5} y={padT + 8} textAnchor="end" fontSize="9.5" fill="currentColor" opacity={0.55}>
        {Math.round(maxY)}
      </text>
      <text x={padL - 5} y={padT + innerH} textAnchor="end" fontSize="9.5" fill="currentColor" opacity={0.55}>
        {Math.round(minY)}
      </text>
      {minY < 0 && maxY > 0 && (
        <line
          x1={padL}
          x2={width - padR}
          y1={zeroY}
          y2={zeroY}
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeDasharray="3 4"
        />
      )}
      {pins.map((p, idx) => (
        <path
          key={idx}
          d={toPath(p.returns)}
          fill="none"
          stroke={p.color}
          strokeWidth={1.6}
          strokeOpacity={0.65}
        />
      ))}
      {returns.length > 0 && (
        <path
          d={toPath(returns)}
          fill="none"
          stroke="#0e8f8a"
          strokeWidth={2.2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
};

// ------------------------------------------------------------------ Main AdminPage
export const AdminPage: React.FC<AdminPageProps> = ({
  user,
  appTheme,
  onToggleTheme,
  onBackToApp,
  onLogout,
  onSay,
}) => {
  const [tab, setTab] = useState<AdminTab>("overview");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [experimentsData, setExperimentsData] = useState<AdminExperimentsResponse | null>(null);
  const [snapshotsData, setSnapshotsData] = useState<AdminSnapshotsResponse | null>(null);

  // Filters
  const [milestoneChapter, setMilestoneChapter] = useState<"all" | 1 | 2 | 3>("all");
  const [userSearch, setUserSearch] = useState("");
  const [userFilter, setUserFilter] = useState("all");
  const [userSort, setUserSort] = useState("lastActive");
  const [snapSearch, setSnapSearch] = useState("");
  const [snapExperiment, setSnapExperiment] = useState("");
  const [snapMap, setSnapMap] = useState("");

  // Selected learner drawer
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [roleUpdating, setRoleUpdating] = useState(false);

  const isAdmin = user.role === "admin";

  useEffect(() => {
    document.title = "Admin Analytics — Gridbot";
  }, []);

  const loadAll = useCallback(async (isRefresh = false) => {
    if (!isAdmin) return;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [ov, usr, exp, snap] = await Promise.all([
        adminApi.getOverview(),
        adminApi.getUsers({ sort: userSort, filter: userFilter, q: userSearch }),
        adminApi.getExperiments(),
        adminApi.getSnapshots({ q: snapSearch, experiment: snapExperiment, map: snapMap }),
      ]);
      setOverview(ov);
      setUsers(usr.users);
      setUsersTotal(usr.total);
      setExperimentsData(exp);
      setSnapshotsData(snap);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin analytics.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isAdmin, snapExperiment, snapMap, snapSearch, userFilter, userSearch, userSort]);

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    loadAll(false);
  }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-fetch users list when filters change
  useEffect(() => {
    if (!isAdmin || loading) return;
    const t = window.setTimeout(() => {
      adminApi
        .getUsers({ q: userSearch, filter: userFilter, sort: userSort })
        .then((res) => {
          setUsers(res.users);
          setUsersTotal(res.total);
        })
        .catch(() => {
          // keep existing list
        });
    }, 180);
    return () => window.clearTimeout(t);
  }, [isAdmin, loading, userSearch, userFilter, userSort]);

  // Re-fetch snapshots when filters change
  useEffect(() => {
    if (!isAdmin || loading) return;
    const t = window.setTimeout(() => {
      adminApi
        .getSnapshots({ q: snapSearch, experiment: snapExperiment, map: snapMap })
        .then((res) => setSnapshotsData(res))
        .catch(() => {
          // keep existing list
        });
    }, 180);
    return () => window.clearTimeout(t);
  }, [isAdmin, loading, snapSearch, snapExperiment, snapMap]);

  const openUserDetail = useCallback(
    async (userId: string) => {
      setSelectedUserId(userId);
      setDetailLoading(true);
      setDetail(null);
      try {
        const res = await adminApi.getUserDetail(userId);
        setDetail(res);
      } catch (err) {
        onSay(err instanceof Error ? err.message : "Failed to load learner details.");
        setSelectedUserId(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [onSay]
  );

  const handleToggleRole = async (target: AdminUserSummary) => {
    const nextRole: UserRole = target.role === "admin" ? "user" : "admin";
    setRoleUpdating(true);
    try {
      await adminApi.setUserRole(target.id, nextRole);
      onSay(`${target.displayName} is now ${nextRole}.`);
      await Promise.all([openUserDetail(target.id), loadAll(true)]);
    } catch (err) {
      onSay(err instanceof Error ? err.message : "Could not update role.");
    } finally {
      setRoleUpdating(false);
    }
  };

  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onSay(`Downloaded ${filename}.`, 4);
  };

  const filteredMilestones = useMemo(() => {
    if (!overview) return [];
    if (milestoneChapter === "all") return overview.milestones;
    return overview.milestones.filter((m) => m.chapter === milestoneChapter);
  }, [overview, milestoneChapter]);

  const uniqueSnapshotMaps = useMemo(() => {
    const set = new Set<string>();
    for (const s of snapshotsData?.snapshots ?? []) {
      set.add(s.mapName);
    }
    return Array.from(set).sort();
  }, [snapshotsData]);

  // ------------------------------------------------------------------ Non-admin gate
  if (!isAdmin) {
    return (
      <div className="app-shell" data-app-theme={appTheme}>
        <BackgroundPixelStars variant={appTheme} />
        <GlassFilter />
        <header className="gb-header">
          <div className="gb-brand">
            <div className="gb-brand-title">Gridbot Admin</div>
            <div className="gb-brand-sub">Restricted analytics workspace</div>
          </div>
          <div className="gb-header-actions">
            <LiquidButton size="sm" onClick={onToggleTheme}>
              {appTheme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
              <span>{appTheme === "dark" ? "Light" : "Dark"}</span>
            </LiquidButton>
            <LiquidButton size="sm" onClick={onBackToApp}>
              <ArrowLeft size={14} />
              <span>Back to Gridbot</span>
            </LiquidButton>
            <LiquidButton size="sm" onClick={onLogout}>
              Log out
            </LiquidButton>
          </div>
        </header>
        <div className="adm-gate">
          <div className="adm-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <ShieldAlert size={24} color="var(--lid)" />
              <h1 className="adm-card-title" style={{ fontSize: 20 }}>
                Admin access required
              </h1>
            </div>
            <p className="adm-card-sub" style={{ fontSize: 13.5, lineHeight: 1.55 }}>
              You are currently signed in as <strong>{user.email}</strong> (role:{" "}
              <strong>{user.role}</strong>). Only admin accounts can view cohort progress, lab
              experiments, snapshots, and cloud storage analytics.
            </p>
            <div className="adm-code-block">{`# Option 1: promote this account directly\nnpm run admin:grant -- ${user.email}\n\n# Option 2: add to your server .env\nADMIN_EMAILS=${user.email}`}</div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 4 }}>
              <MetalButton variant={appTheme === "dark" ? "white" : "black"} onClick={onBackToApp}>
                <ArrowLeft size={14} />
                <span>Return to learner app</span>
              </MetalButton>
              <LiquidButton size="sm" onClick={() => window.location.reload()}>
                <RefreshCw size={14} />
                <span>Recheck access</span>
              </LiquidButton>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ Admin Console
  const storage = overview?.storage;
  const kpis = overview?.kpis;

  return (
    <div className="app-shell" data-app-theme={appTheme}>
      <BackgroundPixelStars variant={appTheme} />
      <GlassFilter />

      <header className="gb-header">
        <div className="gb-brand">
          <div className="gb-brand-title" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span>Gridbot Admin</span>
            <span className="adm-badge accent">
              <Shield size={12} strokeWidth={2.4} />
              Analytics
            </span>
          </div>
          <div className="gb-brand-sub">
            Learner progress, RL lab insights &amp; cloud storage readiness
          </div>
        </div>

        <div className="gb-header-actions">
          {storage && (
            <span
              className={`adm-badge ${storage.mode === "cloud-postgres" ? "good" : "warn"}`}
              title="Current active database backing this analytics console"
            >
              <Database size={12} />
              {storage.mode === "cloud-postgres" ? "Cloud PostgreSQL" : "Local SQLite · Cloud-ready"}
            </span>
          )}
          {storage?.adminAllowlistStrict && (
            <span
              className="adm-badge accent"
              title="Strict admin allowlist active via ADMIN_EMAILS"
            >
              <Shield size={12} />
              {storage.adminAllowlistCount} admin email{storage.adminAllowlistCount === 1 ? "" : "s"}
            </span>
          )}

          <LiquidButton size="sm" onClick={() => loadAll(true)} disabled={refreshing}>
            <RefreshCw size={14} className={refreshing ? "adm-spin" : undefined} />
            <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
          </LiquidButton>

          <LiquidButton size="sm" onClick={onToggleTheme}>
            {appTheme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            <span>{appTheme === "dark" ? "Light" : "Dark"}</span>
          </LiquidButton>

          <MetalButton variant={appTheme === "dark" ? "white" : "black"} onClick={onBackToApp}>
            <ArrowLeft size={14} />
            <span>Learner view</span>
          </MetalButton>

          <LiquidButton size="sm" onClick={onLogout}>
            Log out
          </LiquidButton>
        </div>
      </header>

      <main className="adm-main">
        {/* Navigation Tabs */}
        <div className="adm-topbar">
          <div className="adm-tabs" role="tablist" aria-label="Admin sections">
            {(
              [
                ["overview", "Overview", Activity],
                ["learners", `Learners (${usersTotal})`, Users],
                ["experiments", "Experiments & Predictions", FlaskConical],
                ["cloud", "Snapshots & Cloud", Cloud],
              ] as const
            ).map(([id, label, Icon]) => (
              <LiquidButton
                key={id}
                size="sm"
                variant={tab === id ? "selected" : "default"}
                onClick={() => setTab(id)}
              >
                <Icon size={14} strokeWidth={2.2} />
                <span>{label}</span>
              </LiquidButton>
            ))}
          </div>

          {overview && (
            <div className="adm-status-strip">
              <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>
                Updated {formatRelative(overview.generatedAt)}
              </span>
              {storage?.lastSyncAt && (
                <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>
                  · Latest data {formatRelative(storage.lastSyncAt)}
                </span>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="adm-error-box" role="alert">
            <span>{error}</span>
            <LiquidButton size="sm" onClick={() => loadAll(true)}>
              Retry
            </LiquidButton>
          </div>
        )}

        {loading ? (
          <div className="adm-card adm-empty">Loading cohort analytics…</div>
        ) : (
          <>
            {/* ============================================================ OVERVIEW */}
            {tab === "overview" && overview && kpis && (
              <>
                <section className="adm-kpi-grid" aria-label="Key learner metrics">
                  <div className="adm-kpi">
                    <div className="adm-kpi-label">
                      <Users size={13} /> Total learners
                    </div>
                    <div className="adm-kpi-value">{formatNumber(kpis.totalUsers)}</div>
                    <div className="adm-kpi-note">
                      {kpis.activeLast7d} active last 7 days
                    </div>
                  </div>
                  <div className="adm-kpi">
                    <div className="adm-kpi-label">
                      <Target size={13} /> Avg progress
                    </div>
                    <div className="adm-kpi-value">{kpis.avgProgressPct}%</div>
                    <div className="adm-kpi-note">
                      {kpis.avgProgressDone} of {kpis.totalMilestones} milestones
                    </div>
                  </div>
                  <div className="adm-kpi">
                    <div className="adm-kpi-label">
                      <CheckCircle2 size={13} /> Completed all
                    </div>
                    <div className="adm-kpi-value">{formatNumber(kpis.completedAllCount)}</div>
                    <div className="adm-kpi-note">{kpis.completedAllPct}% finished all {kpis.totalMilestones}</div>
                  </div>
                  <div className="adm-kpi">
                    <div className="adm-kpi-label">
                      <FlaskConical size={13} /> Lab episodes
                    </div>
                    <div className="adm-kpi-value">{formatNumber(kpis.totalLabEpisodes)}</div>
                    <div className="adm-kpi-note">{kpis.totalLabStates} saved lab states</div>
                  </div>
                  <div className="adm-kpi">
                    <div className="adm-kpi-label">
                      <Sparkles size={13} /> Prediction accuracy
                    </div>
                    <div className="adm-kpi-value">
                      {kpis.predictionAccuracyPct === null ? "—" : `${kpis.predictionAccuracyPct}%`}
                    </div>
                    <div className="adm-kpi-note">
                      {kpis.predictionAttempts} Ch3 prediction
                      {kpis.predictionAttempts === 1 ? "" : "s"}
                    </div>
                  </div>
                  <div className="adm-kpi">
                    <div className="adm-kpi-label">
                      <Camera size={13} /> Saved snapshots
                    </div>
                    <div className="adm-kpi-value">{formatNumber(kpis.totalSnapshots)}</div>
                    <div className="adm-kpi-note">Exportable to cloud / CSV</div>
                  </div>
                </section>

                <section className="adm-grid-2">
                  <div className="adm-card">
                    <div className="adm-card-head">
                      <div>
                        <h2 className="adm-card-title">14-day learner activity</h2>
                        <p className="adm-card-sub">
                          Daily active learners (latest progress/session) vs new signups
                        </p>
                      </div>
                      <div className="adm-chart-legend">
                        <span>
                          <span className="adm-legend-dot" style={{ background: "#0e8f8a" }} />
                          Active
                        </span>
                        <span>
                          <span className="adm-legend-dot" style={{ background: "#ff6a3d" }} />
                          Signups
                        </span>
                      </div>
                    </div>
                    <ActivityChart data={overview.activity} />
                  </div>

                  <div className="adm-card">
                    <div className="adm-card-head">
                      <div>
                        <h2 className="adm-card-title">Chapter progress funnel</h2>
                        <p className="adm-card-sub">Average completion across the 3 stages</p>
                      </div>
                    </div>
                    <div className="adm-funnel-list">
                      {overview.chapterFunnel.map((c) => (
                        <div className="adm-funnel-row" key={c.chapter}>
                          <div className="adm-funnel-meta">
                            <span className="adm-funnel-name">
                              Ch {c.chapter}: {c.title}
                            </span>
                            <span className="adm-funnel-stats">
                              {c.avgCompletionPct}% avg · {c.startedCount} started · {c.completedCount} done
                            </span>
                          </div>
                          <div className="adm-bar-track">
                            <div
                              className={`adm-bar-fill ch${c.chapter}`}
                              style={{ width: `${c.avgCompletionPct}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                    {overview.mapUsage.length > 0 && (
                      <div style={{ marginTop: 26 }}>
                        <div className="adm-kpi-label" style={{ marginBottom: 12 }}>
                          Top Lab Maps Explored
                        </div>
                        <div className="adm-hp-row">
                          {overview.mapUsage.slice(0, 6).map((m) => (
                            <span className="adm-hp-chip" key={m.mapName}>
                              {m.mapName}: {m.totalEpisodes} ep · {m.labStates} lab
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                <section className="adm-card">
                  <div className="adm-card-head">
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <h2 className="adm-card-title">Milestone completion &amp; misconception matrix</h2>
                        <span className="adm-badge accent">
                          <Users size={11} />
                          All {kpis.totalUsers} learner{kpis.totalUsers === 1 ? "" : "s"}
                        </span>
                      </div>
                      <p className="adm-card-sub">
                        Combined across all {kpis.totalUsers} learner{kpis.totalUsers === 1 ? "" : "s"} — spot where the group stalls or predicts wrong. Open the Learners tab to inspect one person.
                      </p>
                    </div>
                    <div className="adm-chapter-pills">
                      {(
                        [
                          ["all", `All ${TOTAL_ITEMS}`],
                          [1, `Ch 1 (${CH1_COUNT})`],
                          [2, `Ch 2 (${CH2_COUNT})`],
                          [3, `Ch 3 Studio (${EXPERIMENTS.length})`],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={String(val)}
                          type="button"
                          className={`adm-filter-pill ${milestoneChapter === val ? "active" : ""}`}
                          onClick={() => setMilestoneChapter(val)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Ch</th>
                          <th>Milestone</th>
                          <th>Task done (users)</th>
                          <th>Completed (users)</th>
                          <th style={{ minWidth: 140 }}>Completion rate</th>
                          <th>Ch3 Prediction</th>
                          <th>Top misconception</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMilestones.map((m) => {
                          const taskPct =
                            kpis.totalUsers > 0
                              ? Math.round((m.taskDoneCount / kpis.totalUsers) * 1000) / 10
                              : 0;
                          return (
                            <tr key={m.id}>
                              <td>
                                <span className="adm-badge">Ch {m.chapter}</span>
                              </td>
                              <td>
                                <div style={{ fontWeight: 700 }}>{m.short}</div>
                                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>{m.question}</div>
                              </td>
                              <td className="adm-num">
                                <div>
                                  {m.taskDoneCount} / {kpis.totalUsers}
                                </div>
                                <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>
                                  {taskPct}%
                                </div>
                              </td>
                              <td className="adm-num">
                                <div>
                                  {m.completedCount} / {kpis.totalUsers}
                                </div>
                                <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>
                                  {m.completionPct}%
                                </div>
                              </td>
                              <td>
                                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                  <div className="adm-bar-track" style={{ flex: 1 }}>
                                    <div
                                      className={`adm-bar-fill ch${m.chapter}`}
                                      style={{ width: `${m.completionPct}%` }}
                                    />
                                  </div>
                                  <span className="adm-num" style={{ fontSize: 12.5, width: 46 }}>
                                    {m.completionPct}%
                                  </span>
                                </div>
                              </td>
                              <td>
                                {m.kind === "experiment" ? (
                                  m.predictionAttempts > 0 ? (
                                    <span
                                      className={`adm-badge ${
                                        (m.predictionAccuracyPct ?? 0) >= 65 ? "good" : "warn"
                                      }`}
                                    >
                                      {m.predictionAccuracyPct}% right ({m.predictionCorrect}/
                                      {m.predictionAttempts})
                                    </span>
                                  ) : (
                                    <span style={{ color: "var(--muted)", fontSize: 12 }}>No data</span>
                                  )
                                ) : (
                                  <span style={{ color: "var(--muted)", fontSize: 12 }}>—</span>
                                )}
                              </td>
                              <td style={{ fontSize: 12, color: "var(--muted)", maxWidth: 260 }}>
                                {m.topWrongAnswer ?? "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}

            {/* ============================================================ LEARNERS */}
            {tab === "learners" && (
              <section className="adm-card">
                <div className="adm-card-head">
                    <div>
                      <h2 className="adm-card-title">Learner roster</h2>
                      <p className="adm-card-sub">
                        Click any row to inspect answers, predictions, lab curves &amp; snapshots (admins excluded)
                      </p>
                    </div>
                  <div className="adm-toolbar">
                    <div className="adm-search-wrap">
                      <Search size={14} className="adm-search-icon" />
                      <input
                        className="adm-input"
                        type="search"
                        placeholder="Search name, username, or email…"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                      />
                    </div>
                    <select
                      className="adm-select"
                      aria-label="Filter learners"
                      value={userFilter}
                      onChange={(e) => setUserFilter(e.target.value)}
                    >
                      <option value="all">All learners</option>
                      <option value="active7d">Active last 7 days</option>
                      <option value="inProgress">In progress</option>
                      <option value="completed">Completed all {TOTAL_ITEMS}</option>
                      <option value="notStarted">Not started</option>
                    </select>
                    <select
                      className="adm-select"
                      aria-label="Sort learners"
                      value={userSort}
                      onChange={(e) => setUserSort(e.target.value)}
                    >
                      <option value="lastActive">Sort: Last active</option>
                      <option value="progress">Sort: Progress</option>
                      <option value="accuracy">Sort: Prediction accuracy</option>
                      <option value="episodes">Sort: Lab episodes</option>
                      <option value="joined">Sort: Joined date</option>
                    </select>
                  </div>
                </div>

                {users.length === 0 ? (
                  <div className="adm-empty">No learners match your current filter.</div>
                ) : (
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Learner</th>
                          <th>Progress</th>
                          <th>Ch 1 / 2 / 3</th>
                          <th>Pred. accuracy</th>
                          <th>Lab episodes</th>
                          <th>Snapshots</th>
                          <th>Last active</th>
                        </tr>
                      </thead>
                      <tbody>
                        {users.map((u) => (
                          <tr
                            key={u.id}
                            className="clickable"
                            onClick={() => openUserDetail(u.id)}
                          >
                            <td>
                              <div className="adm-user-cell">
                                <span className="adm-user-name">
                                  {u.displayName}
                                  {u.role === "admin" && <span className="adm-role-chip">admin</span>}
                                </span>
                                <span className="adm-user-email">
                                  {u.email} · @{u.username}
                                </span>
                              </div>
                            </td>
                            <td>
                              <div className="adm-progress-mini">
                                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                                  <span className="adm-num">
                                    {u.doneTotal}/{u.countTotal}
                                  </span>
                                  <span style={{ color: "var(--muted)", fontWeight: 600 }}>
                                    {u.progressPct}%
                                  </span>
                                </div>
                                <div className="adm-progress-segments">
                                  <div className="adm-seg">
                                    <div
                                      style={{
                                        width: `${(u.ch1Done / u.ch1Total) * 100}%`,
                                        background: "#ff6a3d",
                                      }}
                                    />
                                  </div>
                                  <div className="adm-seg">
                                    <div
                                      style={{
                                        width: `${(u.ch2Done / u.ch2Total) * 100}%`,
                                        background: "#ffc62b",
                                      }}
                                    />
                                  </div>
                                  <div className="adm-seg">
                                    <div
                                      style={{
                                        width: `${(u.ch3Done / u.ch3Total) * 100}%`,
                                        background: "#0e8f8a",
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="adm-num" style={{ fontSize: 12.5 }}>
                              {u.ch1Done}/{u.ch1Total} · {u.ch2Done}/{u.ch2Total} · {u.ch3Done}/{u.ch3Total}
                            </td>
                            <td>
                              {u.predictionAccuracyPct !== null ? (
                                <span
                                  className={`adm-badge ${
                                    u.predictionAccuracyPct >= 65 ? "good" : "warn"
                                  }`}
                                >
                                  {u.predictionAccuracyPct}% ({u.predictionCorrect}/{u.predictionAttempts})
                                </span>
                              ) : (
                                <span style={{ color: "var(--muted)", fontSize: 12 }}>—</span>
                              )}
                            </td>
                            <td className="adm-num">{formatNumber(u.totalEpisodes)}</td>
                            <td className="adm-num">{u.snapshotsCount}</td>
                            <td style={{ fontSize: 12.5, color: "var(--muted)" }}>
                              <div>{formatRelative(u.lastActiveAt)}</div>
                              <div style={{ fontSize: 11 }}>Joined {formatDate(u.createdAt)}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* ============================================================ EXPERIMENTS */}
            {tab === "experiments" && experimentsData && (
              <section className="adm-exp-grid">
                {experimentsData.experiments.map((exp) => (
                  <div className="adm-card adm-exp-card" key={exp.id}>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <h3 className="adm-card-title">{exp.short}</h3>
                        <span className="adm-badge">map: {exp.map}</span>
                      </div>
                      <p className="adm-card-sub">{exp.question}</p>
                    </div>

                    <div className="adm-exp-metrics">
                      <div className="adm-mini-stat">
                        <div className="adm-mini-stat-label">Completed</div>
                        <div className="adm-mini-stat-val">
                          {exp.completedCount}/{experimentsData.totalUsers}
                        </div>
                      </div>
                      <div className="adm-mini-stat">
                        <div className="adm-mini-stat-label">Episodes</div>
                        <div className="adm-mini-stat-val">{formatNumber(exp.totalEpisodes)}</div>
                      </div>
                      <div className="adm-mini-stat">
                        <div className="adm-mini-stat-label">Avg solved</div>
                        <div className="adm-mini-stat-val">
                          {exp.avgSolvedAt === null ? "—" : `ep ${exp.avgSolvedAt}`}
                        </div>
                      </div>
                      <div className="adm-mini-stat">
                        <div className="adm-mini-stat-label">Pred. acc.</div>
                        <div className="adm-mini-stat-val">
                          {exp.predictionAccuracyPct === null ? "—" : `${exp.predictionAccuracyPct}%`}
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="adm-kpi-label" style={{ marginBottom: 6 }}>
                        Prediction: {exp.predictionPrompt}
                      </div>
                      <div className="adm-pred-list">
                        {exp.predictionOptions.map((opt) => (
                          <div className="adm-pred-row" key={opt.text}>
                            <div className="adm-pred-top">
                              <span className="adm-pred-text">
                                {opt.isCorrect ? "✓ " : ""}
                                {opt.text}
                              </span>
                              <span className="adm-pred-count">
                                {opt.count} ({opt.pct}%)
                              </span>
                            </div>
                            <div className="adm-bar-track" style={{ height: 7 }}>
                              <div
                                className={`adm-bar-fill ${opt.isCorrect ? "good" : "bad"}`}
                                style={{ width: `${opt.pct}%`, opacity: opt.count > 0 ? 1 : 0.25 }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {exp.avgHyperparams && (
                      <div>
                        <div className="adm-kpi-label" style={{ marginBottom: 6 }}>
                          Avg learner hyperparameters ({exp.activeLabStates} saved)
                        </div>
                        <div className="adm-hp-row">
                          <span className="adm-hp-chip">α {exp.avgHyperparams.alpha}</span>
                          <span className="adm-hp-chip">γ {exp.avgHyperparams.gamma}</span>
                          <span className="adm-hp-chip">ε {exp.avgHyperparams.epsilon}</span>
                          <span className="adm-hp-chip">slip {exp.avgHyperparams.slip}</span>
                          <span className="adm-hp-chip">replay {exp.avgHyperparams.replay}</span>
                          <span className="adm-hp-chip">
                            backwards {exp.avgHyperparams.reversePct}%
                          </span>
                          <span className="adm-hp-chip">
                            α=1/N {exp.avgHyperparams.decayAlphaPct}%
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}

            {/* ============================================================ SNAPSHOTS & CLOUD */}
            {tab === "cloud" && overview && storage && (
              <>
                <section className="adm-grid-equal">
                  <div className="adm-card">
                    <div className="adm-card-head">
                      <div>
                        <h2 className="adm-card-title">Cloud storage readiness</h2>
                        <p className="adm-card-sub">
                          Active backend and environment configuration for external cloud analytics
                        </p>
                      </div>
                      <span
                        className={`adm-badge ${
                          storage.mode === "cloud-postgres" ? "good" : "warn"
                        }`}
                      >
                        <Database size={12} />
                        {storage.dialect.toUpperCase()}
                      </span>
                    </div>

                    <div className="adm-checklist">
                      {storage.envChecklist.map((item) => (
                        <div className="adm-check-item" key={item.key}>
                          <div>
                            <div className="adm-check-key">{item.key}</div>
                            <div className="adm-check-desc">{item.purpose}</div>
                          </div>
                          <span className={`adm-badge ${item.configured ? "good" : "warn"}`}>
                            {item.configured ? "Configured" : "Not set"}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div style={{ marginTop: 24 }}>
                      <div className="adm-kpi-label" style={{ marginBottom: 12 }}>
                        Live Database Row Counts
                      </div>
                      <div className="adm-hp-row">
                        <span className="adm-hp-chip">users: {storage.tableCounts.users}</span>
                        <span className="adm-hp-chip">sessions: {storage.tableCounts.sessions}</span>
                        <span className="adm-hp-chip">
                          user_progress: {storage.tableCounts.userProgress}
                        </span>
                        <span className="adm-hp-chip">
                          user_lab_states: {storage.tableCounts.userLabStates}
                        </span>
                        <span className="adm-hp-chip">
                          saved_snapshots: {storage.tableCounts.savedSnapshots}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="adm-card">
                    <div className="adm-card-head">
                      <div>
                        <h2 className="adm-card-title">Cohort data exports</h2>
                        <p className="adm-card-sub">
                          Download structured snapshots for notebooks, spreadsheets, or cloud upload
                        </p>
                      </div>
                    </div>

                    <div className="adm-export-grid">
                      <a
                        className="adm-export-btn"
                        href={adminApi.exportUrl("users.csv")}
                        download
                      >
                        <span className="adm-export-btn-title">
                          <FileSpreadsheet size={15} color="#0e8f8a" />
                          Users summary CSV
                        </span>
                        <span className="adm-export-btn-sub">
                          One row per learner with chapter totals, accuracy, episodes &amp; activity
                        </span>
                      </a>

                      <a
                        className="adm-export-btn"
                        href={adminApi.exportUrl("milestones.csv")}
                        download
                      >
                        <span className="adm-export-btn-title">
                          <FileSpreadsheet size={15} color="#ff6a3d" />
                          Milestones CSV
                        </span>
                        <span className="adm-export-btn-sub">
                          Long-format learner × all {TOTAL_ITEMS} missions &amp; experiments with answers
                        </span>
                      </a>

                      <a
                        className="adm-export-btn"
                        href={adminApi.exportUrl("predictions.csv")}
                        download
                      >
                        <span className="adm-export-btn-title">
                          <FileSpreadsheet size={15} color="#ffc62b" />
                          Predictions CSV
                        </span>
                        <span className="adm-export-btn-sub">
                          Every Chapter 3 prediction attempt with right/wrong label for research
                        </span>
                      </a>

                      <a
                        className="adm-export-btn"
                        href={adminApi.exportUrl("cohort.json")}
                        download
                      >
                        <span className="adm-export-btn-title">
                          <FileJson size={15} color="#7b61ff" />
                          Full cohort JSON
                        </span>
                        <span className="adm-export-btn-sub">
                          Complete structured dump ready for S3 / GCS / Supabase / Python analysis
                        </span>
                      </a>
                    </div>

                    <p className="adm-card-sub" style={{ marginTop: 14, lineHeight: 1.5 }}>
                      Once <code>DATABASE_URL</code> points to your external PostgreSQL instance
                      (Supabase, Neon, Render Postgres, RDS), this entire admin console reads live
                      cloud data automatically with no code changes.
                    </p>
                  </div>
                </section>

                <section className="adm-card">
                  <div className="adm-card-head">
                    <div>
                      <h2 className="adm-card-title">
                        Saved experiment snapshots ({snapshotsData?.snapshots.length ?? 0})
                      </h2>
                      <p className="adm-card-sub">
                        Named Q-learning runs saved by learners across the Research Lab
                      </p>
                    </div>
                    <div className="adm-toolbar">
                      <div className="adm-search-wrap">
                        <Search size={14} className="adm-search-icon" />
                        <input
                          className="adm-input"
                          type="search"
                          placeholder="Search snapshot or learner…"
                          value={snapSearch}
                          onChange={(e) => setSnapSearch(e.target.value)}
                        />
                      </div>
                      <select
                        className="adm-select"
                        aria-label="Filter snapshots by experiment"
                        value={snapExperiment}
                        onChange={(e) => setSnapExperiment(e.target.value)}
                      >
                        <option value="">All experiments</option>
                        {EXPERIMENTS.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.short}
                          </option>
                        ))}
                        <option value="custom">Custom / build</option>
                      </select>
                      <select
                        className="adm-select"
                        aria-label="Filter snapshots by map"
                        value={snapMap}
                        onChange={(e) => setSnapMap(e.target.value)}
                      >
                        <option value="">All maps</option>
                        {uniqueSnapshotMaps.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {!snapshotsData || snapshotsData.snapshots.length === 0 ? (
                    <div className="adm-empty">
                      No saved snapshots yet. Snapshots appear here when learners save runs in
                      Chapter 3.
                    </div>
                  ) : (
                    <div className="adm-table-wrap">
                      <table className="adm-table">
                        <thead>
                          <tr>
                            <th>Snapshot</th>
                            <th>Learner</th>
                            <th>Experiment</th>
                            <th>Map</th>
                            <th>Episodes</th>
                            <th>Solved</th>
                            <th>Created</th>
                          </tr>
                        </thead>
                        <tbody>
                          {snapshotsData.snapshots.map((s) => (
                            <tr
                              key={s.id}
                              className="clickable"
                              onClick={() => openUserDetail(s.userId)}
                            >
                              <td style={{ fontWeight: 700 }}>{s.name}</td>
                              <td>
                                <div className="adm-user-cell">
                                  <span style={{ fontWeight: 600 }}>{s.displayName}</span>
                                  <span className="adm-user-email">@{s.username}</span>
                                </div>
                              </td>
                              <td>
                                <span className="adm-badge">
                                  {EXP_BY_ID[s.experimentKey]?.short ?? s.experimentKey}
                                </span>
                              </td>
                              <td className="adm-num">{s.mapName}</td>
                              <td className="adm-num">{s.episodes}</td>
                              <td className="adm-num">
                                {s.solvedAt === null ? "—" : `ep ${s.solvedAt}`}
                              </td>
                              <td style={{ fontSize: 12, color: "var(--muted)" }}>
                                {formatRelative(s.createdAt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </main>

      {/* ============================================================ LEARNER DETAIL DRAWER */}
      {selectedUserId && (
        <div
          className="adm-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Learner progress detail"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedUserId(null);
          }}
        >
          <div className="adm-drawer">
            <div className="adm-drawer-head">
              <div>
                <h2 className="adm-drawer-title">
                  {detail?.user.displayName ?? "Loading learner…"}
                </h2>
                {detail && (
                  <p className="adm-card-sub">
                    {detail.user.email} · @{detail.user.username} · Joined{" "}
                    {formatDate(detail.user.createdAt)} · Active{" "}
                    {formatRelative(detail.user.lastActiveAt)}
                  </p>
                )}
              </div>
              <button
                type="button"
                className="adm-icon-btn"
                aria-label="Close detail drawer"
                onClick={() => setSelectedUserId(null)}
              >
                <X size={16} />
              </button>
            </div>

            {detailLoading || !detail ? (
              <div className="adm-empty">Loading learner details…</div>
            ) : (
              <>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span className="adm-badge accent">Role: {detail.user.role}</span>
                  <span className="adm-badge">
                    Stage: Ch {detail.user.activeChapter} ({CHAPTER_TITLES[detail.user.activeChapter]})
                  </span>
                  <span className="adm-badge">
                    {detail.activeSessions} active session{detail.activeSessions === 1 ? "" : "s"}
                  </span>
                  <div style={{ flex: 1 }} />
                  <LiquidButton
                    size="sm"
                    onClick={() =>
                      downloadBlob(
                        exportProgressMarkdown(detail.progress),
                        `${detail.user.username}_answers.md`,
                        "text/markdown;charset=utf-8"
                      )
                    }
                  >
                    <Download size={13} />
                    <span>Answers .md</span>
                  </LiquidButton>
                  <LiquidButton
                    size="sm"
                    onClick={() =>
                      downloadBlob(
                        JSON.stringify(detail, null, 2),
                        `${detail.user.username}_gridbot.json`,
                        "application/json;charset=utf-8"
                      )
                    }
                  >
                    <FileJson size={13} />
                    <span>JSON</span>
                  </LiquidButton>
                  <LiquidButton
                    size="sm"
                    disabled={
                      roleUpdating ||
                      detail.user.id === user.id ||
                      Boolean(storage?.adminAllowlistStrict)
                    }
                    title={
                      storage?.adminAllowlistStrict
                        ? `Locked to the ${storage.adminAllowlistCount} allowlisted team emails in ADMIN_EMAILS`
                        : detail.user.id === user.id
                          ? "You cannot demote yourself"
                          : "Toggle admin permissions"
                    }
                    onClick={() => handleToggleRole(detail.user)}
                  >
                    <Shield size={13} />
                    <span>
                      {storage?.adminAllowlistStrict
                        ? "Managed by allowlist"
                        : detail.user.role === "admin"
                          ? "Demote to user"
                          : "Make admin"}
                    </span>
                  </LiquidButton>
                </div>

                <div className="adm-exp-metrics">
                  <div className="adm-mini-stat">
                    <div className="adm-mini-stat-label">Completed</div>
                    <div className="adm-mini-stat-val">
                      {detail.user.doneTotal}/{detail.user.countTotal}
                    </div>
                  </div>
                  <div className="adm-mini-stat">
                    <div className="adm-mini-stat-label">Tasks done</div>
                    <div className="adm-mini-stat-val">{detail.user.tasksDone}</div>
                  </div>
                  <div className="adm-mini-stat">
                    <div className="adm-mini-stat-label">Pred. accuracy</div>
                    <div className="adm-mini-stat-val">
                      {detail.user.predictionAccuracyPct === null
                        ? "—"
                        : `${detail.user.predictionAccuracyPct}%`}
                    </div>
                  </div>
                  <div className="adm-mini-stat">
                    <div className="adm-mini-stat-label">Episodes</div>
                    <div className="adm-mini-stat-val">{formatNumber(detail.user.totalEpisodes)}</div>
                  </div>
                </div>

                {/* Lab States & Learning Curves */}
                <div className="adm-card">
                    <h3 className="adm-card-title" style={{ marginBottom: 14 }}>
                      RL Lab States &amp; Learning Curves ({detail.labStates.length})
                    </h3>
                  {detail.labStates.length === 0 ? (
                    <div className="adm-card-sub">No Chapter 3 training states saved yet.</div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                      {detail.labStates.map((ls) => (
                        <div className="adm-curve-card" key={ls.experimentKey}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <strong>
                              {EXP_BY_ID[ls.experimentKey]?.short ?? ls.experimentKey}{" "}
                              <span style={{ color: "var(--muted)", fontWeight: 500 }}>
                                ({ls.mapName})
                              </span>
                            </strong>
                            <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>
                              {ls.episodes} eps ·{" "}
                              {ls.solvedAt === null ? "unsolved" : `solved ep ${ls.solvedAt}`} ·{" "}
                              {formatRelative(ls.updatedAt)}
                            </span>
                          </div>
                          <div className="adm-hp-row">
                            <span className="adm-hp-chip">α {ls.cfg.alpha}</span>
                            <span className="adm-hp-chip">γ {ls.cfg.gamma}</span>
                            <span className="adm-hp-chip">ε {ls.cfg.epsilon}</span>
                            <span className="adm-hp-chip">slip {ls.cfg.slip}</span>
                            {ls.cfg.replay > 0 && (
                              <span className="adm-hp-chip">replay {ls.cfg.replay}</span>
                            )}
                            {ls.cfg.reverse && <span className="adm-hp-chip">backwards</span>}
                            {ls.cfg.decay_alpha && <span className="adm-hp-chip">α=1/N</span>}
                            {ls.avgReturnLast10 !== null && (
                              <span className="adm-hp-chip">
                                avg last 10: {ls.avgReturnLast10}
                              </span>
                            )}
                          </div>
                          <LearningCurveChart returns={ls.returns} pins={ls.pins} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Chapter 1 & 2 Missions */}
                {([1, 2] as const).map((ch) => (
                  <div className="adm-card" key={ch}>
                    <h3 className="adm-card-title" style={{ marginBottom: 14 }}>
                      Chapter {ch}: {CHAPTER_TITLES[ch]}
                    </h3>
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      {MISSIONS.filter((m) => m.chapter === ch).map((m) => {
                        const isDone = Boolean(detail.progress.done[m.id]);
                        const taskDone = Boolean(detail.progress.task[m.id]);
                        const ans = detail.progress.answer[m.id];
                        return (
                          <div className="adm-detail-item" key={m.id}>
                            <div className="adm-detail-item-head">
                              <strong style={{ fontSize: 13 }}>{m.short}</strong>
                              <span
                                className={`adm-badge ${
                                  isDone ? "good" : taskDone ? "warn" : ""
                                }`}
                              >
                                {isDone ? "Completed" : taskDone ? "Task done" : "Pending"}
                              </span>
                            </div>
                            {ans && <div className="adm-detail-answer">Answer: {ans}</div>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Chapter 3 Experiments & Predictions */}
                <div className="adm-card">
                  <h3 className="adm-card-title" style={{ marginBottom: 14 }}>
                    Chapter 3: Predictions &amp; Completions
                  </h3>
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {EXPERIMENTS.map((exp) => {
                      const isDone = Boolean(detail.progress.done[exp.id]);
                      const pred = detail.progress.predict[exp.id];
                      return (
                        <div className="adm-detail-item" key={exp.id}>
                          <div className="adm-detail-item-head">
                            <strong style={{ fontSize: 13 }}>{exp.short}</strong>
                            <div style={{ display: "flex", gap: 6 }}>
                              {pred && (
                                <span className={`adm-badge ${pred[1] ? "good" : "bad"}`}>
                                  {pred[1] ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                                  {pred[1] ? "Prediction right" : "Prediction wrong"}
                                </span>
                              )}
                              <span className={`adm-badge ${isDone ? "good" : ""}`}>
                                {isDone ? "Done" : "Pending"}
                              </span>
                            </div>
                          </div>
                          {pred && <div className="adm-detail-answer">Predicted: {pred[0]}</div>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminPage;
