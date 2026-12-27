import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { DbAdapter } from "./db.ts";

export const SESSION_COOKIE_NAME = "gridbot_session";

export type UserRole = "user" | "admin";

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

export function getAdminEmailSet(): Set<string> {
  const raw = process.env.ADMIN_EMAILS ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * When ADMIN_EMAILS is configured, enforce a strict allowlist:
 * ONLY listed emails can ever hold the admin role, even if a DB row has role='admin'.
 * When ADMIN_EMAILS is unset/empty, fall back to the DB role column.
 */
export function isAdminAllowlistActive(): boolean {
  return getAdminEmailSet().size > 0;
}

export function isAllowlistedAdminEmail(email: string): boolean {
  return getAdminEmailSet().has(email.trim().toLowerCase());
}

export function resolveUserRole(email: string, dbRole: string | null | undefined): UserRole {
  const allowlist = getAdminEmailSet();
  if (allowlist.size > 0) {
    return allowlist.has(email.trim().toLowerCase()) ? "admin" : "user";
  }
  return dbRole === "admin" ? "admin" : "user";
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString("hex");
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`scrypt$${salt}$${derivedKey.toString("hex")}`);
    });
  });
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  return new Promise((resolve) => {
    const parts = stored.split("$");
    if (parts.length !== 3 || parts[0] !== "scrypt") {
      return resolve(false);
    }
    const [, salt, hashHex] = parts;
    const expected = Buffer.from(hashHex, "hex");
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
      if (err || derivedKey.length !== expected.length) {
        return resolve(false);
      }
      resolve(crypto.timingSafeEqual(derivedKey, expected));
    });
  });
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

export function getSessionTtlMs(): number {
  const days = Number(process.env.SESSION_TTL_DAYS || "30");
  return (Number.isFinite(days) && days > 0 ? days : 30) * 24 * 60 * 60 * 1000;
}

export function setSessionCookie(req: Request, res: Response, token: string, ttlMs: number): void {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(ttlMs / 1000)}`,
  ];
  if (process.env.NODE_ENV === "production" && isHttps) {
    attrs.push("Secure");
  }
  res.setHeader("Set-Cookie", attrs.join("; "));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (process.env.NODE_ENV === "production" && isHttps) {
    attrs.push("Secure");
  }
  res.setHeader("Set-Cookie", attrs.join("; "));
}

export async function createUserSession(db: DbAdapter, req: Request, res: Response, userId: string): Promise<void> {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const ttlMs = getSessionTtlMs();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  await db.run(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [tokenHash, userId, expiresAt.toISOString(), now.toISOString()]
  );
  setSessionCookie(req, res, token, ttlMs);
}

interface SessionUserRow {
  id: string;
  username: string;
  email: string;
  display_name: string;
  role: string;
  created_at: string;
  expires_at: string;
}

export function requireAuth(db: DbAdapter) {
  return async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE_NAME];
      if (!token) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }
      const tokenHash = hashToken(token);
      const row = await db.get<SessionUserRow>(
        `SELECT u.id, u.username, u.email, u.display_name, u.role, u.created_at, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
        [tokenHash]
      );
      if (!row) {
        res.status(401).json({ error: "Session expired or invalid" });
        return;
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await db.run("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
        clearSessionCookie(req, res);
        res.status(401).json({ error: "Session expired" });
        return;
      }
      req.user = {
        id: row.id,
        username: row.username,
        email: row.email,
        displayName: row.display_name,
        role: resolveUserRole(row.email, row.role),
        createdAt: row.created_at,
      };
      req.sessionTokenHash = tokenHash;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (req.user.role !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}
