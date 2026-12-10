# Kirifina — agent rules

Kirifina is an offline-first workout log and planner. Read `plan/README.md`
and `plan/architecture.md` before non-trivial work; use `plan/ux.md`,
`plan/decisions.md`, and `plan/milestones.md` for design, rationale, and gates.

## Identity and layout

- Public repository with all-rights-reserved code (see `NOTICE`). Never
  describe Kirifina as open source.
- `plan/` is a local, gitignored snapshot and `.nonstop/` is build scratch:
  never commit either.
- Bun workspaces monorepo: `apps/web`, `apps/server`, `packages/shared`
  (see root `package.json`).
- Use Bun only: `bun install`, `bun run <script>`, `bunx <package>`.
  No npm, yarn, pnpm, or Node scripts.

## Cross-cutting rules

- Client code uses Svelte 5 runes; details in `apps/web/AGENTS.md`.
- Shared Valibot schemas validate every boundary: client-server JSON,
  stored records, imports, exports, and AI output. Never invent ad-hoc
  payload shapes on either side.
- Offline-first: the device copy is the source of truth offline; logging
  never waits on the network.
- Milestone gates need evidence, not claims: attach the command run, its
  result, and any measurements before calling a gate or milestone done.
- Owner approval required before any force-push, deploy, paid spend, or
  data deletion.
- Secrets by name only: reference names such as `DATABASE_URL`; never paste
  values into code, commits, logs, issues, or chat.
- Commits: subagents commit per task; the coordinator keeps the ledger.

## Package rules

- `apps/web/AGENTS.md`, `apps/server/AGENTS.md`, and
  `packages/shared/AGENTS.md` hold folder-specific rules only.
- Package files add specifics; they never loosen the hard limits above.