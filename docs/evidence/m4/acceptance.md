# M4 acceptance — routines, progress, body, journal, calculators, recap

Recorded 2026-12-10 against the M4 gate in plan/milestones.md:
"A weekly routine repeats across weeks with progression and a
deload week. Progress screens derive volume, records and estimated
1RM from logged sets only. Bodyweight, measurements, progress
photos and journal entries persist. All twelve calculators from
data-catalog.md compute from fixtures. Recap spike S1 verdict
recorded."

Verification commands (apps/web, Bun):

```
bun run check   -> exit 0, svelte-check 0 errors 0 warnings
bun test        -> exit 0, 195 pass, 0 fail, 753 expect() calls (19 files)
bun run build   -> exit 0, static build written
```

## Gate rows

### 1. Weekly routine repeats with progression and a deload week — PASS

Pure-logic proof in `src/lib/routine/routine.test.ts` (21 tests):
week index counts 7-day blocks from the anchor (the routine
`createdAt` date; the shared schema has no anchor field — M4-T0
rule), rotation wraps through template order, a beaten target adds
2.5 kg, an unbeaten target repeats the last best load, and deload
weeks (every Nth) plan 1 set at 60% load.

Recorded fixture run (anchor 2026-01-05, bench target 3x8, last
performance 3x8 @ 60 kg beaten, deload every 4th week):

```
2026-01-05 week 1 deload false -> sets 3 reps 8 loadKg 62.5 | Up 2.5 kg to 62.5 kg: you beat the target at 60 kg last time.
2026-01-12 week 2 deload false -> sets 3 reps 8 loadKg 62.5 | Up 2.5 kg to 62.5 kg: you beat the target at 60 kg last time.
2026-01-19 week 3 deload false -> sets 3 reps 8 loadKg 62.5 | Up 2.5 kg to 62.5 kg: you beat the target at 60 kg last time.
2026-01-26 week 4 deload true  -> sets 1 reps 8 loadKg 37.5 | Deload week: 1 set at 60% of the planned load (37.5 kg). ...
2026-02-02 week 5 deload false -> sets 3 reps 8 loadKg 62.5 | (progression resumes)
rotation Push->Pull->Legs->Push: pull, push (wraps)
```

Earlier M4-T0 screenshots of the builder and start preview are in
this folder (`routines-*.png`, `routine-builder-*.png`,
`routine-start-preview-*.png`).

### 2. Progress derives volume, records, estimated 1RM from logged sets only — PASS

`src/lib/progress/progress.test.ts` (29 tests) pins the rule:
only completed sets inside finished workouts count. The fixture's
heaviest bench set (incomplete 12x100) and a completed set inside
an unfinished workout (10x200) never appear in volume, records,
streaks, heatmap or 1RM series; known values: current-week volume
2,750 kg, bench best Epley 99 kg from 3x90 on 2026-12-10, squat
best Epley 116.7 kg from 5x100.

New recap derivations (`src/lib/recap/recap.test.ts`, 14 tests)
use the same countable-set rule. Browser check on the production
build with the December fixture seeded into IndexedDB showed the
hand-computed numbers on the recap screen: 5 workouts, 7 sets,
3,250 kg, streak 4 days, Bench Press 2,250 kg top set 90 kg x 3,
4 record lines (see `recap-390-light.png` etc.). The empty-month
state shows "No training in December 2026" with a Train action
(`recap-empty-390-light.png`).

### 3. Bodyweight, measurements, photos, journal persist across relaunch — PASS (Android)

Browser side was captured at M4-T2 (`body-*.png`, `journal-*.png`
in this folder). Android proof, 2026-12-10, emulator API 36,
debug APK rebuilt from this commit's build, driven over the
WebView devtools socket (CDP):

- Created through the real forms: body weight 82.5 kg on
  2026-12-10 ("Weight saved", trend "82.5 kg on Dec 10, 2026"),
  one progress photo through the file input ("Progress photo
  saved on this device only", rendered in the list), and a
  journal entry dated 2026-12-09 ("M4 acceptance journal entry:
  legs felt strong.").
- `adb shell am force-stop com.michaelobele.kirifina`, relaunched.
- After relaunch, store counts: `kirifina/bodyRecords=1`,
  `kirifina/journalEntries=1`, `kirifina-media/blobs=1`,
  `kirifina/workouts=7`, `kirifina/sets=9`.
- UI after relaunch: Body page shows the 82.5 kg trend/record and
  the photo image (1 img rendered); Journal page shows the marker
  entry; the recap still aggregates the same December numbers
  (6 workouts / 8 sets / 3,850 kg including one pre-existing
  finished "Chest workout" of 2026-12-10, bench 10x60, already on
  the device from earlier drills: seeded fixture 5/7/3,250 plus
  that workout's 1/1/600). Screenshot: `recap-android.png`.

Note: assigning the file via CDP `DOM.setFileInputFiles` did not
trigger the app handler; dispatching a `DataTransfer` file +
change event did. The saved blob went through the app's own
`processProgressPhoto -> localMedia.put` path either way.

### 4. All twelve calculators compute from fixtures — PASS

`bun test src/lib/calculators/` -> 54 pass, 0 fail, across the 12
per-calculator files (bmi 4, body-fat 6, calorie-target 4,
heart-rate-zones 3, macro-split 4, maintenance-calories 4,
one-rep-max 6, pace 4, percentage-table 4, plates-per-side 6,
rpe-to-load 5, session-volume 4 tests). Browser check: the Tools
list exposes exactly the twelve ids (one-rep-max,
percentage-table, plates-per-side, session-volume, bmi, body-fat,
maintenance-calories, calorie-target, macro-split, pace,
heart-rate-zones, rpe-to-load) and every panel route loads with
its own heading. Panel screenshot from M4-T3:
`tools-one-rep-max-390-light.png`.

### 5. Recap spike S1 verdict recorded — PASS

See `docs/evidence/m4/recap-spike.md`: Branch A. Canvas card on
the emulator: median 65.6 ms draw+PNG (worst 76.4 ms), PNG
128,315 bytes, legible at 360 px wide, and every number also real
text on the recap screen. Shipped renderer corroborated in
desktop Chrome (341 ms to the download announcement, 140,600-byte
1080x1080 PNG, `recap-card-1080.png`). Screens in both themes:
`recap-390/1280-light/dark.png`; Android: `recap-android.png`.

## Defects found while gathering this evidence

- Desktop-bold font metrics made the card's "COMPLETED SETS" label
  touch "VOLUME"; fixed with shrink-to-fit column labels and the
  emulator measurement re-run with the final spec (spike doc).
- Headless Chrome clipboard is unavailable: the Copy button's
  fallback (select the summary text, announce manual copy) was
  exercised and works as designed.

## Not measured here

- `navigator.share` with files inside the Capacitor WebView
  (download fallback + on-screen text are the safety net).
- Desktop (Tauri) shell behaviour — M8/M10 scope, as before.
