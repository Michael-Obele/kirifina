# Kirifina server

Optional Bun server for accounts, sync and AI drafting. Bun only:
`Bun.serve` with its built-in routing, Better Auth (email + password),
Drizzle ORM on Postgres, Valibot validation with the shared schemas
from `packages/shared`. Rules live in [AGENTS.md](./AGENTS.md).

## Run (Docker Postgres, the Q4 default branch)

```sh
cd apps/server
docker compose up -d            # pinned postgres image, named volume kirifina_pgdata
export DATABASE_URL=postgres://kirifina:kirifina@127.0.0.1:5432/kirifina
export BETTER_AUTH_SECRET=<a-long-random-secret>   # name only here; set the value locally
export MODE=single              # or multi; see Modes below
bun run db:migrate              # applies drizzle/ migrations
bun run start                   # http://localhost:3000, GET /health
```

Compose defaults (`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`POSTGRES_PORT` env names) are local-development values for loopback
only. Override them in your shell or a gitignored `.env`. Copy
`.env.example` to `.env` for the variable names; never commit `.env`.

Config env names: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `PORT`
(default 3000), `MODE` (`single` or `multi`, default `single`).
Startup fails loudly naming any missing required variable and never
prints values. Better Auth itself also honours `BETTER_AUTH_URL` when
set; without it the origin is derived from the incoming request.
Browser and WebView clients always send `Origin` on POSTs, which the
auth cookie endpoints require.

## Modes (one schema, D11)

- `single`: setup creates the one owner account (first sign-up is
  open while no account exists); after that, sign-up returns a
  structured 403 `sign_up_closed`. Sign-in is unaffected.
- `multi`: sign-up stays open. Every record carries an owner id and
  every query is owner-scoped server-side in both modes.

## Endpoints in this foundation

| Route | Job |
| --- | --- |
| `GET /health` | DB ping plus applied schema version; 503 when the DB is down |
| `/api/auth/*` | Better Auth: sign-up, sign-in, sign-out, session, password reset (stub delivery, see below) |
| `GET /api/me` | The signed-in account (protected; structured 401 without a session) |

Sync push/pull, export and account deletion land in the next task on
top of the owner-scoped helpers in `src/db/records.ts`.

Password reset: the endpoint exists, but no mailer is configured yet,
so reset email is not delivered. The stub logs nothing (never the
reset URL or token). Wire real delivery before relying on resets.

## Schema and migrations

Drizzle schema in `src/db/schema.ts`: Better Auth tables (`user`,
`session`, `account`, `verification`) plus one table per sync entity
with `owner_id` (FK, cascade on account deletion) and a shared
server `record_sequence`. The validated client record is stored in
`payload`; meta columns mirror id/version/timestamps.

```sh
bun run db:generate   # drizzle-kit generate; review the SQL, then commit it
bun run db:migrate    # apply with drizzle-kit migrations (src/migrate.ts)
bun run typecheck
```

## Tests

`bun test` runs against a dedicated test database (`kirifina_test`,
created by the Compose init script on first volume start) and applies
migrations itself. `DATABASE_URL` / `BETTER_AUTH_SECRET` override the
local test defaults. If the named volume already existed before the
init script was added, create the test database once:

```sh
docker compose exec db psql -U kirifina -c "CREATE DATABASE kirifina_test;"
```

## Backup and restore (Q4 Docker Postgres branch)

```sh
# Backup (logical dump of the application database)
docker compose exec -T db pg_dump -U kirifina -d kirifina > /tmp/kirifina-backup.sql

# Restore into a fresh database and check it
docker compose exec -T db psql -U kirifina -c "CREATE DATABASE kirifina_restore_check;"
docker compose exec -T db psql -U kirifina -d kirifina_restore_check < /tmp/kirifina-backup.sql
docker compose exec -T db psql -U kirifina -d kirifina_restore_check -c "select count(*) from \"user\";"
docker compose exec -T db psql -U kirifina -c "DROP DATABASE kirifina_restore_check;"
```

Replace `kirifina` with your `POSTGRES_USER` / `POSTGRES_DB` values when
you override the Compose defaults. The Q4 verdict (Docker Postgres vs
embedded) is recorded at the M6 gate with this drill as evidence.

## Logging

Request logs are `METHOD PATH STATUS` lines only. Payloads, exercise
or health content, tokens and secrets are never logged.
