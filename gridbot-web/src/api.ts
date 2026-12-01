import type { ProgressData, SerializedLabState } from "../shared/session.ts";

export interface UserInfo {
  id: string;
  username: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface SnapshotSummary {
  id: string;
  name: string;
  experimentKey: string;
  mapName: string;
  episodes: number;
  solvedAt: number | null;
  createdAt: string;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(url, {
    ...init,
    headers,
    credentials: "include",
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  me: () => request<{ user: UserInfo }>("/api/auth/me"),
  login: (identifier: string, password: string) =>
    request<{ user: UserInfo }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    }),
  register: (username: string, email: string, password: string) =>
    request<{ user: UserInfo }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, email, password }),
    }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  getProgress: () => request<{ progress: ProgressData }>("/api/progress"),
  saveProgress: (progress: ProgressData) =>
    request<{ progress: ProgressData; updatedAt: string }>("/api/progress", {
      method: "PUT",
      body: JSON.stringify({ progress }),
    }),
  resetProgress: () =>
    request<{ progress: ProgressData; updatedAt: string }>("/api/progress/reset", {
      method: "POST",
    }),

  getLabStates: () => request<{ states: Record<string, SerializedLabState> }>("/api/lab"),
  saveLabState: (experimentKey: string, state: SerializedLabState) =>
    request<{ ok: boolean; updatedAt: string }>(`/api/lab/${encodeURIComponent(experimentKey)}`, {
      method: "PUT",
      body: JSON.stringify({ state }),
    }),

  listSnapshots: () => request<{ snapshots: SnapshotSummary[] }>("/api/snapshots"),
  saveSnapshot: (name: string, experimentKey: string, state: SerializedLabState) =>
    request<{ snapshot: SnapshotSummary }>("/api/snapshots", {
      method: "POST",
      body: JSON.stringify({ name, experimentKey, state }),
    }),
  loadSnapshot: (id: string) =>
    request<{ snapshot: SnapshotSummary & { state: SerializedLabState } }>(`/api/snapshots/${id}`),
  deleteSnapshot: (id: string) =>
    request<{ ok: boolean }>(`/api/snapshots/${id}`, { method: "DELETE" }),
};
