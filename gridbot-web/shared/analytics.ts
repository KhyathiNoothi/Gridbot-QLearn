import type { LabConfig } from "./content.ts";
import type { ProgressData, SerializedLabState } from "./session.ts";

export type UserRole = "user" | "admin";

export interface StorageStatus {
  dialect: "sqlite" | "postgres";
  mode: "local-sqlite" | "cloud-postgres";
  adminAllowlistStrict: boolean;
  adminAllowlistCount: number;
  externalDatabaseConfigured: boolean;
  externalObjectStorageConfigured: boolean;
  externalObjectStorageProvider: string | null;
  tableCounts: {
    users: number;
    sessions: number;
    userProgress: number;
    userLabStates: number;
    savedSnapshots: number;
  };
  lastSyncAt: string | null;
  envChecklist: {
    key: string;
    label: string;
    configured: boolean;
    purpose: string;
  }[];
}

export interface ChapterFunnelItem {
  chapter: 1 | 2 | 3;
  title: string;
  totalItems: number;
  startedCount: number;
  completedCount: number;
  avgCompletionPct: number;
}

export interface MilestoneStat {
  id: string;
  chapter: 1 | 2 | 3;
  short: string;
  question: string;
  kind: "mission" | "experiment";
  taskDoneCount: number;
  completedCount: number;
  completionPct: number;
  predictionAttempts: number;
  predictionCorrect: number;
  predictionAccuracyPct: number | null;
  topWrongAnswer: string | null;
}

export interface ActivityBucket {
  date: string; // YYYY-MM-DD
  signups: number;
  activeUsers: number;
}

export interface MapUsageStat {
  mapName: string;
  labStates: number;
  snapshots: number;
  totalEpisodes: number;
}

export interface AdminOverviewResponse {
  generatedAt: string;
  storage: StorageStatus;
  kpis: {
    totalUsers: number;
    adminUsers: number;
    activeLast7d: number;
    activeLast30d: number;
    completedAllCount: number;
    completedAllPct: number;
    avgProgressDone: number;
    totalMilestones: number;
    avgProgressPct: number;
    totalLabEpisodes: number;
    totalLabStates: number;
    totalSnapshots: number;
    predictionAttempts: number;
    predictionAccuracyPct: number | null;
  };
  chapterFunnel: ChapterFunnelItem[];
  milestones: MilestoneStat[];
  activity: ActivityBucket[];
  mapUsage: MapUsageStat[];
}

export interface AdminUserSummary {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  lastActiveAt: string | null;
  activeChapter: 1 | 2 | 3;
  doneTotal: number;
  countTotal: number;
  progressPct: number;
  ch1Done: number;
  ch1Total: number;
  ch2Done: number;
  ch2Total: number;
  ch3Done: number;
  ch3Total: number;
  tasksDone: number;
  predictionAttempts: number;
  predictionCorrect: number;
  predictionAccuracyPct: number | null;
  labStatesCount: number;
  totalEpisodes: number;
  solvedExperiments: number;
  snapshotsCount: number;
}

export interface AdminUsersResponse {
  users: AdminUserSummary[];
  total: number;
  generatedAt: string;
}

export interface AdminLabStateDetail {
  experimentKey: string;
  mapName: string;
  episodes: number;
  solvedAt: number | null;
  firstGoal: number | null;
  avgReturnLast10: number | null;
  bestReturn: number | null;
  cfg: LabConfig;
  returns: number[];
  pins: {
    label: string;
    color: string;
    returns: number[];
  }[];
  tags: Record<string, number>;
  updatedAt: string;
}

export interface AdminSnapshotItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  email: string;
  name: string;
  experimentKey: string;
  mapName: string;
  episodes: number;
  solvedAt: number | null;
  createdAt: string;
  cfg?: LabConfig;
  returnsPreview?: number[];
}

export interface AdminUserDetailResponse {
  user: AdminUserSummary;
  progress: ProgressData;
  progressUpdatedAt: string | null;
  labStates: AdminLabStateDetail[];
  snapshots: AdminSnapshotItem[];
  activeSessions: number;
  lastSessionAt: string | null;
}

export interface ExperimentPredictionOption {
  text: string;
  isCorrect: boolean;
  count: number;
  pct: number;
}

export interface AdminExperimentStat {
  id: string;
  short: string;
  question: string;
  map: string;
  defaultCfg: Partial<LabConfig>;
  completedCount: number;
  completedPct: number;
  activeLabStates: number;
  totalEpisodes: number;
  avgSolvedAt: number | null;
  medianSolvedAt: number | null;
  avgFirstGoal: number | null;
  predictionPrompt: string;
  predictionAttempts: number;
  predictionCorrect: number;
  predictionAccuracyPct: number | null;
  predictionOptions: ExperimentPredictionOption[];
  avgHyperparams: {
    alpha: number;
    gamma: number;
    epsilon: number;
    slip: number;
    replay: number;
    reversePct: number;
    decayAlphaPct: number;
  } | null;
}

export interface AdminExperimentsResponse {
  totalUsers: number;
  experiments: AdminExperimentStat[];
  generatedAt: string;
}

export interface AdminSnapshotsResponse {
  snapshots: AdminSnapshotItem[];
  total: number;
  generatedAt: string;
}

export function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function downsampleSeries(values: number[], maxPoints = 120): number[] {
  if (!Array.isArray(values) || values.length <= maxPoints) {
    return Array.isArray(values) ? values.map((v) => Math.round(v * 100) / 100) : [];
  }
  const bucketSize = values.length / maxPoints;
  const out: number[] = [];
  for (let i = 0; i < maxPoints; i++) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(values.length, Math.floor((i + 1) * bucketSize));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      if (typeof values[j] === "number" && Number.isFinite(values[j])) {
        sum += values[j];
        count++;
      }
    }
    out.push(count > 0 ? Math.round((sum / count) * 100) / 100 : 0);
  }
  return out;
}

export function summarizeLabState(state: SerializedLabState) {
  const returns = Array.isArray(state.returns) ? state.returns : [];
  const last10 = returns.slice(-10).filter((v) => typeof v === "number" && Number.isFinite(v));
  const validReturns = returns.filter((v) => typeof v === "number" && Number.isFinite(v));
  const bestReturn = validReturns.length > 0 ? Math.max(...validReturns) : null;
  const avgReturnLast10 = average(last10);
  return {
    episodes: returns.length,
    avgReturnLast10: avgReturnLast10 === null ? null : Math.round(avgReturnLast10 * 100) / 100,
    bestReturn: bestReturn === null ? null : Math.round(bestReturn * 100) / 100,
    solvedAt: typeof state.solvedAt === "number" ? state.solvedAt : null,
    firstGoal: typeof state.firstGoal === "number" ? state.firstGoal : null,
  };
}

/**
 * Safely format a value as a CSV cell, guarding against spreadsheet formula injection.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}
