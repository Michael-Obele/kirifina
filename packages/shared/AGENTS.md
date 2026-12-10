# Kirifina shared — agent rules

Applies to `packages/shared/` (`@kirifina/shared`); root `AGENTS.md`
still applies.

## Single source of truth

- Valibot schemas and their types here are the single source of truth for
  client and server shapes. Define each shape once, here; `apps/web` and
  `apps/server` import it and never redefine or copy it.
- Schemas reject unknown fields unless the plan specifies otherwise.
- A schema change updates every consumer in the same task.

## Exports and dependencies

- Export everything through `src/index.ts` (the package entry `.` points
  there). Add the module, then re-export it from `src/index.ts`;
  consumers import the package root, not deep `src/` paths.
- Zero runtime dependencies: keep `dependencies` empty in `package.json`.
  Do not add a runtime package without an owner/coordinator decision.

## Scope limits

- Keep this package platform-neutral: schemas, types, and plain data only.
  No Svelte, DOM, server, database, or environment access.
- Add catalogue data and the art manifest only when the plan specifies
  them (`plan/data-catalog.md` and its milestone gate). Never invent
  catalogue entries, art files, or licences; unlisted art fails the gate.