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
the folders it builds, plus its own workflow file. Push also triggers
on `v*` tags (and only those tags): path filters are not evaluated
for tag pushes, so a `v*` tag builds from the tagged commit regardless
of which paths that commit touched, while branch pushes still need
both a branch and a matching path. On a `v*` tag the build workflows
also publish their artifacts to the GitHub Release (see "Packaging and
releases" below); the server workflow only runs its tests. No workflow
needs another build workflow, every workflow runs with
`contents: read` permissions by default — only the tag publish jobs
carry `contents: write` — and the Bun package cache is keyed on
`bun.lock`. A red workflow blocks only its own gate (and its own
release asset).

| File | Triggers on | Does | Artifact |
| --- | --- | --- | --- |
| `web.yml` | `apps/web`, `packages/shared`, `v*` tag | Install, typecheck (`bun run check`), static build; on a `v*` tag, publish `kirifina-vX.Y.Z-web.zip` | `web-static` |
| `android.yml` | `apps/web` (including generated `apps/web/android`), `packages/shared`, `v*` tag | Install, static build, `cap sync`, Gradle build; signed APK on `main` or a `v*` tag, published to the Release on a tag | `android-apk` |
| `desktop.yml` | `apps/web` (including generated `apps/web/src-tauri`), `packages/shared`, `v*` tag | Tauri build on Windows, macOS and Linux (matrix, fail-fast false); the only workflow with a Cargo cache; on a `v*` tag, publish the bundle files to the Release | `desktop-windows`, `desktop-macos`, `desktop-linux` |
| `server.yml` | `apps/server`, `packages/shared`, `v*` tag | Install, typecheck, server tests against an ephemeral Postgres service; on a `v*` tag, tests only | None |

Notes per workflow:

- **Android:** debug APKs build on pull requests and non-main branch
  pushes with no secrets. A signed release APK builds on a push to
  `main` or a `v*` tag push inside the protected `release` GitHub
  Environment, and on a tag the separate publish job (no signing
  secrets, `contents: write` only there) uploads it to the GitHub
  Release as `kirifina-vX.Y.Z-android.apk`. Before the first release
  run, the owner creates that environment (its deployment
  branches/tags must allow `main` and the `v*` tag pattern, plus any
  required reviewers as the owner chooses) and adds these repository
  secrets by name: `ANDROID_KEYSTORE_BASE64`,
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
  stay marked unmeasured until it exists. On a `v*` tag the release
  job downloads the three `desktop-*` artifacts and uploads the
  bundle files (`.msi`, `.exe`, `.dmg`, `.deb`, `.rpm`,
  `.AppImage`, macOS `.app.tar.gz` and the pacman `.tar.gz`) to the
  GitHub Release; intermediates inside `.app`/`AppDir` are not
  published. No signing secrets are required (the publish job uses the
  workflow token with `contents: write`).
- **Server:** no container image job. M6 shipped a Docker Postgres for
  local development and tests (`apps/server/docker-compose.yml`) but
  no server Dockerfile or image, and the plan builds a server image
  only if one ships. Add that job when a `Dockerfile` lands. A `v*`
  tag push runs these tests on the tagged commit and publishes nothing.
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
Releases are CI-owned: bump the version (below), commit, then tag
`vX.Y.Z` and push that one tag. CI builds from the tagged commit on
the four workflows and publishes the artifacts to the GitHub Release
for the tag — the web zip, the signed Android APK and the desktop
bundles — with no local build uploaded by hand. A tag whose version
does not match the mirrored package versions fails its publish jobs
before anything is uploaded for that workflow. The workflows are
independent, so check every asset is present before announcing a
release; rerun a failed workflow (same tag and commit) to publish its
missing asset. The signed Android build still needs the protected
`release` environment secrets, and notarised macOS still needs the
owner's paid Apple certificate (risk R4); neither is supplied by git.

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

### Publishing a release

Releases are CI-owned: never build locally and upload assets by hand.
Bump the version (step 1 of the checklist below), commit, then:

```sh
git tag vX.Y.Z
git push origin vX.Y.Z
```

Pushing the `v*` tag runs the web, Android, desktop and server
workflows on that exact commit (GitHub does not evaluate path filters
for tag pushes, so the tag always builds). Each build first verifies
the tag matches the root `package.json` version and that
`bun run version:check` passes for every mirrored site; a mismatch
fails the builds and nothing is published. When the builds succeed,
each workflow's publish job — the only jobs with `contents: write` —
creates the GitHub Release for the tag if needed (with generated
notes) and uploads its CI-built assets with `--clobber`, so
re-running a workflow replaces its assets instead of duplicating
them:

- Web: `kirifina-<tag>-web.zip`, a zip of the static build.
- Android: `kirifina-<tag>-android.apk`, the signed release APK from
  the protected `release` environment. That environment must allow
  `v*` tags and hold the four signing secrets named above; while a
  required review is pending, or the tag rule is missing, the signed
  build — and therefore Android publishing — does not run.
- Desktop: the per-OS Tauri bundles from the matrix (Windows, macOS
  and Linux; unsigned, see below).
- Server: no asset. Its workflow only runs the tests on the tagged
  commit.

Branch pushes and pull requests never publish: they keep the
path-filtered builds above, and only a `v*` tag push reaches a
publish job.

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
`web-static` artifact, and on a `v*` tag its release job publishes
`kirifina-vX.Y.Z-web.zip` of that (canonical, no-`BASE_PATH`) build
to the GitHub Release. Redeploying replaces the build; there is no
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

Signed release: the owner creates the upload
keystore with `keytool` on their own machine, outside git and backed
up by the owner; this repo never creates or stores one. For CI, add
the four secrets by name to the protected `release` environment:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`; a push to
`main` or a `v*` tag push then builds the signed APK in that
environment (the environment must allow
`v*` tag refs), and on a tag the publish job uploads it to the
GitHub Release as `kirifina-vX.Y.Z-android.apk`. For a local release
build, set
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
`desktop-windows` and `desktop-macos` artifacts, and on a `v*` tag
the release job additionally uploads each OS's bundle files to the
GitHub Release. All desktop builds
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
   returns the app shell (fallback works). These are local checks
   only — release artifacts are built by CI from the tagged commit,
   never built locally and uploaded by hand.
3. `actionlint .github/workflows/*.yml`, then check `git status`:
   no keystore, certificate, env file or built artifact is staged.
4. With owner approval, tag the release commit `vX.Y.Z` (exactly the
   bumped version) and push only that tag, e.g.
   `git push origin vX.Y.Z`. Do not push several release tags at once.
5. Watch the four workflows on the tag: web, Android and desktop build
   and publish their assets to the GitHub Release (server runs tests
   only). A version mismatch fails the publish jobs before anything is
   uploaded for that workflow; the signed Android job fails fast
   naming any missing signing secret, and macOS stays unsigned until
   the owner's Apple certificate exists. Rerun a failed workflow to
   publish its asset once the cause is fixed.
6. Confirm the release lists the web zip, the signed APK (when the
   `release` environment secrets are present) and every desktop
   bundle, then record artifact names, sizes and any unmeasured
   target in `docs/evidence/`.

