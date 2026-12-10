# M1 evidence — scaffold and shells

Recorded 2026-12-10. Commands were run from the repo root unless noted.

## Scaffold answers (sv create)

`bunx sv create apps/web --template minimal --types ts --add sveltekit-adapter=adapter:static --no-install`
produced SvelteKit 3.2 + Svelte 5.57 + Vite 8.3 + adapter-static 4.

## Verified

| Check | Command | Result |
| --- | --- | --- |
| Workspace install | `bun install` | exit 0 |
| Typecheck | `cd apps/web && bun run check` | 0 errors, 0 warnings |
| Static build | `cd apps/web && bun run build` | exit 0, wrote `build/index.html` |
| Web shell opens | Playwright MCP against `http://localhost:4173` | page renders; `docs/evidence/m1/web-shell.png` |
| Server health | `bun run src/index.ts` (apps/server) + `curl /health` | `{"status":"ok","service":"kirifina-server","version":"0.0.1"}` on port 3000 |
| Android build | `cd apps/web/android && ./gradlew assembleDebug` | exit 0, `app-debug.apk` (4.6 MB) |
| Android install/launch | `adb install -r` + `am start` | MainActivity focused; `docs/evidence/m1/android-shell.png` |

## Shells

- Android: emulator `ikoro`, API 36, `minSdkVersion` 26 (plan default).
- Tauri: desktop window proof pending the first Rust compile.
- Web: static build served by `vite preview` on port 4173 for the check;
  the dev server runs on the agreed port 5173.

## Notes / unmeasured

- The 32.6 MB Repomix capture was not regenerated in this milestone; it
  stays out of the product repo (M0 answer).
- Public push and the secret scan gate are owner steps; no remote exists yet.
- Android testing was on API 36 only; API 24/26 device evidence is unmeasured.
