# Kirifina server — agent rules

Applies to `apps/server/`; root `AGENTS.md` still applies.

## Stack

- Bun only, served with `Bun.serve` and its built-in routing.
  Use Bun APIs and commands, not Node, Express, npm, or `npx`.
- Auth with Better Auth; data access with Drizzle ORM. One schema serves
  both single-account and multi-account modes (mode is configuration).
- Port: `PORT` environment variable, default 3000.

## Validation and ownership — every request

- Validate every request body with the shared Valibot schemas from
  `packages/shared`. Reject invalid input whole; never store unvalidated
  or unknown fields.
- Enforce an owner check on every record query in both auth modes:
  scope by the authenticated owner id and never trust a client-supplied
  owner or record id.

## Logging and privacy

- Log routing and outcome only (method, path, status, error class).
- Never log exercise, health, or AI payloads, and never log secrets,
  tokens, or credentials.

## Database

- Make schema changes in Drizzle and generate migrations with
  `drizzle-kit`; review the generated migration before applying it.
- Never hand-edit an applied migration.

## Commands (in `apps/server/`, with Bun)

- `bun run dev`
- `bun run start`
- `bun test`