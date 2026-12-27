import { loadLocalEnv } from "../server/env.ts";

loadLocalEnv();

import { createDatabase } from "../server/db.ts";

async function main() {
  const args = process.argv.slice(2);
  const revoke = args.includes("--revoke");
  const identifier = args.find((a) => !a.startsWith("--"))?.trim().toLowerCase();

  if (!identifier) {
    console.error("Usage: npm run admin:grant -- <email-or-username> [--revoke]");
    process.exit(1);
  }

  const db = await createDatabase();
  try {
    const user = await db.get<{ id: string; username: string; email: string; role: string }>(
      "SELECT id, username, email, role FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?",
      [identifier, identifier]
    );
    if (!user) {
      console.error(`No user found matching "${identifier}".`);
      process.exit(1);
    }

    const nextRole = revoke ? "user" : "admin";
    await db.run("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [
      nextRole,
      new Date().toISOString(),
      user.id,
    ]);
    console.log(
      `${revoke ? "Revoked" : "Granted"} admin access for ${user.username} (${user.email}) -> role="${nextRole}" (${db.dialect})`
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error("Failed to update admin role:", err);
  process.exit(1);
});
