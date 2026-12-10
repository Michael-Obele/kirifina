import { defineConfig } from "drizzle-kit";

if (!process.env.DATABASE_URL?.trim()) {
  throw new Error("DATABASE_URL is not set; drizzle-kit needs it to generate and apply migrations");
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
