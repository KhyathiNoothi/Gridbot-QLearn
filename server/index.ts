import { loadLocalEnv } from "./env.ts";

loadLocalEnv();

import { createApp } from "./app.ts";
import { createDatabase } from "./db.ts";

const port = Number(process.env.PORT || 3001);

async function main() {
  const db = await createDatabase();
  const app = createApp(db);

  const server = app.listen(port, () => {
    console.log(`Gridbot web server listening on http://localhost:${port} (db: ${db.dialect})`);
  });

  const shutdown = async () => {
    server.close();
    await db.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start Gridbot server:", err);
  process.exit(1);
});
