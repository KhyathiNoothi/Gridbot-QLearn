import express, { type Response } from "express";
import {
  average,
  downsampleSeries,
  median,
  summarizeLabState,
  toCsv,
  type ActivityBucket,
  type AdminExperimentStat,
  type AdminExperimentsResponse,
  type AdminLabStateDetail,
  type AdminOverviewResponse,
  type AdminSnapshotItem,
  type AdminSnapshotsResponse,
  type AdminUserDetailResponse,
  type AdminUserSummary,
  type AdminUsersResponse,
  type ChapterFunnelItem,
  type MapUsageStat,
  type MilestoneStat,
  type StorageStatus,
} from "../shared/analytics.ts";
import { CHAPTER_TITLES, DEFAULT_CFG, EXPERIMENTS, MISSIONS } from "../shared/content.ts";
import {
  countProgress,
  createEmptyProgress,
  type ProgressData,
  type SerializedLabState,
} from "../shared/session.ts";
import {
  getAdminEmailSet,
  isAdminAllowlistActive,
  isAllowlistedAdminEmail,
  requireAdmin,
  resolveUserRole,
  type AuthedRequest,
} from "./auth.ts";
import type { DbAdapter } from "./db.ts";

interface DbUserRow {
  id: string;
  username: string;
  email: string;
  display_name: string;
  role: string;
  created_at: string;
  updated_at: string;
}

interface DbProgressRow {
  user_id: string;
  progress_json: string;
  updated_at: string;
}

interface DbLabRow {
  user_id: string;
  experiment_key: string;
  state_json: string;
  updated_at: string;
}

interface DbSnapshotRow {
  id: string;
  user_id: string;
  name: string;
  experiment_key: string;
  map_name: string;
  episodes: number;
  solved_at: number | null;
  state_json?: string;
  created_at: string;
}

interface DbSessionAggRow {
  user_id: string;
  session_count: number | string;
  last_session_at: string | null;
}

const CH1_MISSIONS = MISSIONS.filter((m) => m.chapter === 1);
const CH2_MISSIONS = MISSIONS.filter((m) => m.chapter === 2);
const TOTAL_MILESTONES = MISSIONS.length + EXPERIMENTS.length;

function safeParseJson<T>(raw: string | undefined | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function maxIsoDate(...dates: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const d of dates) {
    if (!d) continue;
    const ms = Date.parse(d);
    if (!Number.isNaN(ms) && ms > bestMs) {
      bestMs = ms;
      best = d;
    }
  }
  return best;
}

function roundPct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function buildStorageStatus(
  db: DbAdapter,
  counts: {
    users: number;
    sessions: number;
    userProgress: number;
    userLabStates: number;
    savedSnapshots: number;
  },
  lastSyncAt: string | null
): StorageStatus {
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());
  const hasS3 = Boolean(process.env.S3_BUCKET?.trim() || process.env.CLOUD_STORAGE_BUCKET?.trim());
  const hasSupabase = Boolean(process.env.SUPABASE_URL?.trim());
  const hasGcs = Boolean(process.env.GCS_BUCKET?.trim());
  const hasCloudUrl = Boolean(process.env.CLOUD_STORAGE_URL?.trim());

  let provider: string | null = null;
  if (hasS3) provider = "S3-compatible Object Storage";
  else if (hasSupabase) provider = "Supabase Storage";
  else if (hasGcs) provider = "Google Cloud Storage";
  else if (hasCloudUrl) provider = "External Cloud Storage URL";

  const adminEmailSet = getAdminEmailSet();
  const hasAdminEmails = adminEmailSet.size > 0;

  return {
    dialect: db.dialect,
    mode: db.dialect === "postgres" ? "cloud-postgres" : "local-sqlite",
    adminAllowlistStrict: hasAdminEmails,
    adminAllowlistCount: adminEmailSet.size,
    externalDatabaseConfigured: hasDatabaseUrl,
    externalObjectStorageConfigured: Boolean(provider),
    externalObjectStorageProvider: provider,
    tableCounts: counts,
    lastSyncAt,
    envChecklist: [
      {
        key: "DATABASE_URL",
        label: "Cloud PostgreSQL",
        configured: hasDatabaseUrl,
        purpose: "Switches persistence from local SQLite to external PostgreSQL (Neon, Supabase, Render, RDS).",
      },
      {
        key: "ADMIN_EMAILS",
        label: "Admin allowlist",
        configured: hasAdminEmails,
        purpose: hasAdminEmails
          ? `Strict allowlist active: ONLY the ${adminEmailSet.size} configured team email${adminEmailSet.size === 1 ? "" : "s"} can access /admin.`
          : "Comma-separated team emails allowed to access this admin console.",
      },
      {
        key: "S3_BUCKET / CLOUD_STORAGE_URL",
        label: "External object storage",
        configured: Boolean(provider),
        purpose: "Optional target for archival snapshots, CSV/JSON analytics dumps, and batch analysis pipelines.",
      },
    ],
  };
}

function hydrateProgress(raw: string | undefined): ProgressData {
  const empty = createEmptyProgress();
  const parsed = safeParseJson<Partial<ProgressData>>(raw);
  if (!parsed || typeof parsed !== "object") return empty;
  return {
    task: parsed.task && typeof parsed.task === "object" ? parsed.task : {},
    done: parsed.done && typeof parsed.done === "object" ? parsed.done : {},
    answer: parsed.answer && typeof parsed.answer === "object" ? parsed.answer : {},
    predict: parsed.predict && typeof parsed.predict === "object" ? parsed.predict : {},
    sortOk: parsed.sortOk && typeof parsed.sortOk === "object" ? parsed.sortOk : {},
    activeChapter:
      parsed.activeChapter === 1 || parsed.activeChapter === 2 || parsed.activeChapter === 3
        ? parsed.activeChapter
        : 1,
    activeMissionId:
      typeof parsed.activeMissionId === "string" ? parsed.activeMissionId : empty.activeMissionId,
    activeExperimentId:
      typeof parsed.activeExperimentId === "string"
        ? parsed.activeExperimentId
        : empty.activeExperimentId,
  };
}

async function loadCohortData(db: DbAdapter) {
  const [users, progressRows, labRows, snapshotRows, sessionAggRows] = await Promise.all([
    db.query<DbUserRow>(
      "SELECT id, username, email, display_name, role, created_at, updated_at FROM users ORDER BY created_at DESC"
    ),
    db.query<DbProgressRow>("SELECT user_id, progress_json, updated_at FROM user_progress"),
    db.query<DbLabRow>(
      "SELECT user_id, experiment_key, state_json, updated_at FROM user_lab_states"
    ),
    db.query<DbSnapshotRow>(
      "SELECT id, user_id, name, experiment_key, map_name, episodes, solved_at, created_at FROM saved_snapshots ORDER BY created_at DESC"
    ),
    db.query<DbSessionAggRow>(
      "SELECT user_id, COUNT(*) AS session_count, MAX(created_at) AS last_session_at FROM sessions GROUP BY user_id"
    ),
  ]);

  const adminCount = users.filter((u) => resolveUserRole(u.email, u.role) === "admin").length;
  const learnerUsers = users.filter((u) => resolveUserRole(u.email, u.role) !== "admin");
  const learnerIdSet = new Set(learnerUsers.map((u) => u.id));

  const learnerProgressRows = progressRows.filter((r) => learnerIdSet.has(r.user_id));
  const learnerLabRows = labRows.filter((r) => learnerIdSet.has(r.user_id));
  const learnerSnapshotRows = snapshotRows.filter((r) => learnerIdSet.has(r.user_id));
  const learnerSessionAggRows = sessionAggRows.filter((r) => learnerIdSet.has(r.user_id));

  const progressByUser = new Map<string, { data: ProgressData; updatedAt: string }>();
  for (const row of learnerProgressRows) {
    progressByUser.set(row.user_id, {
      data: hydrateProgress(row.progress_json),
      updatedAt: row.updated_at,
    });
  }

  const labsByUser = new Map<
    string,
    { key: string; state: SerializedLabState; updatedAt: string }[]
  >();
  for (const row of learnerLabRows) {
    const parsed = safeParseJson<SerializedLabState>(row.state_json);
    if (!parsed || typeof parsed !== "object") continue;
    const list = labsByUser.get(row.user_id) ?? [];
    list.push({ key: row.experiment_key, state: parsed, updatedAt: row.updated_at });
    labsByUser.set(row.user_id, list);
  }

  const snapshotsByUser = new Map<string, DbSnapshotRow[]>();
  for (const row of learnerSnapshotRows) {
    const list = snapshotsByUser.get(row.user_id) ?? [];
    list.push(row);
    snapshotsByUser.set(row.user_id, list);
  }

  const sessionByUser = new Map<string, { count: number; lastSessionAt: string | null }>();
  for (const row of learnerSessionAggRows) {
    sessionByUser.set(row.user_id, {
      count: Number(row.session_count) || 0,
      lastSessionAt: row.last_session_at,
    });
  }

  const totalSessions = sessionAggRows.reduce((acc, r) => acc + (Number(r.session_count) || 0), 0);

  const userSummaries: AdminUserSummary[] = learnerUsers.map((u) => {
    const progEntry = progressByUser.get(u.id);
    const prog = progEntry?.data ?? createEmptyProgress();
    const labs = labsByUser.get(u.id) ?? [];
    const snaps = snapshotsByUser.get(u.id) ?? [];
    const sess = sessionByUser.get(u.id);

    const [doneTotal, countTotal] = countProgress(prog);
    const [ch1Done, ch1Total] = countProgress(prog, 1);
    const [ch2Done, ch2Total] = countProgress(prog, 2);
    const [ch3Done, ch3Total] = countProgress(prog, 3);
    const tasksDone = Object.values(prog.task).filter(Boolean).length;

    let predictionAttempts = 0;
    let predictionCorrect = 0;
    for (const val of Object.values(prog.predict)) {
      if (Array.isArray(val) && typeof val[1] === "boolean") {
        predictionAttempts += 1;
        if (val[1]) predictionCorrect += 1;
      }
    }

    let totalEpisodes = 0;
    let solvedExperiments = 0;
    let latestLabAt: string | null = null;
    for (const l of labs) {
      const s = summarizeLabState(l.state);
      totalEpisodes += s.episodes;
      if (s.solvedAt !== null) solvedExperiments += 1;
      latestLabAt = maxIsoDate(latestLabAt, l.updatedAt);
    }

    const latestSnapAt = snaps.length > 0 ? snaps[0].created_at : null;
    const lastActiveAt = maxIsoDate(
      progEntry?.updatedAt,
      latestLabAt,
      latestSnapAt,
      sess?.lastSessionAt,
      u.updated_at,
      u.created_at
    );

    return {
      id: u.id,
      username: u.username,
      email: u.email,
      displayName: u.display_name,
      role: resolveUserRole(u.email, u.role),
      createdAt: u.created_at,
      lastActiveAt,
      activeChapter: prog.activeChapter,
      doneTotal,
      countTotal,
      progressPct: roundPct(doneTotal, countTotal),
      ch1Done,
      ch1Total,
      ch2Done,
      ch2Total,
      ch3Done,
      ch3Total,
      tasksDone,
      predictionAttempts,
      predictionCorrect,
      predictionAccuracyPct:
        predictionAttempts > 0 ? roundPct(predictionCorrect, predictionAttempts) : null,
      labStatesCount: labs.length,
      totalEpisodes,
      solvedExperiments,
      snapshotsCount: snaps.length,
    };
  });

  const lastSyncAt = maxIsoDate(
    ...learnerProgressRows.map((r) => r.updated_at),
    ...learnerLabRows.map((r) => r.updated_at),
    ...learnerSnapshotRows.map((r) => r.created_at)
  );

  return {
    users: learnerUsers,
    adminCount,
    userSummaries,
    progressByUser,
    labsByUser,
    snapshotRows: learnerSnapshotRows,
    totalSessions,
    progressRowCount: learnerProgressRows.length,
    labRowCount: learnerLabRows.length,
    rawCounts: {
      users: users.length,
      sessions: totalSessions,
      userProgress: progressRows.length,
      userLabStates: labRows.length,
      savedSnapshots: snapshotRows.length,
    },
    lastSyncAt,
  };
}

function sendCsvDownload(res: Response, filename: string, csv: string): void {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(csv);
}

export function createAdminRouter(db: DbAdapter) {
  const router = express.Router();
  router.use(requireAdmin);

  // ------------------------------------------------------------------ Overview
  router.get("/overview", async (_req, res, next) => {
    try {
      const cohort = await loadCohortData(db);
      const { userSummaries, progressByUser, labsByUser, snapshotRows } = cohort;
      const totalUsers = userSummaries.length;
      const nowMs = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;

      const activeLast7d = userSummaries.filter(
        (u) => u.lastActiveAt && nowMs - Date.parse(u.lastActiveAt) <= 7 * dayMs
      ).length;
      const activeLast30d = userSummaries.filter(
        (u) => u.lastActiveAt && nowMs - Date.parse(u.lastActiveAt) <= 30 * dayMs
      ).length;
      const adminUsers = cohort.adminCount;
      const completedAllCount = userSummaries.filter((u) => u.doneTotal >= TOTAL_MILESTONES).length;
      const totalDoneSum = userSummaries.reduce((acc, u) => acc + u.doneTotal, 0);
      const avgProgressDone =
        totalUsers > 0 ? Math.round((totalDoneSum / totalUsers) * 10) / 10 : 0;
      const avgProgressPct = totalUsers > 0 ? roundPct(totalDoneSum, totalUsers * TOTAL_MILESTONES) : 0;
      const totalLabEpisodes = userSummaries.reduce((acc, u) => acc + u.totalEpisodes, 0);
      const predictionAttempts = userSummaries.reduce((acc, u) => acc + u.predictionAttempts, 0);
      const predictionCorrect = userSummaries.reduce((acc, u) => acc + u.predictionCorrect, 0);

      // Chapter funnel
      const chapterFunnel: ChapterFunnelItem[] = ([1, 2, 3] as const).map((ch) => {
        const items = ch === 1 ? CH1_MISSIONS : ch === 2 ? CH2_MISSIONS : EXPERIMENTS;
        let startedCount = 0;
        let completedCount = 0;
        let sumDone = 0;
        for (const u of userSummaries) {
          const prog = progressByUser.get(u.id)?.data;
          const done = ch === 1 ? u.ch1Done : ch === 2 ? u.ch2Done : u.ch3Done;
          const hasActivityInChapter =
            done > 0 ||
            items.some((it) => Boolean(prog?.task[it.id] || prog?.predict[it.id]));
          if (hasActivityInChapter) startedCount += 1;
          if (done >= items.length) completedCount += 1;
          sumDone += done;
        }
        return {
          chapter: ch,
          title: CHAPTER_TITLES[ch],
          totalItems: items.length,
          startedCount,
          completedCount,
          avgCompletionPct: totalUsers > 0 ? roundPct(sumDone, totalUsers * items.length) : 0,
        };
      });

      // Milestone stats (all 26 items)
      const milestones: MilestoneStat[] = [];
      for (const m of MISSIONS) {
        let taskDoneCount = 0;
        let completedCount = 0;
        for (const u of userSummaries) {
          const prog = progressByUser.get(u.id)?.data;
          if (prog?.task[m.id]) taskDoneCount += 1;
          if (prog?.done[m.id]) completedCount += 1;
        }
        milestones.push({
          id: m.id,
          chapter: m.chapter,
          short: m.short,
          question: m.question,
          kind: "mission",
          taskDoneCount,
          completedCount,
          completionPct: roundPct(completedCount, totalUsers),
          predictionAttempts: 0,
          predictionCorrect: 0,
          predictionAccuracyPct: null,
          topWrongAnswer: null,
        });
      }

      for (const exp of EXPERIMENTS) {
        let completedCount = 0;
        let attempts = 0;
        let correct = 0;
        const wrongCounts = new Map<string, number>();

        for (const u of userSummaries) {
          const prog = progressByUser.get(u.id)?.data;
          if (prog?.done[exp.id]) completedCount += 1;
          const pred = prog?.predict[exp.id];
          if (pred) {
            attempts += 1;
            if (pred[1]) {
              correct += 1;
            } else {
              wrongCounts.set(pred[0], (wrongCounts.get(pred[0]) ?? 0) + 1);
            }
          }
        }

        let topWrongAnswer: string | null = null;
        let topWrongCount = 0;
        for (const [text, cnt] of wrongCounts.entries()) {
          if (cnt > topWrongCount) {
            topWrongCount = cnt;
            topWrongAnswer = text;
          }
        }

        milestones.push({
          id: exp.id,
          chapter: 3,
          short: exp.short,
          question: exp.question,
          kind: "experiment",
          taskDoneCount: completedCount,
          completedCount,
          completionPct: roundPct(completedCount, totalUsers),
          predictionAttempts: attempts,
          predictionCorrect: correct,
          predictionAccuracyPct: attempts > 0 ? roundPct(correct, attempts) : null,
          topWrongAnswer,
        });
      }

      // 14-day activity trend
      const activityMap = new Map<string, { signups: number; activeUsers: number }>();
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      for (let i = 13; i >= 0; i--) {
        const d = new Date(today.getTime() - i * dayMs);
        activityMap.set(d.toISOString().slice(0, 10), { signups: 0, activeUsers: 0 });
      }
      for (const u of userSummaries) {
        const signupDay = u.createdAt.slice(0, 10);
        const sBucket = activityMap.get(signupDay);
        if (sBucket) sBucket.signups += 1;

        const activeDay = u.lastActiveAt?.slice(0, 10);
        if (activeDay) {
          const aBucket = activityMap.get(activeDay);
          if (aBucket) aBucket.activeUsers += 1;
        }
      }
      const activity: ActivityBucket[] = Array.from(activityMap.entries()).map(([date, val]) => ({
        date,
        signups: val.signups,
        activeUsers: val.activeUsers,
      }));

      // Map usage across lab states + snapshots
      const mapStats = new Map<string, MapUsageStat>();
      const ensureMap = (name: string) => {
        const key = name || "custom";
        let existing = mapStats.get(key);
        if (!existing) {
          existing = { mapName: key, labStates: 0, snapshots: 0, totalEpisodes: 0 };
          mapStats.set(key, existing);
        }
        return existing;
      };
      for (const list of labsByUser.values()) {
        for (const item of list) {
          const entry = ensureMap(item.state.mapName);
          entry.labStates += 1;
          entry.totalEpisodes += Array.isArray(item.state.returns) ? item.state.returns.length : 0;
        }
      }
      for (const snap of snapshotRows) {
        const entry = ensureMap(snap.map_name);
        entry.snapshots += 1;
      }
      const mapUsage = Array.from(mapStats.values()).sort(
        (a, b) => b.totalEpisodes - a.totalEpisodes || b.labStates + b.snapshots - (a.labStates + a.snapshots)
      );

      const response: AdminOverviewResponse = {
        generatedAt: new Date().toISOString(),
        storage: buildStorageStatus(db, cohort.rawCounts, cohort.lastSyncAt),
        kpis: {
          totalUsers,
          adminUsers,
          activeLast7d,
          activeLast30d,
          completedAllCount,
          completedAllPct: roundPct(completedAllCount, totalUsers),
          avgProgressDone,
          totalMilestones: TOTAL_MILESTONES,
          avgProgressPct,
          totalLabEpisodes,
          totalLabStates: cohort.labRowCount,
          totalSnapshots: snapshotRows.length,
          predictionAttempts,
          predictionAccuracyPct:
            predictionAttempts > 0 ? roundPct(predictionCorrect, predictionAttempts) : null,
        },
        chapterFunnel,
        milestones,
        activity,
        mapUsage,
      };

      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Users list
  router.get("/users", async (req, res, next) => {
    try {
      const search = String(req.query.q ?? "").trim().toLowerCase();
      const filter = String(req.query.filter ?? "all").trim();
      const sort = String(req.query.sort ?? "lastActive").trim();

      const cohort = await loadCohortData(db);
      let list = [...cohort.userSummaries];

      if (search) {
        list = list.filter(
          (u) =>
            u.username.toLowerCase().includes(search) ||
            u.displayName.toLowerCase().includes(search) ||
            u.email.toLowerCase().includes(search)
        );
      }

      const nowMs = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      if (filter === "active7d") {
        list = list.filter(
          (u) => u.lastActiveAt && nowMs - Date.parse(u.lastActiveAt) <= 7 * dayMs
        );
      } else if (filter === "notStarted") {
        list = list.filter((u) => u.doneTotal === 0 && u.tasksDone === 0 && u.totalEpisodes === 0);
      } else if (filter === "inProgress") {
        list = list.filter((u) => u.doneTotal > 0 && u.doneTotal < TOTAL_MILESTONES);
      } else if (filter === "completed") {
        list = list.filter((u) => u.doneTotal >= TOTAL_MILESTONES);
      }

      list.sort((a, b) => {
        switch (sort) {
          case "progress":
            return b.doneTotal - a.doneTotal || b.totalEpisodes - a.totalEpisodes;
          case "episodes":
            return b.totalEpisodes - a.totalEpisodes || b.doneTotal - a.doneTotal;
          case "accuracy":
            return (b.predictionAccuracyPct ?? -1) - (a.predictionAccuracyPct ?? -1);
          case "joined":
            return Date.parse(b.createdAt) - Date.parse(a.createdAt);
          case "lastActive":
          default:
            return Date.parse(b.lastActiveAt ?? b.createdAt) - Date.parse(a.lastActiveAt ?? a.createdAt);
        }
      });

      const response: AdminUsersResponse = {
        users: list,
        total: cohort.userSummaries.length,
        generatedAt: new Date().toISOString(),
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Single user detail
  router.get("/users/:id", async (req, res, next) => {
    try {
      const userId = String(req.params.id ?? "").trim();
      const userRow = await db.get<DbUserRow>(
        "SELECT id, username, email, display_name, role, created_at, updated_at FROM users WHERE id = ?",
        [userId]
      );
      if (!userRow) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      const [progRow, labRows, snapRows, sessionRow] = await Promise.all([
        db.get<DbProgressRow>(
          "SELECT user_id, progress_json, updated_at FROM user_progress WHERE user_id = ?",
          [userId]
        ),
        db.query<DbLabRow>(
          "SELECT user_id, experiment_key, state_json, updated_at FROM user_lab_states WHERE user_id = ? ORDER BY updated_at DESC",
          [userId]
        ),
        db.query<DbSnapshotRow>(
          "SELECT id, user_id, name, experiment_key, map_name, episodes, solved_at, created_at FROM saved_snapshots WHERE user_id = ? ORDER BY created_at DESC",
          [userId]
        ),
        db.get<{ session_count: number | string; last_session_at: string | null }>(
          "SELECT COUNT(*) AS session_count, MAX(created_at) AS last_session_at FROM sessions WHERE user_id = ?",
          [userId]
        ),
      ]);

      const progress = hydrateProgress(progRow?.progress_json);
      const labStates: AdminLabStateDetail[] = [];
      let totalEpisodes = 0;
      let solvedExperiments = 0;

      for (const row of labRows) {
        const parsed = safeParseJson<SerializedLabState>(row.state_json);
        if (!parsed || typeof parsed !== "object") continue;
        const summary = summarizeLabState(parsed);
        totalEpisodes += summary.episodes;
        if (summary.solvedAt !== null) solvedExperiments += 1;

        labStates.push({
          experimentKey: row.experiment_key,
          mapName: parsed.mapName || "custom",
          episodes: summary.episodes,
          solvedAt: summary.solvedAt,
          firstGoal: summary.firstGoal,
          avgReturnLast10: summary.avgReturnLast10,
          bestReturn: summary.bestReturn,
          cfg: { ...DEFAULT_CFG, ...(parsed.cfg ?? {}) },
          returns: downsampleSeries(parsed.returns ?? [], 120),
          pins: (parsed.pins ?? []).slice(-4).map((p) => ({
            label: p.label,
            color: p.color,
            returns: downsampleSeries(p.returns ?? [], 120),
          })),
          tags: parsed.tags ?? {},
          updatedAt: row.updated_at,
        });
      }

      const [doneTotal, countTotal] = countProgress(progress);
      const [ch1Done, ch1Total] = countProgress(progress, 1);
      const [ch2Done, ch2Total] = countProgress(progress, 2);
      const [ch3Done, ch3Total] = countProgress(progress, 3);
      const tasksDone = Object.values(progress.task).filter(Boolean).length;

      let predictionAttempts = 0;
      let predictionCorrect = 0;
      for (const val of Object.values(progress.predict)) {
        if (Array.isArray(val) && typeof val[1] === "boolean") {
          predictionAttempts += 1;
          if (val[1]) predictionCorrect += 1;
        }
      }

      const snapshots: AdminSnapshotItem[] = snapRows.map((s) => ({
        id: s.id,
        userId: s.user_id,
        username: userRow.username,
        displayName: userRow.display_name,
        email: userRow.email,
        name: s.name,
        experimentKey: s.experiment_key,
        mapName: s.map_name,
        episodes: s.episodes,
        solvedAt: s.solved_at,
        createdAt: s.created_at,
      }));

      const lastActiveAt = maxIsoDate(
        progRow?.updated_at,
        labStates[0]?.updatedAt,
        snapshots[0]?.createdAt,
        sessionRow?.last_session_at,
        userRow.updated_at,
        userRow.created_at
      );

      const response: AdminUserDetailResponse = {
        user: {
          id: userRow.id,
          username: userRow.username,
          email: userRow.email,
          displayName: userRow.display_name,
          role: resolveUserRole(userRow.email, userRow.role),
          createdAt: userRow.created_at,
          lastActiveAt,
          activeChapter: progress.activeChapter,
          doneTotal,
          countTotal,
          progressPct: roundPct(doneTotal, countTotal),
          ch1Done,
          ch1Total,
          ch2Done,
          ch2Total,
          ch3Done,
          ch3Total,
          tasksDone,
          predictionAttempts,
          predictionCorrect,
          predictionAccuracyPct:
            predictionAttempts > 0 ? roundPct(predictionCorrect, predictionAttempts) : null,
          labStatesCount: labStates.length,
          totalEpisodes,
          solvedExperiments,
          snapshotsCount: snapshots.length,
        },
        progress,
        progressUpdatedAt: progRow?.updated_at ?? null,
        labStates,
        snapshots,
        activeSessions: Number(sessionRow?.session_count) || 0,
        lastSessionAt: sessionRow?.last_session_at ?? null,
      };

      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Update user role
  router.patch("/users/:id/role", async (req: AuthedRequest, res, next) => {
    try {
      const targetId = String(req.params.id ?? "").trim();
      const role = req.body?.role === "admin" ? "admin" : req.body?.role === "user" ? "user" : null;
      if (!role) {
        res.status(400).json({ error: "Role must be 'user' or 'admin'." });
        return;
      }

      const target = await db.get<DbUserRow>(
        "SELECT id, username, email, display_name, role, created_at, updated_at FROM users WHERE id = ?",
        [targetId]
      );
      if (!target) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      if (target.id === req.user?.id && role !== "admin") {
        res.status(400).json({ error: "You cannot remove your own admin role." });
        return;
      }

      if (role === "admin" && isAdminAllowlistActive() && !isAllowlistedAdminEmail(target.email)) {
        res.status(403).json({
          error:
            "Strict admin allowlist is active. Only emails listed in ADMIN_EMAILS can hold admin access.",
        });
        return;
      }

      const now = new Date().toISOString();
      await db.run("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [role, now, targetId]);

      res.json({
        ok: true,
        userId: targetId,
        role: resolveUserRole(target.email, role),
        dbRole: role,
      });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Experiments & predictions
  router.get("/experiments", async (_req, res, next) => {
    try {
      const cohort = await loadCohortData(db);
      const totalUsers = cohort.userSummaries.length;

      const experiments: AdminExperimentStat[] = EXPERIMENTS.map((exp) => {
        let completedCount = 0;
        let attempts = 0;
        let correct = 0;
        const optionCounts = new Map<string, number>();

        for (const [text] of exp.predict[1]) {
          optionCounts.set(text, 0);
        }

        for (const u of cohort.userSummaries) {
          const prog = cohort.progressByUser.get(u.id)?.data;
          if (prog?.done[exp.id]) completedCount += 1;
          const pred = prog?.predict[exp.id];
          if (pred) {
            attempts += 1;
            if (pred[1]) correct += 1;
            optionCounts.set(pred[0], (optionCounts.get(pred[0]) ?? 0) + 1);
          }
        }

        const solvedList: number[] = [];
        const firstGoalList: number[] = [];
        let activeLabStates = 0;
        let totalEpisodes = 0;

        const alphas: number[] = [];
        const gammas: number[] = [];
        const epsilons: number[] = [];
        const slips: number[] = [];
        const replays: number[] = [];
        let reverseCount = 0;
        let decayCount = 0;

        for (const list of cohort.labsByUser.values()) {
          for (const item of list) {
            if (item.key !== exp.id) continue;
            activeLabStates += 1;
            const s = summarizeLabState(item.state);
            totalEpisodes += s.episodes;
            if (s.solvedAt !== null) solvedList.push(s.solvedAt);
            if (s.firstGoal !== null) firstGoalList.push(s.firstGoal);

            const cfg = { ...DEFAULT_CFG, ...(item.state.cfg ?? {}) };
            alphas.push(cfg.alpha);
            gammas.push(cfg.gamma);
            epsilons.push(cfg.epsilon);
            slips.push(cfg.slip);
            replays.push(cfg.replay);
            if (cfg.reverse) reverseCount += 1;
            if (cfg.decay_alpha) decayCount += 1;
          }
        }

        const avgSolved = average(solvedList);
        const medSolved = median(solvedList);
        const avgFirstGoal = average(firstGoalList);

        const predictionOptions = exp.predict[1].map(([text, isCorrect]) => {
          const count = optionCounts.get(text) ?? 0;
          return {
            text,
            isCorrect,
            count,
            pct: roundPct(count, attempts),
          };
        });

        const avgHyperparams =
          activeLabStates > 0
            ? {
                alpha: Math.round((average(alphas) ?? 0) * 100) / 100,
                gamma: Math.round((average(gammas) ?? 0) * 100) / 100,
                epsilon: Math.round((average(epsilons) ?? 0) * 100) / 100,
                slip: Math.round((average(slips) ?? 0) * 100) / 100,
                replay: Math.round((average(replays) ?? 0) * 10) / 10,
                reversePct: roundPct(reverseCount, activeLabStates),
                decayAlphaPct: roundPct(decayCount, activeLabStates),
              }
            : null;

        return {
          id: exp.id,
          short: exp.short,
          question: exp.question,
          map: exp.map,
          defaultCfg: exp.cfg,
          completedCount,
          completedPct: roundPct(completedCount, totalUsers),
          activeLabStates,
          totalEpisodes,
          avgSolvedAt: avgSolved === null ? null : Math.round(avgSolved * 10) / 10,
          medianSolvedAt: medSolved === null ? null : Math.round(medSolved * 10) / 10,
          avgFirstGoal: avgFirstGoal === null ? null : Math.round(avgFirstGoal * 10) / 10,
          predictionPrompt: exp.predict[0],
          predictionAttempts: attempts,
          predictionCorrect: correct,
          predictionAccuracyPct: attempts > 0 ? roundPct(correct, attempts) : null,
          predictionOptions,
          avgHyperparams,
        };
      });

      const response: AdminExperimentsResponse = {
        totalUsers,
        experiments,
        generatedAt: new Date().toISOString(),
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Global snapshots explorer
  router.get("/snapshots", async (req, res, next) => {
    try {
      const search = String(req.query.q ?? "").trim().toLowerCase();
      const experimentFilter = String(req.query.experiment ?? "").trim();
      const mapFilter = String(req.query.map ?? "").trim();

      const rows = await db.query<
        DbSnapshotRow & { username: string; display_name: string; email: string; user_role: string }
      >(
        `SELECT s.id, s.user_id, s.name, s.experiment_key, s.map_name, s.episodes, s.solved_at,
                s.state_json, s.created_at, u.username, u.display_name, u.email, u.role AS user_role
         FROM saved_snapshots s
         JOIN users u ON u.id = s.user_id
         ORDER BY s.created_at DESC
         LIMIT 200`
      );

      const learnerRows = rows.filter((r) => resolveUserRole(r.email, r.user_role) !== "admin");
      let snapshots: AdminSnapshotItem[] = learnerRows.map((r) => {
        const parsed = safeParseJson<SerializedLabState>(r.state_json);
        return {
          id: r.id,
          userId: r.user_id,
          username: r.username,
          displayName: r.display_name,
          email: r.email,
          name: r.name,
          experimentKey: r.experiment_key,
          mapName: r.map_name,
          episodes: r.episodes,
          solvedAt: r.solved_at,
          createdAt: r.created_at,
          cfg: parsed ? { ...DEFAULT_CFG, ...(parsed.cfg ?? {}) } : undefined,
          returnsPreview: parsed ? downsampleSeries(parsed.returns ?? [], 80) : undefined,
        };
      });

      if (search) {
        snapshots = snapshots.filter(
          (s) =>
            s.name.toLowerCase().includes(search) ||
            s.username.toLowerCase().includes(search) ||
            s.displayName.toLowerCase().includes(search) ||
            s.email.toLowerCase().includes(search)
        );
      }
      if (experimentFilter) {
        snapshots = snapshots.filter((s) => s.experimentKey === experimentFilter);
      }
      if (mapFilter) {
        snapshots = snapshots.filter((s) => s.mapName === mapFilter);
      }

      const response: AdminSnapshotsResponse = {
        snapshots,
        total: learnerRows.length,
        generatedAt: new Date().toISOString(),
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Exports (CSV / JSON)
  router.get("/export/:kind", async (req, res, next) => {
    try {
      const kind = String(req.params.kind ?? "").trim().toLowerCase();
      const cohort = await loadCohortData(db);
      const stamp = new Date().toISOString().slice(0, 10);

      if (kind === "users.csv" || kind === "users") {
        const csv = toCsv(
          [
            "user_id",
            "username",
            "display_name",
            "email",
            "role",
            "created_at",
            "last_active_at",
            "active_chapter",
            "done_total",
            "count_total",
            "progress_pct",
            "ch1_done",
            "ch2_done",
            "ch3_done",
            "tasks_done",
            "prediction_attempts",
            "prediction_correct",
            "prediction_accuracy_pct",
            "lab_states_count",
            "total_episodes",
            "solved_experiments",
            "snapshots_count",
          ],
          cohort.userSummaries.map((u) => [
            u.id,
            u.username,
            u.displayName,
            u.email,
            u.role,
            u.createdAt,
            u.lastActiveAt ?? "",
            u.activeChapter,
            u.doneTotal,
            u.countTotal,
            u.progressPct,
            u.ch1Done,
            u.ch2Done,
            u.ch3Done,
            u.tasksDone,
            u.predictionAttempts,
            u.predictionCorrect,
            u.predictionAccuracyPct ?? "",
            u.labStatesCount,
            u.totalEpisodes,
            u.solvedExperiments,
            u.snapshotsCount,
          ])
        );
        sendCsvDownload(res, `gridbot-users-${stamp}.csv`, csv);
        return;
      }

      if (kind === "milestones.csv" || kind === "milestones") {
        const rows: unknown[][] = [];
        for (const u of cohort.userSummaries) {
          const prog = cohort.progressByUser.get(u.id)?.data;
          for (const m of MISSIONS) {
            rows.push([
              u.id,
              u.username,
              u.email,
              m.chapter,
              "mission",
              m.id,
              m.short,
              prog?.task[m.id] ? "true" : "false",
              prog?.done[m.id] ? "true" : "false",
              prog?.answer[m.id] ?? "",
              "",
            ]);
          }
          for (const exp of EXPERIMENTS) {
            const pred = prog?.predict[exp.id];
            rows.push([
              u.id,
              u.username,
              u.email,
              3,
              "experiment",
              exp.id,
              exp.short,
              prog?.done[exp.id] ? "true" : "false",
              prog?.done[exp.id] ? "true" : "false",
              pred ? pred[0] : "",
              pred ? (pred[1] ? "true" : "false") : "",
            ]);
          }
        }
        const csv = toCsv(
          [
            "user_id",
            "username",
            "email",
            "chapter",
            "kind",
            "item_id",
            "item_short",
            "task_done",
            "completed",
            "answer_or_prediction",
            "prediction_correct",
          ],
          rows
        );
        sendCsvDownload(res, `gridbot-milestones-${stamp}.csv`, csv);
        return;
      }

      if (kind === "predictions.csv" || kind === "predictions") {
        const rows: unknown[][] = [];
        for (const u of cohort.userSummaries) {
          const prog = cohort.progressByUser.get(u.id)?.data;
          for (const exp of EXPERIMENTS) {
            const pred = prog?.predict[exp.id];
            if (!pred) continue;
            rows.push([
              u.id,
              u.username,
              u.email,
              exp.id,
              exp.short,
              exp.predict[0],
              pred[0],
              pred[1] ? "true" : "false",
              prog?.done[exp.id] ? "true" : "false",
            ]);
          }
        }
        const csv = toCsv(
          [
            "user_id",
            "username",
            "email",
            "experiment_id",
            "experiment_short",
            "prompt",
            "selected_prediction",
            "is_correct",
            "experiment_completed",
          ],
          rows
        );
        sendCsvDownload(res, `gridbot-predictions-${stamp}.csv`, csv);
        return;
      }

      if (kind === "cohort.json" || kind === "cohort") {
        const payload = {
          exportedAt: new Date().toISOString(),
          storageDialect: db.dialect,
          totalUsers: cohort.userSummaries.length,
          users: cohort.userSummaries.map((u) => {
            const prog = cohort.progressByUser.get(u.id)?.data ?? createEmptyProgress();
            const labs = (cohort.labsByUser.get(u.id) ?? []).map((l) => ({
              experimentKey: l.key,
              mapName: l.state.mapName,
              cfg: l.state.cfg,
              summary: summarizeLabState(l.state),
              tags: l.state.tags,
              updatedAt: l.updatedAt,
            }));
            return {
              ...u,
              progress: prog,
              labStates: labs,
            };
          }),
          snapshots: cohort.snapshotRows,
        };
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="gridbot-cohort-${stamp}.json"`);
        res.send(JSON.stringify(payload, null, 2));
        return;
      }

      res.status(400).json({
        error: "Unknown export format. Use users.csv, milestones.csv, predictions.csv, or cohort.json.",
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
