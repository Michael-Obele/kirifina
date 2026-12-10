# Kirifina

Offline-first workout log and planner: one static SvelteKit client for web,
Android (Capacitor) and desktop (Tauri), with an optional Bun sync server.

Public source, all rights reserved.

## M0 decisions (2026-12-10)

| Item | Choice |
| --- | --- |
| Name | **Kirifina** (renamed from the working name Inyo at Michael's request) |
| Repomix capture | Slim regeneration; kept out of the product repo |
| Copyright holder | Michael-Obele |
| Dev port | 5173 for the web dev server; Bun server on 3000 |

## Layout

- `apps/web` - SvelteKit static client (Tailwind + shadcn-svelte planned)
- `apps/server` - Bun server (health route first; auth and sync at M6)
- `packages/shared` - Valibot schemas, types and catalogue data

## CI workflows

Four standalone GitHub workflows live in `.github/workflows` (D14).
Each triggers on push and pull request with path filters naming only
the folders it builds, plus its own workflow file. No workflow needs
another, every workflow runs with `contents: read` permissions, and
the Bun package cache is keyed on `bun.lock`. A red workflow blocks
only its own gate.

| File | Triggers on | Does | Artifact |
| --- | --- | --- | --- |
| `web.yml` | `apps/web`, `packages/shared` | Install, typecheck (`bun run check`), static build | `web-static` |
| `android.yml` | `apps/web` (including generated `apps/web/android`), `packages/shared` | Install, static build, `cap sync`, Gradle build | `android-apk` |
| `desktop.yml` | `apps/web` (including generated `apps/web/src-tauri`), `packages/shared` | Tauri build on Windows, macOS and Linux (matrix, fail-fast false); the only workflow with a Cargo cache | `desktop-windows`, `desktop-macos`, `desktop-linux` |
| `server.yml` | `apps/server`, `packages/shared` | Install, typecheck, server tests against an ephemeral Postgres service | None |

Notes per workflow:

- **Android:** debug APKs build on pull requests and non-main pushes
  with no secrets. A signed release APK builds only on a push to
  `main` inside the protected `release` GitHub Environment. Before
  the first release run, the owner creates that environment (deployment
  branches limited to `main`, required reviewers as the owner chooses)
  and adds these repository secrets by name: `ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD` and
  `ANDROID_KEY_PASSWORD`. The generated `app/build.gradle` has no
  signing config and generated trees are not hand-edited, so the
  release job applies signing from a temporary Gradle init script it
  writes on the runner. Until the secrets exist, the release job
  fails fast naming the missing secret.
- **Desktop:** bundles are unsigned. macOS signing and notarisation
  need the owner's paid Apple certificate (risk R4), so macOS builds
  stay marked unmeasured until it exists. No secrets are required.
- **Server:** no container image job. M6 shipped a Docker Postgres for
  local development and tests (`apps/server/docker-compose.yml`) but
  no server Dockerfile or image, and the plan builds a server image
  only if one ships. Add that job when a `Dockerfile` lands.
  `DATABASE_URL` and `BETTER_AUTH_SECRET` are deployment environment
  names only and are never workflow secrets or values; the test run
  uses an ephemeral Postgres service created by the workflow itself.

Validate the files locally before pushing (nothing here triggers a
run by itself):

```sh
actionlint .github/workflows/*.yml
```
