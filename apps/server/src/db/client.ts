import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema } from "./schema.ts";

export type Db = ReturnType<typeof createDb>["db"];

/** postgres.js driver: talks TCP Postgres, so the same code runs against
 * the local Docker Postgres and a hosted Postgres (Neon) endpoint. */
export function createDb(databaseUrl: string) {
  const client = postgres(databaseUrl, { max: 10 });
  const db = drizzle(client, { schema });
  return {
    db,
    client,
    close: () => client.end(),
  };
}
