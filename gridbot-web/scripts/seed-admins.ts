import { loadLocalEnv } from "../server/env.ts";

loadLocalEnv();

import crypto from "node:crypto";
import { getAdminEmailSet, hashPassword } from "../server/auth.ts";
import { createDatabase } from "../server/db.ts";
import { createEmptyProgress } from "../shared/session.ts";

function deriveAdminUsername(email: string): string {
  const local = email
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 28);
  return local.length >= 2 ? local : `admin_${crypto.randomBytes(3).toString("hex")}`;
}

async function main() {
  const resetPassword = process.argv.includes("--reset-password");
  const emails = Array.from(getAdminEmailSet());
  const defaultPassword = process.env.ADMIN_DEFAULT_PASSWORD ?? "";

  if (emails.length === 0) {
    console.error("ADMIN_EMAILS is empty. Set it in .env before running admin:seed.");
    process.exit(1);
  }
  if (defaultPassword.length < 6) {
    console.error("ADMIN_DEFAULT_PASSWORD must be at least 6 characters (set in .env).");
    process.exit(1);
  }

  const db = await createDatabase();
  try {
    const now = new Date().toISOString();
    const passwordHash = await hashPassword(defaultPassword);

    // Ensure any account NOT in ADMIN_EMAILS has db role reset to 'user'
    const allAdmins = await db.query<{ id: string; email: string }>(
      "SELECT id, email FROM users WHERE role = 'admin'"
    );
    for (const row of allAdmins) {
      if (!emails.includes(row.email.trim().toLowerCase())) {
        await db.run("UPDATE users SET role = 'user', updated_at = ? WHERE id = ?", [now, row.id]);
        console.log(`Demoted non-allowlisted user: ${row.email}`);
      }
    }

    for (const email of emails) {
      const existing = await db.get<{ id: string; username: string; role: string }>(
        "SELECT id, username, role FROM users WHERE LOWER(email) = ?",
        [email]
      );

      if (existing) {
        if (resetPassword) {
          await db.run(
            "UPDATE users SET role = 'admin', password_hash = ?, updated_at = ? WHERE id = ?",
            [passwordHash, now, existing.id]
          );
          console.log(`Updated admin + reset password: ${email} (@${existing.username})`);
        } else {
          await db.run("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?", [
            now,
            existing.id,
          ]);
          console.log(`Ensured admin role (password kept): ${email} (@${existing.username})`);
        }
        continue;
      }

      let username = deriveAdminUsername(email);
      const taken = await db.get<{ id: string }>("SELECT id FROM users WHERE username = ?", [
        username,
      ]);
      if (taken) {
        username = `${username.slice(0, 24)}_${crypto.randomBytes(2).toString("hex")}`;
      }

      const userId = crypto.randomUUID();
      await db.run(
        `INSERT INTO users (id, username, email, display_name, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)`,
        [userId, username, email, username, passwordHash, now, now]
      );
      await db.run(
        `INSERT INTO user_progress (user_id, progress_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO NOTHING`,
        [userId, JSON.stringify(createEmptyProgress()), now]
      );
      console.log(`Created admin account: ${email} (@${username}) [${db.dialect}]`);
    }

    console.log(`Done. Strict allowlist active for ${emails.length} admin email(s) on ${db.dialect}.`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error("Failed to seed admin accounts:", err);
  process.exit(1);
});
