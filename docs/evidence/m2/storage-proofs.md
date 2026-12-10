# M2 storage proofs

Recorded 2026-12-10. Storage feature commit: `5193886` (M2-T3).

## Browser (Chromium)

Reported by the M2-T3 implementer (playwright-core with a persistent profile,
build served on :4187):

| Step | Title / console |
| --- | --- |
| First load | `proof:1` |
| Reload | `proof:2` |
| Reload | `proof:3` |
| Full browser restart (new process, same profile) | `proof:4` |
| Reload | `proof:5` |

Body text matched the titles and the console showed
`[storage-proof] count=1` through `count=5`.

Provenance: implemented and observed by the subagent, not re-run by the
coordinator.

## Android WebView (measured by coordinator)

Emulator `ikoro`, API 36, debug APK from `./gradlew assembleDebug`, installed with
`adb install -r`. The proof route was reached by a temporary root redirect in
`apps/web/src/routes/+page.svelte` (reverted immediately after; not committed).
Each line is a `adb shell am force-stop` followed by a fresh launch:

```
relaunch 1: [storage-proof] count=5
relaunch 2: [storage-proof] count=6
relaunch 3: [storage-proof] count=7
```

Source: `adb logcat -s Capacitor/Console`. The count never reset, so the WebView
IndexedDB survives process death and relaunch. Screenshot:
`docs/evidence/m2/android-storage-proof.png`.

## Tauri desktop persistence spike (D8)

Method: run the desktop app repeatedly against the dev server
(`GDK_BACKEND=x11 DISPLAY=:0`), then read the WebKitGTK profile directly at
`~/.local/share/com.michaelobele.kirifina/databases/indexeddb/v1/http_localhost_5173/<hash>/IndexedDB.sqlite3`.

Measurements:

- `ObjectStoreInfo` lists all 13 stores: the 12 sync stores plus `proofMarkers`.
- After repeated launches, the `proofMarkers` object store held **4 rows**
  (exact count via sqlite3 with the `IDBKEY` collation registered).
- The row count never reset to zero across relaunches.

**Verdict: KEEP WEB STORAGE** (the D8 default). No eviction or loss was observed
across desktop relaunches, so the SQL-plugin branch is not taken.

Unmeasured: persistence across an app *update*. The data lives in
`~/.local/share/com.michaelobele.kirifina`, outside the app bundle, so an update
is expected to keep it, but that is inferred, not measured. Next action: repeat
the marker count check after the first packaged desktop build in M9.

## Known limitation

The Tauri window cannot be pixel-captured in this Wayland session (WebKitGTK
renders through a composited surface), so the desktop proof is read from the
on-disk IndexedDB instead of a screenshot.
