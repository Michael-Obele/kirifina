
# M5 acceptance evidence (Part A only)

Date: 2026-12-10. Branch: main, base commit bc9e42c (chore: gitignored folder for private import fixtures). This file is the Part A gate evidence for the M5 row in plan/milestones.md: "ZIP backup and restore round-trips a fixture account with zero record loss. CSV export opens clean in a spreadsheet. Each importer (Hevy, Strong, Lyfta, Liftosaur, JEFIT, StrongLifts, FitNotes) imports its fixture with a per-file report. Delete everything leaves an empty store with tombstones purged. Corrupt-store drill offers restore before fresh start."

Scope and status:

- Part A (this file): gate checks run, evidence below. No code changes were needed in apps/web; a temporary acceptance harness was run from a scratch copy and removed before commit, so the tree shows evidence files only. The permanent equivalents are the existing test files named per row.
- Part B (owner ask for real export files): not done by this dispatch, per instruction. The coordinator asks Michael once. Until then every adapter stays labelled unverified against a real export; the check in row 3 confirms that label in code and in the browser UI.
- Part C (forge review): not run by this dispatch, per instruction. The coordinator runs it and records the verdict.

## How each shell was measured

| Shell | What was actually run | How |
| --- | --- | --- |
| Browser | In-app Chromium against the existing Vite dev server on http://localhost:5173 (port already in use from earlier M5 work). Data page at /more/data. | Real UI clicks and fills for import confirm, backup download, delete dialog, restore confirm and corrupt-store recovery. File inputs were fed by assigning a File through DataTransfer and dispatching the same change event a picker fires, because the browser upload tool failed with "Upload staging directory is missing its ownership marker" (the same failure recorded in delete-recovery.md for M5-T2). The backup ZIP fed to restore was the exact file captured from the browser download, served back from a temporary static copy that was deleted afterwards. IndexedDB counts were read directly from the page. Console errors: only the pre-existing /favicon.ico 404. |
| Android | Emulator emulator-5554 (Android SDK built for x86_64), app com.michaelobele.kirifina. Current web build synced with bunx cap sync android and a debug APK built with gradle assembleDebug, installed with adb install -r (data preserved). | Real taps and swipes on the device (More, then Backup restore and export; download button; delete dialog with adb input text DELETE; recovery Start fresh). Screenshots by adb screencap. Raw IndexedDB counts read through WebView DevTools (adb forward to webview_devtools_remote), and seeding for the delete drill was done by inserting records into the WebView IndexedDB through DevTools, disclosed here; every delete, download and recovery action itself was a real tap. |
| Harness (Bun) | A scratch script importing the same modules the UI uses (backup, csv, fit, import registry, purge, recovery), run once and removed. | Deterministic fixture account and synthetic importer fixtures copied from the shapes in import.test.ts. Permanent equivalents: backup.test.ts, csv.test.ts, fit.test.ts, import.test.ts, purge.test.ts, recovery.test.ts, store-health.test.ts. |
| LibreOffice | soffice headless conversion in this environment. | See row 2 for exactly which spreadsheet check was run. |

Not measured in any shell here: Tauri desktop shells, a real spreadsheet application UI (Excel, Google Sheets, or a mobile app), the Android system file picker for restore or import, and server-connected delete (no server client exists in M5; the guard refuses and clears nothing, tested in purge.test.ts).

## Gate commands (apps/web, Bun)

~~~
bun run check   -> exit 0, "svelte-check found 0 errors and 0 warnings"
bun test        -> exit 0, 276 pass / 0 fail, 1179 expect() calls, 27 files
bun run build   -> exit 0, adapter-static wrote site to "build" (13.61s)
bunx cap sync android -> exit 0
./gradlew assembleDebug --offline (in apps/web/android) -> APK rebuilt, 17M, adb install -r -> Success
~~~

## Row 1: ZIP backup and restore round-trips a fixture account, zero record loss

Verdict: PASS in browser and harness. Android file-out NOT measured as working (see Android note below and Concerns).

Harness fixture account (one or two records per entity, 13 total), exported with createBackupZip at exportedAt 2026-12-10T08:00:00.000Z (ZIP 4415 bytes), decoded with decodeBackupZip, and compared:

| Entity | Before | After decode |
| --- | --- | --- |
| profiles | 1 | 1 |
| places | 1 | 1 |
| routines | 1 | 1 |
| routineDays | 1 | 1 |
| routineExercises | 1 | 1 |
| customExercises | 1 | 1 |
| workouts | 1 | 1 |
| sets | 2 | 2 |
| bodyRecords | 1 | 1 |
| photos | 1 | 1 |
| journalEntries | 1 | 1 |
| aiPlanDrafts | 1 | 1 |
| Total | 13 | 13 |

- Decoded snapshot deep-equals the fixture (backup_deep_equal: true). Manifest: format kirifina-backup, schemaVersion 1, includesMedia false, per-entity counts as above.
- Media round-trip: one JPEG attachment (id 00000000-0000-4000-8000-000000000020, bytes 255 216 255 224 1 2 3) restored byte-identical under attachments/00000000-0000-4000-8000-000000000020.jpg.
- applyRestore into an in-memory writer: totalWritten 13, totalFailed 0.
- Damage checks write nothing: tampering workouts.json (one character) rejects with "workouts.json failed its checksum check, so the backup may be damaged or changed. Nothing was restored." and writer writes = 0. Schema version 99 rejects with "This backup uses schema version 99, but this app reads version 1. Update the app, then try again. Nothing was restored."
- Permanent tests: backup.test.ts covers the same round-trip, media, empty snapshot, checksum, version, missing-file and schema-failure cases; all pass in the bun test run above.

Browser round-trip with a real downloaded file (acceptance-backup-downloaded.png, acceptance-after-delete.png):

1. Imported the synthetic Hevy fixture first (row 3): 2 workouts, 6 sets written; IndexedDB counts workouts 2, sets 6, all other stores 0.
2. Clicked Download backup (.zip). Page message: "Backup downloaded: 8 records. Keep the file somewhere safe. Restoring needs this exact file." The browser captured kirifina-backup-2026-12-10.zip (2777 bytes).
3. External check of that captured file with Python zipfile and hashlib: testzip() is None; entries are the 12 entity JSON files plus manifest.json; manifest exportedAt 2026-12-10T18:58:12.818Z, schemaVersion 1, includesMedia false, entities workouts 2 and sets 6 and 0 for the other ten; every manifest SHA-256 and byte size verified against the file contents (all checksums verified: True); workouts.json holds titles Leg Day and Push Day.
4. Deleted everything (row 4), then restored that exact ZIP through Restore from a backup: preview "8 records in this backup. No ids conflict with what is on this device.", confirm dialog "8 records will be written on this device.", afterwards IndexedDB counts workouts 2, sets 6, total 8, DB version 1. Zero loss against step 1.

Android note for this row: backup creation ran in the Android WebView and the screen said "Backup downloaded: 21 records" (acceptance-android-download.png), but no backup file was found on the device afterwards: /sdcard/Download/ still held only the pre-existing m4-photo.png, a find over /sdcard for kirifina files returned nothing, and the media downloads query returned no rows. The blob-download path therefore produced no file in the Android WebView in this build, and Android restore from a file was not measured. This is recorded as unmeasured, not as parity; see Concerns.

## Row 2: CSV export opens clean in a spreadsheet

Verdict: PASS for the file format. The spreadsheet check actually run is stated plainly below; no Excel, Google Sheets or mobile spreadsheet app was used.

- createCsvZip on the row 1 fixture produced 13 entries: README.txt plus one CSV per entity (ai-plan-drafts, body-records, custom-exercises, journal-entries, photos, places, profiles, routine-days, routine-exercises, routines, sets, workouts). README first lines state canonical metric units (kilograms, centimetres, seconds).
- Python csv parser (utf-8-sig) over sets.csv, workouts.csv, profiles.csv and routines.csv: every file starts with the UTF-8 BOM bytes EF BB BF, is rectangular (every row has the header width), and headers match the documented columns exactly. Sets header: id,version,createdAt,updatedAt,deletedAt,workoutId,exerciseId,order,setType,reps,loadKg,durationSec,rpe,rir,restSec,completed. Sample sets row parsed to loadKg 62.5 with empty duration cell and completed true; workouts sample parsed title "Push day" with its routine, day and place ids.
- Spreadsheet check actually run: LibreOffice Calc headless conversion, soffice --headless --convert-to xlsx, on sets.csv (6125 byte XLSX) and workouts.csv (5940 byte XLSX), both exit 0 and both are valid ZIP containers (testzip() None). That proves a real spreadsheet engine opens and rewrites the files; it does not prove Excel or Sheets by name.
- Permanent test csv.test.ts asserts every header, the exact sample row, JSON list cells, quoting of commas, quotes and newlines, and the ZIP contents. The Data page also shows the Sets header text in the UI (acceptance-import-report.png, CSV EXPORT section).
- Not individually measured: clicking Download CSV or Download all CSVs in the browser or on Android (the files above came from the same createCsvZip and entityToCsv functions those buttons call). On Android the same blob mechanism as row 1 produced no file for the ZIP backup, so Android CSV/FIT file-out is assumed unmeasured for the same reason; it was not tapped separately.

## Row 2b (data-catalog FIT export, supplementary): FIT parses back

Verdict: PASS in harness and permanent test. Browser and Android FIT download taps not measured.

- encodeWorkoutFit on the fixture workout (Push day, 2 completed bench-press sets) produced a 364 byte file whose bytes 8 to 11 are 2E 46 49 54 (".FIT").
- Parsed back strict with fit-file-parser: file_id type activity, product_name Kirifina; workout name Push day, num_valid_steps 2; steps "Bench Press set 1" (reps 8, exercise_weight 60) and "Bench Press set 2" (reps 8, exercise_weight 62.5); session total_elapsed_time 3600; 2 timer events.
- Permanent test fit.test.ts covers the same parse-back plus duration fallback, unfinished-workout refusal, newest-first ordering and the FIT CRC-16 value.

## Row 3: each importer imports its fixture with the standard per-file report

Verdict: PASS against synthetic fixtures for all seven required importers, plus the openGym CSV-mapping branch. Every adapter is unverified against a real export: .fixtures/ in this repo contains only README.md (placeholder names for hevy, strong, lyfta, liftosaur, jefit, stronglifts, fitnotes), and the harness scan for real fixture candidates returned an empty list []. No real export was faked. Each adapter below therefore stays labelled "Unverified against a real export" in the registry (verifiedAgainstRealExport false for all eight), in each report, and in the browser preview.

Harness results (auto-detection picked the expected adapter every time; context used the real catalogue, kg default, today 2026-12-10):

| Adapter | Detected as | Imported | Workouts | Sets | Custom exercises | Skipped (row: reason) |
| --- | --- | --- | --- | --- | --- | --- |
| Hevy (hevy) | hevy | 8 | 2 | 6 | 0 | 8: Start time "not a date" could not be read. 9: Distance-only row: Kirifina sets have no distance field, so this set was not imported. |
| Strong (strong) | strong | 5 | 1 | 4 | 0 | none. Note: no weight unit in file, plain Weight read as kilograms. |
| Lyfta (lyfta) | lyfta | 5 | 1 | 3 | 1 | none. Unknown exercise became custom exercise lever-leg-extension. |
| Liftosaur (liftosaur) | liftosaur | 4 | 1 | 3 | 0 | none. |
| JEFIT (jefit) | jefit | 8 | 2 | 6 | 0 | 10: Set "bad-token" for Barbell Squat is not in weight x reps form. Note: no weight unit, read as kilograms. |
| StrongLifts (stronglifts) | stronglifts | 10 | 2 | 8 | 0 | 2: Set 3 for Squat had 0 reps (skipped in StrongLifts), so it was left out. |
| FitNotes (fitnotes) | fitnotes | 6 | 2 | 3 | 1 | none. Android dd-mm-yyyy dates; Flat Dumbbell Bench Press became a custom exercise. |
| openGym (opengym, CSV mapping per decisions Q7) | opengym | 3 | 1 | 2 | 0 | none. Note records the CSV mapping branch. |

Specimens matched expectations too (for example Hevy Push Day 2025-03-28 with 2 exercises and 4 sets; StrongLifts Workout A and Workout B kept separate). Permanent test import.test.ts (in the bun test run above) covers per-adapter known-file results, deterministic ids, collision remap to new records instead of overwriting, custom-slug reuse, schema-failure skips, and the refused Liftosaur JSON backup; adapter shapes and the evidence that every fixture is synthetic are recorded in importers.md.

Browser end-to-end (Hevy synthetic fixture, acceptance-import-report.png):

- Preview read "workout_data.csv checked as Hevy: 2 workouts and 6 sets ready to review", source shown as "Hevy (unverified against a real export)" with the synthetic-file caveat, preview counts "2 workouts, 6 sets, 0 new custom exercises", "No ids conflict with what is on this device", "2 rows will be skipped (listed below)" with rows 8 and 9 and the same reasons as the table.
- Confirm dialog: "2 workouts and 6 sets from workout_data.csv will be written on this device as new records."
- Report after confirm: "Written: 2 workouts, 6 sets, 0 custom exercises." Direct IndexedDB counts afterwards: workouts 2, sets 6, everything else 0.

Android import: not measured (system file picker not driven; the browser upload workaround above was desktop-only). Status per adapter remains unverified against a real export until the owner supplies one real file per source.

## Row 4: delete everything leaves an empty store with tombstones purged

Verdict: PASS in browser and on Android, by UI taps, with raw store counts read afterwards.

Browser (acceptance-delete-dialog.png, acceptance-after-delete.png):

- After the row 1 import and backup, the danger zone read 8 records. Opening Delete everything focused "Keep my records" (Cancel) first, the Delete button stayed disabled until DELETE was typed, and the dialog named tombstones and rest-timer settings as included.
- After confirming: page showed "0 records in total" and "Everything on this device was deleted. The empty store is open and shows the first-run screens." Direct IndexedDB counts: all 13 stores (aiPlanDrafts, bodyRecords, customExercises, journalEntries, photos, places, profiles, proofMarkers, routineDays, routineExercises, routines, sets, workouts) at 0, media store blobs at 0, rest-timer localStorage keys [], DB version 1.
- Tombstone purge specifically: harness deleteEverything over fake stores holding a live workout, a tombstone workout (deletedAt set), a set and a proof marker cleared every store to 0 rows, removed 2 kirifina:rest keys, left an unrelated localStorage-style key untouched, and reported clearedStores [workouts, sets, proofMarkers], mediaCleared true. purge.test.ts asserts the same hard clear including tombstones, and that server-connected mode refuses and clears nothing (the M6 push-then-purge branch is not implemented in M5, by design in purge.ts).
- Note on the browser account used here: it held no tombstone rows at delete time (the imported records were all live), so the tombstone half of this row rests on the harness and permanent test evidence above, plus the Android run below where a tombstone was seeded and counted raw.

Android (acceptance-android-data-counts.png, acceptance-android-delete-dialog.png, acceptance-android-after-delete.png, acceptance-android-empty-relaunch.png):

- Before: raw WebView counts were profiles 1, workouts 8, sets 11, bodyRecords 1, journalEntries 1, media blobs 1, all other stores 0, DB versions 1 (kirifina and kirifina-media). The seeded tombstone set is the 11th set: the UI counted Sets 10 and "21 records in total", excluding that tombstone, and also showed "1 saved record failed its check on this device and is left out of backups, CSV and FIT exports" for a pre-existing record from earlier builds already on this emulator.
- Real taps: More, then Backup restore and export, scrolled to the danger zone ("Delete everything on this device: 21 records, 1 photo or video, rest-timer settings (2 keys)"), opened the dialog ("This permanently deletes 22 saved items"), typed DELETE with the on-screen keyboard path (adb input text after tapping the field), and tapped Delete everything.
- After: danger zone showed 0 records, 0 photos and videos, 0 rest-timer keys and the same deleted message as browser. Raw DevTools counts: all 13 stores 0 (sets raw 11 to 0, so the seeded tombstone and the invalid pre-existing record are gone), media blobs 0.
- Persistence of the empty store: force-stopped and relaunched the app; raw counts stayed all-zero at version 1.
- The seeded profile, workout and sets and the pre-existing emulator records were permanently deleted by this drill, as the dialog states. The emulator store is now empty, which matches the empty Today screen in acceptance-android-empty-relaunch.png.

## Row 5: corrupt-store drill offers restore before fresh start

Verdict: PASS. Restore-before-fresh is the observed order in both shells; the restore branch was completed in the browser, the fresh-start branch in both shells.

Logic first (harness): evaluateDatabaseHealth on version 2 against expected 1 returns status recovery, reason version-mismatch, naming both versions; matching version returns ok. restoreFromBackupIntoRecoveredStore over the row 1 fixture wrote 13 records, 0 failed, health ok; startFreshStore left the device map at 0 records, health ok. Permanent tests in store-health.test.ts and recovery.test.ts cover version mismatch, missing stores, blocked and failed opens, restore, fresh start, and failed-reset-writes-nothing.

Browser (acceptance-recovery-screen.png, acceptance-recovery-restored.png, acceptance-after-recovery-restore.png):

1. Bumped the kirifina IndexedDB to version 2 and reloaded. Full-screen recovery: heading "YOUR RECORDS STORE COULD NOT BE OPENED" focused, detail "The requested version (1) is less than the existing version (2)", and the copy "Kirifina has not deleted anything... Restore from a backup file first... Starting fresh is underneath, for when no backup exists."
2. Order on screen: card "1. RESTORE FROM A BACKUP FILE" first with its file input, card "2. START FRESH INSTEAD" underneath, its button disabled until DELETE is typed.
3. Fed the captured row 1 backup ZIP (2777 bytes) to the recovery input. Checked preview: "Exported Dec 10, 2026, 7:58 PM, schema version 1. 8 records will be written into a fresh store. Media files in the backup: 0." with per-type counts Workouts 2, Sets 6.
4. Confirmed "Replace the unreadable store and restore this backup". Result card: "STORE RECOVERED. Backup restored into a fresh store: 8 records written. Records that were not in the backup were not recovered." Continue landed on Data with Workouts 2, Sets 6 and "8 records in total"; raw counts workouts 2, sets 6, databases kirifina and kirifina-media both back at version 1.
5. The browser profile was then emptied again with delete everything (row 4) so it was left clean.

Android (acceptance-android-recovery.png, acceptance-android-after-fresh.png):

1. Bumped the WebView kirifina database to version 2 through DevTools and reloaded; the same recovery screen appeared in the Android WebView: restore card first, fresh-start card second.
2. Completed the fresh-start branch by real taps: typed DELETE in "Type DELETE to confirm starting fresh", tapped "Start fresh and delete the unreadable stores".
3. Result: "STORE RECOVERED. Started fresh. The unreadable stores were deleted and replaced with empty ones that open." Raw counts afterwards: all 13 stores 0, media blobs 0, both databases version 1.
4. The Android restore-from-backup branch (feeding a ZIP through the WebView file input) was not driven; that branch is measured in the browser above.

## Per-shell summary: measured and not measured

| Claim | Browser (in-app Chromium, localhost dev) | Android emulator (rebuilt debug APK, real taps) | Harness and permanent tests |
| --- | --- | --- | --- |
| ZIP backup round-trip, zero loss | Measured: real download captured and checksum-verified outside the app, restore after delete returned 2 workouts and 6 sets | Creation ran and UI claimed downloaded, but no file found on device; restore from file not measured | Measured: 13-record fixture deep-equal, media bytes, checksum and version rejection with zero writes |
| CSV export opens clean | UI header text seen; download buttons not clicked | Not measured (same blob path as ZIP) | Measured: Python csv parse rectangular with exact headers; LibreOffice Calc converted sets and workouts to XLSX |
| FIT export parses back | Not measured (button present, not clicked) | Not measured | Measured: strict fit-file-parser parse-back, known steps and session time |
| Seven importers plus openGym CSV mapping, per-file report | Hevy synthetic measured end to end in UI | Not measured (system picker not driven) | Measured against synthetic fixtures for all eight; all labelled unverified against a real export |
| Delete everything, tombstones purged | Measured by UI: all stores, media and rest keys at 0 | Measured by taps: raw sets 11 to 0 including a seeded tombstone, media 1 to 0, still empty after relaunch | Measured with fake stores including a tombstone row; server mode refuses and clears nothing |
| Corrupt store: restore before fresh | Measured: bump to v2, recovery screen order, restore of the captured ZIP, counts back | Measured recovery screen and fresh-start branch by taps; restore branch not driven | Measured health reasons, restore 13, fresh 0, failed reset writes nothing |

## Unmeasured list (explicit, with next action)

1. Real-export verification for Hevy, Strong, Lyfta, Liftosaur, JEFIT, StrongLifts and FitNotes, and openGym native shape if ever claimed. Next action: owner supplies one real export file per source into the gitignored .fixtures/ folder (coordinator asks once, Part B); each adapter then gets checked field by field against its real file. Until then every adapter stays labelled unverified, in UI and in importers.md.
2. Android backup, CSV and FIT file-out. The Android download button produced its success message but no file in /sdcard/Download, anywhere under /sdcard, or in the media downloads query. Next action: a shell file-saving path for Android (for example a Capacitor filesystem or share implementation) needs its own brief; then repeat the row 1 and row 2 taps on Android and verify the saved file. Until then, claiming a backup was saved on Android is not supported by this evidence.
3. Android restore and import through the system file picker, and the Android recovery restore branch. Not driven in any shell other than the desktop browser, where files were fed through DataTransfer because the upload tool staging was broken. Next action: drive the picker on device or through WebView DevTools file-input setting, with a pushed test file, in the same fix brief as item 2.
4. Browser Download CSV, Download all CSVs, Download FIT and Download all FIT button clicks. The generators behind them are measured (rows 2 and 2b); the button-to-file step in a desktop browser follows the same anchor download that worked for the ZIP, but was not clicked here.
5. Spreadsheet open in Excel, Google Sheets or a mobile spreadsheet app. Only LibreOffice Calc headless conversion was run.
6. Tauri desktop shells (Windows, macOS, Linux), signed Android release, and uninstall or reinstall survival. No Tauri window was driven in this pass, and reinstall evidence is limited to adb install -r preserving WebView data across the M5 APK update.
7. Server-connected delete everything and sync tombstone push. No server client exists in M5; the guard refusing in server mode is deliberate (purge.ts) and is tested, with the real branch arriving at M6.

## Concerns for the coordinator

- Android backup download is the one real failure found. The screen says "Backup downloaded: 21 records" while no file exists on the device that was checked. A user trusting that message on Android would believe they hold a backup they do not have. Part A records it and does not fix it here, because a correct fix is a shell file-saving feature (dependency, permissions and messages), not an evidence edit; it should be raised in the Part C review as a finding for a follow-up dispatch before any Android user relies on backups. The same concern applies, unmeasured but by the same mechanism, to CSV and FIT downloads on Android.
- The Android emulator store held one pre-existing record that failed its shared-schema check and was excluded from every export, on data left by earlier builds. Delete everything removed it. If that record shape matters, it predates M5 and its origin was not investigated in this pass.
- The desktop browser upload path for automated evidence is broken in this environment ("Upload staging directory is missing its ownership marker"), so browser file-input evidence used DataTransfer assignment firing the real change handlers. The handlers, parsers and writers exercised are the shipping ones; only the picker gesture was substituted.
- Svelte and shadcn-svelte MCP notes: this pass made no .svelte edits, so svelte-autofixer and component lookups were not needed. The permanent per-task evidence (importers.md, delete-recovery.md) records the MCP runs for the underlying M5-T0 to T2 code.

## Evidence files in this folder

- acceptance-data-empty.png: browser Data page at the empty baseline (all counts 0).
- acceptance-import-report.png: browser Hevy import preview aftermath, skipped rows and "Written: 2 workouts, 6 sets, 0 custom exercises."
- acceptance-backup-downloaded.png: browser "Backup downloaded: 8 records" message beside the counts.
- acceptance-delete-dialog.png and acceptance-after-delete.png: browser delete dialog (8 saved items) and the emptied danger zone.
- acceptance-recovery-screen.png, acceptance-recovery-restored.png, acceptance-after-recovery-restore.png: browser corrupt-store screen, STORE RECOVERED card, and Data counts after Continue.
- acceptance-android-before.png and acceptance-android-data-counts.png: Android Today screen and Data counts before delete (21 live records plus a seeded tombstone excluded from the UI count).
- acceptance-android-download.png: Android "Backup downloaded: 21 records" message (no file found on device afterwards; see row 1).
- acceptance-android-delete-dialog.png and acceptance-android-after-delete.png: Android delete dialog (22 saved items) and emptied danger zone.
- acceptance-android-empty-relaunch.png: Android after force-stop and relaunch following the delete.
- acceptance-android-recovery.png and acceptance-android-after-fresh.png: Android recovery screen and STORE RECOVERED fresh-start result.
- Pre-existing from M5-T0 to T2 and still valid for the same code: data-1600-dark.png, data-1600-light.png, data-dark.png, delete-dialog-dark.png, danger-zone-after-wipe-dark.png, data-after-restore-dark.png, recovery-dark.png, recovery-light.png, recovery-checked-dark.png, recovery-restored-dark.png, recovery-fresh-light.png, today-empty-light.png, import-report-dark.png, import-report-light.png, plus importers.md and delete-recovery.md with the per-task detail.

## Android export fix (follow-up to the finding above, 2026-12-10)

This section supersedes unmeasured item 2 and the Android backup concern above for ZIP backup and CSV. FIT exports use the same helper and are unit-tested, but no FIT button was tapped on the device in this pass.

Fix (apps/web, plus cap-sync-generated android/ registration only):

- Added `@capacitor/filesystem@9.0.0` and `@capacitor/share@9.0.2` (Capacitor 9, matching the installed `@capacitor/core@9.1.1`; Filesystem `writeFile` takes base64 binary data and `Directory.Documents` on Android is the public Documents folder, verified in the installed plugin sources and the Capacitor docs via docshark). `bunx cap sync android` reports both plugins found; the only android/ changes are the generated `capacitor.build.gradle` and `capacitor.settings.gradle` registrations.
- New `src/lib/backup/export-file.ts`: on web it keeps the Blob download; on native it writes the file to Documents (falling back to Cache only when the Documents write fails, and sharing a cache copy only when the Documents URI is not a shareable `file://` URI), then opens the share sheet once with that file URI. It returns a saved result only after the write resolves; when every native write fails it throws and shows an error next to the action instead. A cancelled share sheet returns the saved file with `shared: false`, never a success claim. `describeExportOutcome` builds the on-screen wording from the actual result.
- The Data page (`src/routes/more/data/+page.svelte`) now calls that helper for ZIP backup, single CSV, all-CSV ZIP, single FIT and all-FIT ZIP. Native buttons read Save (backup, CSV, FIT); web buttons still read Download. Success text starts from the helper result, for example "Saved to Documents and the share sheet opened (kirifina-backup-2026-12-10.zip): 2 records." versus the web "Downloaded kirifina-backup-2026-12-10.zip: ...".
- Nine new unit tests in `export-file.test.ts` (fakes, no native needed) cover the web path, Documents save and share, Cache fallback on write failure, cache-copy sharing for a content URI, plain-path file URIs, all-writes-fail throwing with no share attempt, share-cancel reporting `shared: false` with exactly one sheet, web download failure propagating, and chunked base64 for 40,000 bytes.

Gate commands (apps/web, Bun):

~~~
bun run check    -> exit 0, "svelte-check found 0 errors and 0 warnings"
bun test         -> exit 0, 285 pass / 0 fail (276 before + 9 new), 28 files
bun run build    -> exit 0, adapter-static wrote site to "build"
bunx cap sync android -> exit 0, "Found 2 Capacitor plugins for android: @capacitor/filesystem@9.0.0, @capacitor/share@9.0.2"
./gradlew assembleDebug (in apps/web/android) -> BUILD SUCCESSFUL, APK 20M
  (the --offline variant failed first because the new plugin dependencies were
  not in the local Gradle cache yet; the online build above fetched them.)
adb install -r app-debug.apk -> Success
~~~

Svelte MCP: `svelte-autofixer` on the edited Data page reports `issues: []` (one pre-existing generic `$effect` suggestion for `loadData`, unchanged). shadcn-svelte MCP was consulted for the Button component already used by the page; no new components were added.

Android measurement (emulator-5554, Android 16 / SDK 36, app com.michaelobele.kirifina):

1. Cleaned any old `kirifina-*.zip` from /sdcard/Documents (folder empty), force-stopped and relaunched the rebuilt app.
2. Seeding disclosure: one finished workout ("Acceptance export check", bench-press, 8 reps at 60 kg) and its set were inserted into the WebView IndexedDB `kirifina` store through WebView DevTools (counts verified workouts 1, sets 1), the same disclosed seeding method as the M5 delete drill. Every export tap after that was the shipping UI reached through CDP `Runtime.evaluate` clicks.
3. Backup: the button label read "Save backup (.zip)" on device. Clicking it opened the Android share chooser (acceptance-android-export-share.png). The file was already on disk before the sheet was dismissed:

~~~
adb shell ls -la /sdcard/Documents/
-rw-rw---- 1 u0_a149 media_rw 2329 2026-12-10 20:19 kirifina-backup-2026-12-10.zip
~~~

4. The pulled file was verified outside the app: valid ZIP (testzip() None), 13 entries (manifest.json plus 12 entity files), manifest format kirifina-backup schemaVersion 1, counts workouts 1 and sets 1 and 0 elsewhere, SHA-256 f4baa3c67c3056021a31591f6dc11e7651a11319995e4c397b014eeab196f28a, matching the seeded 2 records. No copy was needed in the app cache (Android/data/.../cache stayed empty).
5. After dismissing the chooser with BACK, the page message read "Saved to Documents and the share sheet opened (kirifina-backup-2026-12-10.zip): 2 records. Keep the file somewhere safe. Restoring needs this exact file." (acceptance-android-export-saved.png).
6. CSV: clicking "Save CSV" (Sets) wrote /sdcard/Documents/sets.csv (296 bytes; UTF-8 BOM header plus the seeded set row, loadKg 60). Dismissing that sheet by cancel produced the different, accurate message "Saved to Documents (sets.csv), but the share sheet could not be completed: Sets CSV (1 rows). Values are canonical metric." The two different messages above are the helper result being reported, not an assumed download.
7. Cleanup: the two seeded records were deleted from IndexedDB afterwards (counts back to workouts 0, sets 0). The exported ZIP and CSV copies remain in /sdcard/Documents on the emulator as the user-visible saved files. No network was used by the export path; the only outward step is the user-driven Android share sheet.

New evidence files in this folder:

- acceptance-android-export-share.png: the Android share chooser presented after tapping Save backup on the emulator.
- acceptance-android-export-saved.png: the Data page on the emulator showing "Save backup (.zip)" and the message "Saved to Documents and the share sheet opened (kirifina-backup-2026-12-10.zip): 2 records." beside the counts.

