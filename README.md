<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
    <img alt="Kirifina — offline-first workout log and planner" src="docs/assets/banner.svg" width="920">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Michael-Obele/kirifina/actions/workflows/web.yml"><img alt="Web workflow status" src="https://github.com/Michael-Obele/kirifina/actions/workflows/web.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/Michael-Obele/kirifina/actions/workflows/android.yml"><img alt="Android workflow status" src="https://github.com/Michael-Obele/kirifina/actions/workflows/android.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/Michael-Obele/kirifina/actions/workflows/desktop.yml"><img alt="Desktop workflow status" src="https://github.com/Michael-Obele/kirifina/actions/workflows/desktop.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/Michael-Obele/kirifina/actions/workflows/server.yml"><img alt="Server workflow status" src="https://github.com/Michael-Obele/kirifina/actions/workflows/server.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/Michael-Obele/kirifina/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/Michael-Obele/kirifina"></a>
  <a href="https://michael-obele.github.io/kirifina/"><img alt="Web app, live" src="https://img.shields.io/badge/web%20app-live-22C55E"></a>
  <a href="NOTICE"><img alt="Licence: all rights reserved" src="https://img.shields.io/badge/licence-all%20rights%20reserved-slate"></a>
</p>

Kirifina is an offline-first workout log and planner. Log a workout on
your device with no connection and no account — the copy on the device
is the source of truth offline — then pick it up on the web, Android or
desktop from one static SvelteKit build. An optional Bun sync server
adds accounts and cross-device sync when you want them.

Public source, all rights reserved. It is not open source: see
[NOTICE](NOTICE).

**[Try the web app](https://michael-obele.github.io/kirifina/)** ·
**[Releases](https://github.com/Michael-Obele/kirifina/releases)** ·
**[Contributing](CONTRIBUTING.md)**

## Screenshots

| Choose exercises | In session |
| --- | --- |
| <img src="docs/assets/readme/choose-exercises.png" alt="Choose exercises screen: search by name or alias and filter by equipment, after picking muscles on the body map" width="300"> | <img src="docs/assets/readme/session-art.png" alt="Phone session view: bench press exercise art with frame controls above the set list" width="300"> |
| Matched to the muscles you picked on the body map. | Exercise art and the rest timer in view while you train. |

<p align="center">
  <img src="docs/assets/readme/workout-complete.png" alt="Desktop workout complete summary: duration, volume, sets done and records, saved on this device" width="680">
</p>

<p align="center"><em>Workout complete — saved on this device, online or off.</em></p>

## Features

- **Offline-first logging** — workouts save to the device copy straight
  away; logging never waits on the network.
- **Body-map picker** — tap muscles on the figure (or in the list) and
  the exercise picker matches them as primary or secondary muscles.
- **Rest timer** — per-session rest seconds with sound and vibration
  when the timer finishes.
- **Routines with progression and deload** — build routines day by day
  and let the plan progress (and deload) rather than retyping sets.
- **Progress dashboards** — volume, effort and muscle views over your
  logged history.
- **Body records, photos and journal** — measurements and notes kept
  alongside training.
- **12 calculators** — one-rep-max, RPE-to-load, plates per side, BMI,
  body fat, calories and more, under Tools.
- **Import, export and backup** — bring history in from other apps and
  take a ZIP backup out; see the in-app Data screens.
- **Optional sync server** — accounts and cross-device sync with the
  Bun server in `apps/server` (see [its README](apps/server/README.md)).
  The app works fully without it.
- **Optional AI drafting, off by default** — a consent-gated server
  endpoint can draft a routine plan. The manual routine builder works
  fully with it off.

## Download / try it

- **Web:** [michael-obele.github.io/kirifina](https://michael-obele.github.io/kirifina/)
  — the current build, no install.
- **Releases:** [github.com/Michael-Obele/kirifina/releases](https://github.com/Michael-Obele/kirifina/releases)
  carries the web zip, the signed Android APK and the desktop bundles
  for Windows, macOS and Linux.
- **Android:** sideload the signed APK from the release page. There is
  no Play Store listing yet.
- **Desktop:** bundles are unsigned (macOS builds are not notarised
  yet — see [Releases and versioning](#releases-and-versioning)).
  Updates are manual: replace the installer or package; no
  auto-updater ships.

## Quick start

Prerequisite: Bun (this repo uses Bun only — no npm, yarn or pnpm). From the repo root:

```sh
bun install
bun run dev     # web dev server on http://localhost:5173
```

Checks and the static build:

```sh
bun run check   # typecheck the web app
bun run build   # static build into apps/app/build
bun run licences:check
bun run version:check
```

Optional sync server (Docker Postgres, then migrations and start) —
full env names, modes and endpoints are in
[apps/server/README.md](apps/server/README.md):

```sh
cd apps/server
docker compose up -d
bun run db:migrate
bun run start   # http://localhost:3000, GET /health
```

## Architecture

Bun workspaces monorepo. One static build of the web client ships to
every platform; the server is optional.

| Path | What it is |
| --- | --- |
| `apps/app` | SvelteKit static SPA (Tailwind, shadcn-svelte). The same build runs on the web, in Android via Capacitor and on desktop via Tauri. |
| `apps/server` | Optional Bun server: accounts, sync and consent-gated AI drafting. |
| `packages/shared` | Valibot schemas, types and catalogue data shared by client and server. Every boundary — stored records, sync, imports, exports — validates against these schemas. |

Project facts (M0 decisions, 2026-12-10):

| Item | Choice |
| --- | --- |
| Name | **Kirifina** (renamed from the working name Inyo at Michael's request) |
| Copyright holder | Michael-Obele (see [NOTICE](NOTICE)) |
| Dev ports | Web dev server on 5173; Bun server on 3000 |
| Repomix capture | Slim regeneration; kept out of the product repo |

## Releases and versioning

Releases are release-please-owned. Conventional Commits on `main`
make `release-please.yml` open or update a release PR that bumps
every version site, updates `CHANGELOG.md` and
`.release-please-manifest.json`; merging it creates the `vX.Y.Z` tag
and GitHub Release. That tag push then runs the four build workflows
on the tagged commit and publishes their artifacts to the Release —
the web zip, the signed Android APK and the desktop bundles. Nothing
is built locally and uploaded by hand, and a normal release is never
hand-versioned or hand-tagged.

Versioning policy (owner, 2026-12-12): while the app is pre-1.0,
**every commit bumps the patch version, and only a breaking change
(`type!:`) bumps minor** (`bump-patch-for-minor-pre-major` +
`bump-minor-pre-major` in `release-please-config.json`). Reaching
1.0.0 later is a deliberate one-off `release-as`, not an accident of
accumulated features.

### Version: one source

Root `package.json` is the version source of truth (its `name`,
`kirifina`, is the release package name) and
`.release-please-manifest.json` records the last released version.
Release-please (manifest mode, `release-please-config.json`) bumps
the root and mirrors the value into `apps/app/package.json`,
`apps/server/package.json`, `packages/shared/package.json`,
`apps/app/src-tauri/tauri.conf.json` (`$.version`),
`apps/app/src-tauri/Cargo.toml` (`$.package.version`), Android
`versionName` in `apps/app/android/app/build.gradle`, and
`APP_VERSION` in `apps/app/src/lib/licences/licence-data.generated.ts`
(the licence generator emits the latter, so regeneration keeps it).
Android `versionCode` is a separate monotonic integer release-please
does not touch — increment it on the release PR branch before
merging. Check for drift with `bun run version:check`.

### Publishing a release

Check the release PR (bumped version in every site above,
`CHANGELOG.md` entry, `bun run version:check` green — the web
workflow's path filters include the mirrored files and the
release-please configs, so the check runs on the release PR), then
merge it with owner approval. Merging makes release-please create
the tag and the GitHub Release.

Owner step (once): create a fine-grained personal access token with
**Contents: read and write** and **Pull requests: read and write**
for this repository and store it as the repository secret
`RELEASE_PLEASE_TOKEN` (referenced by name in `release-please.yml`;
never commit its value). It must be a PAT, not the default
`GITHUB_TOKEN`: releases and PRs made with `GITHUB_TOKEN` do not
trigger other workflows, so without the PAT neither the release PR
checks nor the tag publish jobs would run. Also allow GitHub Actions
to create and approve pull requests (Settings > Actions > General)
if that setting is off.

The tag push runs the build workflows on that exact commit (GitHub
does not evaluate path filters for tag pushes, so the tag always
builds). Each build first verifies the tag matches the root
`package.json` version and that `bun run version:check` passes; a
mismatch fails the build and nothing is published for that workflow.
When the builds succeed, each workflow's publish job — the only jobs
with `contents: write` — creates the GitHub Release for the tag if
needed (with generated notes) and uploads its CI-built assets with
`--clobber`, so re-running a workflow replaces its assets instead of
duplicating them. Branch pushes and pull requests never publish.

Tag environment note: the tag push runs the signed Android build in
the protected `release` GitHub Environment, which must allow
deployment from `v*` tag refs (and `main`). While the tag rule is
missing or a required review is pending, the signed build — and
therefore Android publishing — does not run, even though
release-please created the tag and Release.

### CI workflows

Four standalone workflows live in `.github/workflows`, each triggered
on push and pull request with path filters naming only the folders it
builds plus its own workflow file. Push also triggers on `v*` tags
(and only those tags). No workflow needs another; every workflow runs
with `contents: read` by default — only the tag publish jobs and
`release-please.yml` carry `contents: write` — and the Bun package
cache is keyed on `bun.lock`. A red workflow blocks only its own gate
(and its own release asset).

| File | Triggers on | Does | Artifact |
| --- | --- | --- | --- |
| `web.yml` | `apps/app`, `packages/shared`, `v*` tag | Install, licence check, typecheck, static build; on a tag, publish `kirifina-vX.Y.Z-web.zip` | `web-static` |
| `android.yml` | `apps/app` (including generated `apps/app/android`), `packages/shared`, `v*` tag | Install, static build, `cap sync`, Gradle build; signed APK on `main` or a tag, published to the Release on a tag | `android-apk` |
| `desktop.yml` | `apps/app` (including generated `apps/app/src-tauri`), `packages/shared`, `v*` tag | Tauri build on Windows, macOS and Linux (matrix, fail-fast false); the only workflow with a Cargo cache; on a tag, publish the bundle files | `desktop-windows`, `desktop-macos`, `desktop-linux` |
| `server.yml` | `apps/server`, `packages/shared`, `v*` tag | Install, typecheck, server tests against an ephemeral Postgres service; on a tag, tests only | None |
| `release-please.yml` | Push to `main` | Opens/updates the release PR from Conventional Commits; merging it creates the tag and Release | None |

Notes per workflow:

- **Android:** debug APKs build on pull requests and non-main branch
  pushes with no secrets. A signed release APK builds on a push to
  `main` or a tag push inside the protected `release` environment,
  and on a tag a separate publish job (no signing secrets,
  `contents: write` only there) uploads it as
  `kirifina-vX.Y.Z-android.apk`. Before the first release run, the
  owner creates that environment (deployment branches/tags must
  allow `main` and the `v*` tag pattern, plus any required reviewers
  as the owner chooses) and adds these repository secrets by name:
  `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`,
  `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_PASSWORD`. The signing
  config in `apps/app/android/app/build.gradle` reads those names
  from the environment, never values from git; the release job
  decodes the keystore to a runner-temp file named by
  `ANDROID_KEYSTORE_FILE` and runs `:app:assembleRelease`. Until the
  secrets exist, the release job fails fast naming the missing
  secret.
- **Desktop:** bundles are unsigned. macOS signing and notarisation
  need the owner's paid Apple certificate (risk R4), so macOS builds
  stay marked unmeasured until it exists. On a tag, the release job
  downloads the three `desktop-*` artifacts and uploads the bundle
  files (`.msi`, `.exe`, `.dmg`, `.deb`, `.rpm`, `.AppImage`, macOS
  `.app.tar.gz` and the pacman `.tar.gz`) to the Release;
  intermediates inside `.app`/`AppDir` are not published. No signing
  secrets are required.
- **Server:** no container image job. `apps/server/docker-compose.yml`
  is for local development and tests; there is no server Dockerfile,
  and a server image is built only if one ships. A tag push runs the
  tests on the tagged commit and publishes nothing. `DATABASE_URL`
  and `BETTER_AUTH_SECRET` are deployment environment names only and
  are never workflow secrets or values; the test run uses an
  ephemeral Postgres service created by the workflow itself.

Validate the workflow files locally before pushing (nothing here
triggers a run by itself):

```sh
actionlint .github/workflows/*.yml
```

### Building each target

**Web.** `bun run build` writes the static site to `apps/app/build`.
Deploy that folder to any static host over HTTPS with a SPA fallback
rewrite: unmatched routes serve `index.html`, real files serve
directly — for example nginx `try_files $uri $uri/ /index.html;` or a
Netlify `_redirects` line `/* /index.html 200`. `web.yml` uploads the
same folder as the `web-static` artifact, and on a tag publishes
`kirifina-vX.Y.Z-web.zip` of that (canonical, no-`BASE_PATH`) build.

**Android (debug, no secrets):**

```sh
cd apps/app
bun run build
bunx cap sync android
cd android
./gradlew :app:assembleDebug
```

Output: `apps/app/android/app/build/outputs/apk/debug/app-debug.apk`.
Debug builds only may use plain HTTP to a loopback server for a local
sync drill (`adb reverse tcp:3100 tcp:3100`, server address
`http://localhost:3100` in the app); release builds stay HTTPS-only
with no cleartext traffic. For a signed release build the owner
creates the upload keystore with `keytool` on their own machine,
outside git and backed up by the owner — this repo never creates or
stores one — then sets `ANDROID_KEYSTORE_FILE` (or
`ANDROID_KEYSTORE_BASE64`) plus the other three secret names in the
environment and runs `./gradlew :app:assembleRelease`. Without all
four, the release build stays unsigned.

**Desktop (Linux locally; Windows and macOS build in CI):**

```sh
cd apps/app
bunx tauri build
```

Linux prerequisites are the WebKitGTK 4.1, ayatana-appindicator,
librsvg, patchelf, libssl, libdbus and libxdo dev packages named in
`desktop.yml`. Bundles land in
`apps/app/src-tauri/target/release/bundle/`. All desktop builds are
unsigned; updates are manual (replace the installer or package).

### Release checklist

1. Let release-please propose the bump — its release PR bumps the
   root `package.json`, mirrors it everywhere listed above and
   updates `CHANGELOG.md`. Add the Android `versionCode` increment
   as a commit on the release PR branch, then run
   `bun run version:check`.
2. `bun install`, `bun run check`, then `bun run build`; serve
   `apps/app/build` locally and confirm an unmatched deep route
   returns the app shell (fallback works). These are local checks
   only — release artifacts are built by CI from the tagged commit.
3. `actionlint .github/workflows/*.yml`, then check `git status`:
   no keystore, certificate, env file or built artifact is staged.
4. With owner approval, merge the release PR. Release-please then
   tags `vX.Y.Z` (exactly the bumped version) and creates the GitHub
   Release; never hand-tag, and never push several release tags at
   once.
5. Watch the four workflows on the tag: web, Android and desktop
   build and publish their assets; the server runs tests only. A
   version mismatch fails publish jobs before anything is uploaded
   for that workflow; the signed Android job fails fast naming any
   missing signing secret; macOS stays unsigned until the owner's
   Apple certificate exists. Rerun a failed workflow (same tag and
   commit) to publish its missing asset once the cause is fixed.
6. Confirm the release lists the web zip, the signed APK (when the
   `release` environment secrets are present) and every desktop
   bundle, then record artifact names, sizes and any unmeasured
   target in `docs/evidence/`.

## Contributing

Issues and discussions are welcome; external pull requests are by
invitation only until contributor terms exist. Before proposing a
change, open an issue with the problem, the expected behaviour and
the platform (web, Android, desktop or server), and do not describe
this project as open source. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Kirifina code is copyright 2026 Michael-Obele and all rights
reserved. This repository is publicly readable, but no licence is
granted: no permission to use, copy, modify, merge, publish,
distribute, sublicense or sell this software follows from its public
availability. See [NOTICE](NOTICE).

Exercise art, fonts and icons are third-party works under their own
licences:

- Exercise art: CC BY-SA 4.0 — Workout Guide artwork by Bryl Lim and
  Everkinetic pose artwork by Greg Priday, with attribution in the
  in-app Licences screen (More > About > Licences).
- Fonts: Barlow and Barlow Condensed under the SIL Open Font License
  (OFL) 1.1.
- Icons: Lucide under the ISC licence. Body-map polygon data: MIT
  (Plexa).
- The generated inventory of every package and shipped asset is
  [docs/licences/inventory.json](docs/licences/inventory.json),
  explained in [docs/licences/README.md](docs/licences/README.md)
  and checked with `bun run licences:check`.

The Kirifina mark is original work, all rights reserved like the
code. It carries no separate licence.