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
export NODE_ENV=development     # local only: allows the default trusted origins below
export TRUSTED_ORIGINS=https://your-web-origin.example  # required unless NODE_ENV is development or test
bun run db:migrate              # applies drizzle/ migrations
bun run start                   # http://localhost:3000, GET /health
```

Compose defaults (`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`POSTGRES_PORT` env names) are local-development values for loopback
only. Override them in your shell or a gitignored `.env`. Copy
`.env.example` to `.env` for the variable names; never commit `.env`.

Config env names: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `PORT`
(default 3000), `MODE` (`single` or `multi`, default `single`),
`TRUSTED_ORIGINS` (see CORS below), and `BETTER_AUTH_URL` (the public
server origin, optional).
Startup fails loudly naming any missing required variable and never
prints values. Without `BETTER_AUTH_URL` the auth origin is derived
from the incoming request; when it is set, its origin is always
trusted by Better Auth in addition to `TRUSTED_ORIGINS`.
Browser and WebView clients always send `Origin` on POSTs, which the
auth cookie endpoints require.

## Deploy on Fly.io

Optional hosted path; the Docker Postgres above stays the local
default. The Fly config is the root `fly.toml` (app
`kirifina-server`), and the image is `apps/server/Dockerfile` built
with the repo root as the Docker context, so the Bun workspace
install (server plus `packages/shared`) works. Deploy from the repo
root only, so the context stays the root:

```sh
flyctl deploy --config fly.toml
```

Local image check with no Fly account needed:

```sh
docker build -f apps/server/Dockerfile .
```

### Owner setup (one time; values never committed)

1. Create the app. The name must be free on Fly.io; if
   `kirifina-server` is taken, pick a free name and change `app =`
   in `fly.toml` to match before deploying.

   ```sh
   flyctl apps create kirifina-server
   ```

   The first deploy lands in the organisation default region unless
   you pass `--primary-region <region>` to `flyctl deploy`. Put the
   database (step 2) in the same region.

2. Provision Postgres separately (for example Fly Postgres, or any
   hosted Postgres the machines can reach). This config runs only
   the server machine; it provisions no database and no volume.
   The connection string goes in the `DATABASE_URL` secret below,
   in your shell only.

3. Set the secrets by name before the first deploy. The deploy runs
   migrations through the release command (see below), and startup
   config requires these names, so the first deploy fails closed
   without them:

   ```sh
   flyctl secrets set --stage --config fly.toml DATABASE_URL=<connection-string> BETTER_AUTH_SECRET=<long-random-secret> TRUSTED_ORIGINS=https://your-web-origin.example
   ```

   `NODE_ENV=production`, `MODE=multi` and `PORT=8080` are already
   in `fly.toml` (`[env]`), and the HTTP service forwards to
   internal port 8080. For optional AI drafts, add the `AI_*`
   secret names the same way (names only here; see AI drafts above).

4. Run the first deploy from the repo root (above). After it
   succeeds, set `BETTER_AUTH_URL` to the public origin (the app's
   `fly.dev` hostname; match the name from step 1 if you renamed):

   ```sh
   flyctl secrets set --config fly.toml BETTER_AUTH_URL=https://kirifina-server.fly.dev
   ```

   Without it, Better Auth derives the origin from the incoming
   request and logs a warning that callbacks and redirects may not
   work correctly.

5. For CI deploys, add a `FLY_API_TOKEN` repository secret (a Fly
   deploy token for this app/org). A `v*` tag push then runs the
   test job first and, on the same commit, the deploy job
   (`flyctl deploy . --config fly.toml --remote-only`). Branch and
   PR runs never deploy.

### Migrations, rollback, scale to zero

- **Migrations**: `[deploy] release_command` runs
  `bun run src/migrate.ts` once before new machines replace the
  old ones. A non-zero exit stops the deploy and the old version
  keeps serving. Code rollback does not undo applied migrations;
  applied migrations are never hand-edited (see Schema above).
- **Rollback**: find the previous release image with
  `flyctl releases --config fly.toml --image`, then redeploy it
  with `flyctl deploy --config fly.toml --image <previous-image>`.
- **Scale to zero**: `auto_stop_machines = "stop"` with
  `min_machines_running = 0` stops idle machines to save cost. The
  first request after idle pays a cold start (machine boot, Bun
  startup, DB check), so expect extra seconds on that request. Set
  `min_machines_running = 1` in `fly.toml` if that latency matters
  more than the idle cost.
- **Health**: Fly checks `GET /health` (200 with the applied
  schema version and migration count; 503 when the DB is down).

## Android local drill (debug build, loopback HTTP)

Production clients must use HTTPS: the client rejects plain HTTP to
any non-loopback host, and release Android builds permit no cleartext
traffic. For an emulator drill against this server, use a debug
Android build (see `apps/app/README.md`), start this server on port
3100, run `adb reverse tcp:3100 tcp:3100`, then set the server
address in the app to `http://localhost:3100`. The debug build allows
that loopback cleartext and mixed-content fetch only; nothing about
the release build or this server's TLS posture changes, and a real
deployment still sits behind HTTPS. In development and test only,
the server also sends session cookies as `SameSite=None; Secure`
(`devCrossSiteCookies` in `src/config.ts`), because the WebView will
not store or send the default `SameSite=Lax` cookie on the
cross-origin fetch from `https://localhost` to the loopback server.
Production keeps the default Lax cookies.

## CORS and trusted origins

The static web client, the Capacitor shell, and the Tauri shell run
on different origins than the server, so the server answers CORS
preflights and sets credentialed CORS headers on API responses
(including the `/health` probe):

- `TRUSTED_ORIGINS` is the comma-separated allowlist, for example
  `TRUSTED_ORIGINS=https://your-web-origin.example` (names only here;
  set real values in your shell or gitignored `.env`). When it is
  unset, startup fails closed unless `NODE_ENV` is explicitly
  `development` or `test`; in those environments the default dev
  and shell origins apply:
  `http://localhost:5173` (web dev server), `https://localhost` and
  `capacitor://localhost` (Capacitor shell), and `http://localhost`
  (Tauri/loopback shell). Setting `TRUSTED_ORIGINS` replaces those
  defaults whole; add your production web origin and drop the dev
  origins you do not serve from.
- Responses echo the exact request origin with
  `Access-Control-Allow-Credentials: true` and `Vary: Origin`. There
  is no wildcard mode: credentialed responses must not use `*`, and
  a `*` entry in `TRUSTED_ORIGINS` is rejected at startup.
- Preflight (`OPTIONS` with `Access-Control-Request-Method`) from an
  allowed origin answers 204 with methods `GET, POST, DELETE,
  OPTIONS` and only the requested headers that are allowed
  (`content-type`, `authorization`). A preflight from a disallowed
  origin, or asking for a disallowed method or header, is a
  structured 403 (`cors_forbidden`) with no CORS headers.
- Actual requests from a disallowed origin get no CORS headers (the
  browser then blocks the page from reading the response). Auth
  mutations (`POST` etc. under `/api/auth/*`) from an untrusted
  `Origin` are rejected with a structured 403 `invalid_origin`
  before Better Auth runs, in every environment (Better Auth skips
  its own origin check under `NODE_ENV=test`). The same allowlist
  also wires Better Auth `trustedOrigins`, plus the
  `BETTER_AUTH_URL` origin when set (the server's own request origin
  counts as same-origin). Requests with no `Origin` header
  (non-browser clients) are unaffected.

## Modes (one schema, D11)

- `single`: setup creates the one owner account (first sign-up is
  open while no account exists); after that, sign-up returns a
  structured 403 `sign_up_closed`. Sign-in is unaffected.
- `multi`: sign-up stays open. Every record carries an owner id and
  every query is owner-scoped server-side in both modes.

## Endpoints

| Route | Job |
| --- | --- |
| `GET /health` | DB ping plus applied schema version; 503 when the DB is down |
| `/api/auth/*` | Better Auth: sign-up, sign-in, sign-out, session, password reset (stub delivery, see below) |
| `GET /api/me` | The signed-in account (protected; structured 401 without a session) |
| `POST /api/sync/push` | Validated outbox batch; per-record verdicts (see Sync below) |
| `GET /api/sync/pull?since=<sequence>` | Changes after the sequence, in sequence order, tombstones included |
| `GET /api/me/export` | Owner-scoped ZIP backup in the device backup shape |
| `DELETE /api/me` | Delete the account and cascade every server record; returns `{ "deleted": true }` |
| `GET /api/ai/consent` | Stored AI consent state for the signed-in account |
| `POST /api/ai/consent` | Grant or revoke AI consent (`{ "consented": bool }`); owner is the session |
| `POST /api/ai/draft-plan` | Optional AI draft behind stored consent; returns `{ "draft": … }` (see AI drafts below) |

### Sync semantics

- Owner comes from the session only; a client-supplied owner is
  rejected by the strict shared schemas. Every query is
  owner-scoped in both modes.
- Push runs the whole batch in one transaction, in batch order,
  stamped from the shared server sequence. A record id owned by
  another account (or already used by a different entity kind) is
  silently not accepted and never returned, so one account cannot
  learn about or touch another's records.
- Replaying an identical record (same version, same payload) is
  accepted again with the stored version/sequence and no write:
  a resent batch returns the same verdicts and never duplicates.
- A lower version is stale and rejected with the server record,
  however new its client timestamp claims to be. Equal versions
  with different payloads are divergent edits of one base and are
  also rejected with the server record, pointing the client at a
  rebase onto the server version as a new versioned write.
  Advancing versions win field-by-field last-write-wins by
  `updatedAt` (strictly newer wins; a tie keeps the server copy):
  fields present in the incoming record win, fields it omits keep
  the server value, and id/createdAt always keep the server copy.
  Tombstones follow the same rule: a newer tombstone wins, a
  newer edit over a tombstone resurrects it with the tombstone
  cleared.
- The push response carries `acceptedIds` plus `accepted`
  entries (`id`, `version`, `sequence`) for every accepted
  write, and `conflicts` with the server-winning record for
  every rejected write of the owner's own records.
- Pull returns each changed record once at its latest sequence,
  strictly increasing, plus `nextSequence` (the last change, or
  the requested `since` when nothing changed). Absent `since`
  means a full pull (0); a non-integer `since` is a structured
  400. Client timestamps are untrusted ordering hints only:
  sequence decides pull order and the version guard decides
  staleness, so a wrong phone clock cannot reorder history.
- Export excludes tombstones, exactly as the device backup holds
  the live copy; the manifest lists every entity file with its
  SHA-256 and byte size, and media is always empty (the server
  stores no binaries). Account deletion runs in one transaction
  and verifies, before committing, that no entity rows remain
  for the owner and the account row is gone.

Password reset: the endpoint exists, but no mailer is configured yet,
so reset email is not delivered. The stub logs nothing (never the
reset URL or token). Wire real delivery before relying on resets.

### AI drafts (optional, D13/Q5)

AI drafting is off by default and absent from every logging path; the
manual routine builder works fully with it off. One user action calls
`POST /api/ai/draft-plan`, which requires a session and server-stored
consent (`POST /api/ai/consent` with `{ "consented": true }` first;
`false` revokes). Consent is checked per account on the server before
any provider call, and no consent row means no call and no quota used.

- **Request** (shared `AIDraftPlanRequestSchema`, unknown fields
  rejected): goal, days per week (1-7), equipment and places,
  experience, constraints text, catalogue exercise ids, the inspected
  recent-training summary, and `approvedSummary`, which must match that
  summary exactly. Offered ids must already be catalogue ids.
- **Provider configuration is by env name only**: `AI_BASE_URL`,
  `AI_MODEL`, `AI_API_KEY`, plus operator controls `AI_TIMEOUT_MS`
  (default 30000), `AI_DAILY_LIMIT` (per-account daily cap, default
  10), and `AI_DISABLED=true` (the global kill switch). No model name
  or price exists in code, copy, or tests. Hosted mode uses the
  operator key; self-hosted mode may instead send a per-request
  `userApiKey`, which is used only for that call and is never stored,
  logged, or synced. Keys never sync between devices.
- **Wire protocol**: the server POSTs `{ model, messages }` to
  `{AI_BASE_URL}/chat/completions` (OpenAI-compatible chat
  completions) with the key as a bearer token, and reads
  `choices[0].message.content` as a JSON string. Operators point
  `AI_BASE_URL` at the base their provider documents for that shape.
- **Prompt**: built server-side from the validated inputs. Exercises
  appear as catalogue ids only — no exercise names are interpolated,
  so the prompt cannot carry free-text exercise inventions.
- **Output**: parsed as JSON and validated whole against the shared
  `AIDraftSchema`. It is rejected whole (plain retry error, never a
  partial save, never a silent repair) when the JSON or shape is
  invalid, when the day count differs from `daysPerWeek`, or when any
  exercise id was not among the offered catalogue ids. A valid draft
  is returned as `{ "draft": … }` and is not saved server-side; the
  client previews, edits, and saves it as a normal routine.
- **Quota**: one slot per account per UTC day is reserved atomically
  in `ai_daily_usage` before the provider call, so concurrent requests
  cannot exceed `AI_DAILY_LIMIT` and failed provider attempts also
  count. Usage and consent rows are owner-scoped, cascade on account
  deletion, and one account cannot spend another's quota.
- **Errors** (structured `{ error: { code, message } }`):
  `ai_consent_required` (403), `ai_disabled` (503),
  `ai_not_configured` (503), `ai_rate_limited` (429), `ai_refused`
  (422, provider refusal), `ai_timeout` (504), `ai_provider_error`
  (502, provider HTTP/network failure), and `ai_invalid_output` (502,
  malformed or schema/catalogue-invalid draft). Provider bodies are
  never echoed to the client.
- **Logging**: AI payloads, keys, and drafts never enter log lines;
  request logs stay `METHOD PATH STATUS` only.

The test suite exercises this route against a fake provider (injected
fetch with sentinel config values). The live provider path is
unmeasured until an operator configures a real `AI_BASE_URL` /
`AI_MODEL` / `AI_API_KEY` and runs a draft against it.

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
