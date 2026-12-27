import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { createEmptyProgress, type ProgressData, type SerializedLabState } from "../shared/session.ts";
import { createAdminRouter } from "./admin.ts";
import {
  clearSessionCookie,
  createUserSession,
  hashPassword,
  requireAuth,
  resolveUserRole,
  verifyPassword,
  type AuthedRequest,
} from "./auth.ts";
import type { DbAdapter } from "./db.ts";

interface UserRow {
  id: string;
  username: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: string;
  created_at: string;
}

const USERNAME_RE = /^[a-zA-Z0-9_-]{2,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeProgress(raw: unknown): ProgressData {
  const base = createEmptyProgress();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;
  const asBoolMap = (v: unknown): Record<string, boolean> => {
    if (!v || typeof v !== "object") return {};
    const out: Record<string, boolean> = {};
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === "boolean") out[k] = val;
    }
    return out;
  };
  const asStrMap = (v: unknown): Record<string, string> => {
    if (!v || typeof v !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === "string") out[k] = val;
    }
    return out;
  };
  const asPredictMap = (v: unknown): Record<string, [string, boolean]> => {
    if (!v || typeof v !== "object") return {};
    const out: Record<string, [string, boolean]> = {};
    for (const [k, val] of Object.entries(v)) {
      if (Array.isArray(val) && typeof val[0] === "string" && typeof val[1] === "boolean") {
        out[k] = [val[0], val[1]];
      }
    }
    return out;
  };
  const asSortOkMap = (v: unknown): Record<string, number[]> => {
    if (!v || typeof v !== "object") return {};
    const out: Record<string, number[]> = {};
    for (const [k, val] of Object.entries(v)) {
      if (Array.isArray(val)) {
        out[k] = val.filter((n): n is number => typeof n === "number");
      }
    }
    return out;
  };
  const ch = obj.activeChapter;
  return {
    task: asBoolMap(obj.task),
    done: asBoolMap(obj.done),
    answer: asStrMap(obj.answer),
    predict: asPredictMap(obj.predict),
    sortOk: asSortOkMap(obj.sortOk),
    activeChapter: ch === 1 || ch === 2 || ch === 3 ? ch : 1,
    activeMissionId: typeof obj.activeMissionId === "string" ? obj.activeMissionId : base.activeMissionId,
    activeExperimentId:
      typeof obj.activeExperimentId === "string" ? obj.activeExperimentId : base.activeExperimentId,
  };
}

export function createApp(db: DbAdapter) {
  const app = express();
  app.set("trust proxy", 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });

  if (process.env.CORS_ORIGIN) {
    const allowedOrigin = process.env.CORS_ORIGIN;
    app.use((req, res, next) => {
      if (req.headers.origin === allowedOrigin) {
        res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      }
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  app.use(express.json({ limit: "2mb" }));

  const authMiddleware = requireAuth(db);

  // Health check
  app.get("/api/health", async (_req, res, next) => {
    try {
      await db.get("SELECT 1 AS ok");
      res.json({ ok: true, db: db.dialect });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Auth
  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const rawUsername = String(req.body?.username ?? "").trim();
      const rawEmail = String(req.body?.email ?? "").trim().toLowerCase();
      const password = String(req.body?.password ?? "");

      if (!USERNAME_RE.test(rawUsername)) {
        res.status(400).json({
          error: "Username must be 2–32 characters using letters, numbers, underscores, or hyphens.",
        });
        return;
      }
      if (!EMAIL_RE.test(rawEmail) || rawEmail.length > 160) {
        res.status(400).json({ error: "Please enter a valid email address." });
        return;
      }
      if (password.length < 6 || password.length > 200) {
        res.status(400).json({ error: "Password must be between 6 and 200 characters." });
        return;
      }

      const usernameNorm = rawUsername.toLowerCase();
      const existing = await db.get<{ id: string }>(
        "SELECT id FROM users WHERE username = ? OR email = ?",
        [usernameNorm, rawEmail]
      );
      if (existing) {
        res.status(409).json({ error: "An account with that username or email already exists." });
        return;
      }

      const userId = crypto.randomUUID();
      const now = new Date().toISOString();
      const passwordHash = await hashPassword(password);
      const effectiveRole = resolveUserRole(rawEmail, "user");

      await db.run(
        `INSERT INTO users (id, username, email, display_name, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, usernameNorm, rawEmail, rawUsername, passwordHash, effectiveRole, now, now]
      );

      await db.run(
        "INSERT INTO user_progress (user_id, progress_json, updated_at) VALUES (?, ?, ?)",
        [userId, JSON.stringify(createEmptyProgress()), now]
      );

      await createUserSession(db, req, res, userId);

      res.status(201).json({
        user: {
          id: userId,
          username: usernameNorm,
          email: rawEmail,
          displayName: rawUsername,
          role: effectiveRole,
          createdAt: now,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const identifier = String(req.body?.identifier ?? "").trim().toLowerCase();
      const password = String(req.body?.password ?? "");
      const portal = req.body?.portal === "admin" ? "admin" : "user";
      if (!identifier || !password) {
        res.status(400).json({ error: "Username/email and password are required." });
        return;
      }

      const user = await db.get<UserRow>(
        "SELECT id, username, email, display_name, password_hash, role, created_at FROM users WHERE username = ? OR email = ?",
        [identifier, identifier]
      );
      if (!user) {
        res.status(401).json({ error: "Invalid username/email or password." });
        return;
      }

      const valid = await verifyPassword(password, user.password_hash);
      if (!valid) {
        res.status(401).json({ error: "Invalid username/email or password." });
        return;
      }

      const effectiveRole = resolveUserRole(user.email, user.role);
      if (portal === "admin" && effectiveRole !== "admin") {
        res.status(403).json({
          error: "Access denied. Only authorized admin team emails can log in here.",
        });
        return;
      }

      // Clean up expired sessions for this user opportunistically
      await db.run("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?", [
        user.id,
        new Date().toISOString(),
      ]);

      await createUserSession(db, req, res, user.id);

      res.json({
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.display_name,
          role: effectiveRole,
          createdAt: user.created_at,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/auth/logout", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      if (req.sessionTokenHash) {
        await db.run("DELETE FROM sessions WHERE token_hash = ?", [req.sessionTokenHash]);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/auth/me", authMiddleware, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  // ------------------------------------------------------------------ Progress
  app.get("/api/progress", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const row = await db.get<{ progress_json: string }>(
        "SELECT progress_json FROM user_progress WHERE user_id = ?",
        [req.user!.id]
      );
      if (!row) {
        const empty = createEmptyProgress();
        res.json({ progress: empty });
        return;
      }
      res.json({ progress: sanitizeProgress(JSON.parse(row.progress_json)) });
    } catch (err) {
      next(err);
    }
  });

  app.put("/api/progress", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const progress = sanitizeProgress(req.body?.progress ?? req.body);
      const now = new Date().toISOString();
      const json = JSON.stringify(progress);
      const existing = await db.get<{ user_id: string }>(
        "SELECT user_id FROM user_progress WHERE user_id = ?",
        [req.user!.id]
      );
      if (existing) {
        await db.run("UPDATE user_progress SET progress_json = ?, updated_at = ? WHERE user_id = ?", [
          json,
          now,
          req.user!.id,
        ]);
      } else {
        await db.run(
          "INSERT INTO user_progress (user_id, progress_json, updated_at) VALUES (?, ?, ?)",
          [req.user!.id, json, now]
        );
      }
      res.json({ progress, updatedAt: now });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/progress/reset", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const empty = createEmptyProgress();
      const now = new Date().toISOString();
      await db.run(
        "UPDATE user_progress SET progress_json = ?, updated_at = ? WHERE user_id = ?",
        [JSON.stringify(empty), now, req.user!.id]
      );
      await db.run("DELETE FROM user_lab_states WHERE user_id = ?", [req.user!.id]);
      res.json({ progress: empty, updatedAt: now });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Lab state per experiment
  app.get("/api/lab", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const rows = await db.query<{ experiment_key: string; state_json: string; updated_at: string }>(
        "SELECT experiment_key, state_json, updated_at FROM user_lab_states WHERE user_id = ?",
        [req.user!.id]
      );
      const states: Record<string, SerializedLabState> = {};
      for (const row of rows) {
        try {
          states[row.experiment_key] = JSON.parse(row.state_json) as SerializedLabState;
        } catch {
          // ignore malformed entry
        }
      }
      res.json({ states });
    } catch (err) {
      next(err);
    }
  });

  app.put("/api/lab/:experimentKey", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const key = String(req.params.experimentKey || "").trim();
      if (!key || key.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(key)) {
        res.status(400).json({ error: "Invalid experiment key" });
        return;
      }
      const state = req.body?.state ?? req.body;
      if (!state || typeof state !== "object" || !Array.isArray(state.rows)) {
        res.status(400).json({ error: "Invalid lab state payload" });
        return;
      }
      const now = new Date().toISOString();
      const json = JSON.stringify(state);
      const existing = await db.get<{ experiment_key: string }>(
        "SELECT experiment_key FROM user_lab_states WHERE user_id = ? AND experiment_key = ?",
        [req.user!.id, key]
      );
      if (existing) {
        await db.run(
          "UPDATE user_lab_states SET state_json = ?, updated_at = ? WHERE user_id = ? AND experiment_key = ?",
          [json, now, req.user!.id, key]
        );
      } else {
        await db.run(
          "INSERT INTO user_lab_states (user_id, experiment_key, state_json, updated_at) VALUES (?, ?, ?, ?)",
          [req.user!.id, key, json, now]
        );
      }
      res.json({ ok: true, experimentKey: key, updatedAt: now });
    } catch (err) {
      next(err);
    }
  });

  app.delete("/api/lab/:experimentKey", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const key = String(req.params.experimentKey || "").trim();
      await db.run("DELETE FROM user_lab_states WHERE user_id = ? AND experiment_key = ?", [
        req.user!.id,
        key,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Named experiment snapshots
  app.get("/api/snapshots", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const rows = await db.query<{
        id: string;
        name: string;
        experiment_key: string;
        map_name: string;
        episodes: number;
        solved_at: number | null;
        created_at: string;
      }>(
        `SELECT id, name, experiment_key, map_name, episodes, solved_at, created_at
         FROM saved_snapshots
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`,
        [req.user!.id]
      );
      res.json({
        snapshots: rows.map((r) => ({
          id: r.id,
          name: r.name,
          experimentKey: r.experiment_key,
          mapName: r.map_name,
          episodes: r.episodes,
          solvedAt: r.solved_at,
          createdAt: r.created_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/snapshots", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const name = String(req.body?.name ?? "").trim();
      const experimentKey = String(req.body?.experimentKey ?? "custom").trim();
      const state = req.body?.state as SerializedLabState | undefined;

      if (!name || name.length > 80) {
        res.status(400).json({ error: "Snapshot name must be 1–80 characters." });
        return;
      }
      if (!state || typeof state !== "object" || !Array.isArray(state.rows)) {
        res.status(400).json({ error: "Invalid snapshot state payload." });
        return;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const episodes = Array.isArray(state.returns) ? state.returns.length : 0;
      const solvedAt = typeof state.solvedAt === "number" ? state.solvedAt : null;

      await db.run(
        `INSERT INTO saved_snapshots (id, user_id, name, experiment_key, map_name, episodes, solved_at, state_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          req.user!.id,
          name,
          experimentKey,
          state.mapName || "custom",
          episodes,
          solvedAt,
          JSON.stringify(state),
          now,
        ]
      );

      res.status(201).json({
        snapshot: {
          id,
          name,
          experimentKey,
          mapName: state.mapName || "custom",
          episodes,
          solvedAt,
          createdAt: now,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/snapshots/:id", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      const row = await db.get<{
        id: string;
        name: string;
        experiment_key: string;
        map_name: string;
        episodes: number;
        solved_at: number | null;
        state_json: string;
        created_at: string;
      }>(
        `SELECT id, name, experiment_key, map_name, episodes, solved_at, state_json, created_at
         FROM saved_snapshots WHERE id = ? AND user_id = ?`,
        [req.params.id, req.user!.id]
      );
      if (!row) {
        res.status(404).json({ error: "Snapshot not found" });
        return;
      }
      res.json({
        snapshot: {
          id: row.id,
          name: row.name,
          experimentKey: row.experiment_key,
          mapName: row.map_name,
          episodes: row.episodes,
          solvedAt: row.solved_at,
          createdAt: row.created_at,
          state: JSON.parse(row.state_json) as SerializedLabState,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.delete("/api/snapshots/:id", authMiddleware, async (req: AuthedRequest, res, next) => {
    try {
      await db.run("DELETE FROM saved_snapshots WHERE id = ? AND user_id = ?", [
        req.params.id,
        req.user!.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------------------------ Admin analytics
  app.use("/api/admin", authMiddleware, createAdminRouter(db));

  // Unknown API routes return JSON 404
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });

  // Static client serving in production
  const clientDist = path.resolve(process.cwd(), "dist/client");
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(clientDist, "index.html"));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("Server error:", err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
