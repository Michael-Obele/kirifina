import { migrate } from "drizzle-orm/postgres-js/migrator";
import { join } from "node:path";
import { loadConfig } from "./config.ts";
import { createDb } from "./db/client.ts";

const config = loadConfig();
const { db, close } = createDb(config.databaseUrl);
try {
  await migrate(db, { migrationsFolder: join(import.meta.dir, "../drizzle") });
  console.log("migrations applied");
} finally {
  await close();
}
