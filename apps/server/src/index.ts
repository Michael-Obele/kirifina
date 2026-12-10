import { loadConfig } from "./config.ts";
import { createDb } from "./db/client.ts";
import { createAuth } from "./auth.ts";
import { createApp } from "./app.ts";

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err instanceof Error ? err.message : "Invalid configuration.");
  process.exit(1);
}

const { db } = createDb(config.databaseUrl);
const auth = createAuth(db, config);
const app = createApp({ config, db, auth });

const server = Bun.serve({
  port: config.port,
  fetch: app.fetch,
});

console.log("kirifina server listening on http://localhost:" + server.port);
