import fs from "node:fs";
import path from "node:path";

/**
 * Load variables from gridbot-web/.env into process.env if the file exists.
 * Existing process.env values take precedence (safe for Render/Railway/Fly).
 */
export function loadLocalEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  if (typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}
