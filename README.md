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
  `ANDROID_KEY_PASSWORD`. The signing config lives in
  `apps/web/android/app/build.gradle` (the one documented hand-edit to
  the generated tree): it reads those names from the environment,
  never values from git. The release job decodes
  `ANDROID_KEYSTORE_BASE64` to a runner-temp file named by
  `ANDROID_KEYSTORE_FILE` and runs `:app:assembleRelease`. Until the
  secrets exist, the release job fails fast naming the missing secret.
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
## Packaging and releases

One static build, four distribution targets (see the platform plan).
Nothing in this section publishes or pushes anything by itself; the
signed Android and notarised macOS builds stay parked until the owner
supplies their signing material outside git.

### Version: one source

Root `package.json` is the version source of truth (currently
`0.1.0`). Each toolchain needs the value in its own file, so a bump
mirrors it into `apps/web/package.json`, `apps/server/package.json`,
`packages/shared/package.json`, `apps/web/src-tauri/tauri.conf.json`,
`apps/web/src-tauri/Cargo.toml` and Android's
`versionName` in `apps/web/android/app/build.gradle` (Android
`versionCode` is a separate monotonic integer: increment it on every
release upload). Check for drift with:

```sh
bun run version:check
```

### Web

```sh
bun run build
```

This writes the static site to `apps/web/build`. Deploy that folder
to any static host over HTTPS with a SPA fallback rewrite: unmatched
routes serve `index.html`, real files serve directly. Examples:
nginx `try_files $uri $uri/ /index.html;`, a Netlify `_redirects`
line `/* /index.html 200`, or the equivalent rewrites setting on
other hosts. The `web.yml` workflow uploads the same folder as the
`web-static` artifact. Redeploying replaces the build; there is no
updater to coordinate.

### Android

Debug (no secrets):

```sh
cd apps/web
bun run build
bunx cap sync android
cd android
./gradlew :app:assembleDebug
```

Output: `apps/web/android/app/build/outputs/apk/debug/app-debug.apk`.

Local sync drill: debug builds only may use plain HTTP to a loopback
server (`adb reverse tcp:3100 tcp:3100`, server address
`http://localhost:3100` in the app). The allowance is a `src/debug`
manifest overlay plus a `BuildConfig.DEBUG`-gated WebView setting;
release builds stay HTTPS-only with no cleartext traffic.

Signed release (parked human step): the owner creates the upload
keystore with `keytool` on their own machine, outside git and backed
up by the owner; this repo never creates or stores one. For CI, add
the four secrets by name to the protected `release` environment:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`; a push to
`main` then builds the signed APK. For a local release build, set
`ANDROID_KEYSTORE_FILE` to the keystore path (or
`ANDROID_KEYSTORE_BASE64`) plus the other three names in the
environment and run `./gradlew :app:assembleRelease`. Without all
four, the release build stays unsigned.

### Desktop

Linux (local prerequisites as in `desktop.yml`: WebKitGTK 4.1,
ayatana-appindicator, librsvg, patchelf, libssl, libdbus, libxdo dev
packages):

```sh
cd apps/web
bunx tauri build
```

Bundles land in `apps/web/src-tauri/target/release/bundle/` (deb, rpm
and AppImage per the generated config). Windows and macOS bundles
build only in CI: the `desktop.yml` matrix uploads
`desktop-windows` and `desktop-macos` artifacts. All desktop builds
are unsigned; macOS notarisation needs the owner's paid Apple
certificate (risk R4) and stays unmeasured until it exists. Updates
are manual (replace the installer or package), per the platform plan;
no auto-updater ships.

### Release checklist

1. Bump the version in root `package.json`, mirror it everywhere
   listed under "Version: one source", increment Android
   `versionCode`, and run `bun run version:check`.
2. `bun install`, `bun run check`, then `bun run build`; serve
   `apps/web/build` locally and confirm an unmatched deep route
   returns the app shell (fallback works).
3. Android: `bunx cap sync android` and `:app:assembleDebug`. Build
   the signed release only if the owner's keystore secrets are
   present in the protected `release` environment.
4. Desktop: `bunx tauri build` on Linux; confirm Windows and macOS
   artifacts from the `desktop.yml` run.
5. `actionlint .github/workflows/*.yml`, then check `git status`:
   no keystore, certificate, env file or built artifact is staged.
6. Tag or publish only with owner approval. Record artifact names,
   sizes and any unmeasured target in `docs/evidence/`.

