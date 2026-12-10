# M5-T1 importer evidence

Status: framework and adapters implemented and fixture-tested.
**No adapter is verified against a real export.** Every fixture below
is synthetic, written from the documented export shape named in its
row. No real export file from any source app is in this repo, and none
was faked. Each adapter still needs one real export file from its app
as gate evidence — the owner is asked for those files once, at the M5
gate (per the M5-T1 brief). Until a real file is supplied and checked,
the importer labels every source "Unverified against a real export"
in the preview and in each adapter's report notes.

## Adapters and their documented shapes

| Adapter | Documented shape the synthetic fixture follows | Real export supplied? |
| --- | --- | --- |
| Hevy (`hevy`) | `workout_data.csv`, one row per set: `title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg|weight_lbs,reps,distance_km|distance_miles,duration_seconds,rpe`, timestamps like `"28 Mar 2025, 17:29"`. Per Hevy's own export help (Profile > Settings > Export & Import Data) and documented real headers in third-party Hevy-export guides. | No — still needed |
| Strong (`strong`) | One row per set: `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE`, plus the documented metric (`Weight (kg)`) and per-row-unit (`Weight Unit`) layouts. Per Strong's export help (Settings > Export Strong Data / Export Data). `W/D/F` set-order letters and Rest Timer rows map to warmup/drop/failure and the previous set's rest. | No — still needed |
| Lyfta (`lyfta`) | Standard layout `Title,Date,Exercise,Weight,Reps,Set Type` (with the `Date,Workout Name,Exercise,Set,Weight (kg),Reps` dialect also documented by import guides). Per Lyfta's download-your-data support page and third-party Lyfta CSV readers. | No — still needed |
| Liftosaur (`liftosaur`) | History CSV `liftosaur_YYYYMMDD.csv` with the documented columns `Workout DateTime,Program,Day Name,Exercise,Is Warmup Set?,Required Reps,Completed Reps,Is AMRAP?,Required RPE,Completed RPE,Log RPE?,Required Weight Value,Required Weight Unit,Completed Weight Value,Completed Weight Unit,Ask Weight?,Completed Reps Time,Target Muscles,Synergist Muscles,Notes`. Per liftosaur.com/features/import-export. Completed values win over required ones. The Liftosaur JSON backup is refused with instructions to export the history CSV instead — the JSON shape is unverified here, so it is not guessed at. | No — still needed (CSV and JSON) |
| JEFIT (`jefit`) | Sectioned composite CSV (not flat): `### WORKOUT SESSIONS ###` (`_id,mydate,starttime,starttimie,total_time`) and `### EXERCISE LOGS ###` (`belongsession,ename,logs` with `logs` packed as `weightxreps,...`). Per jefit.com Settings > Data Controls > Export Data and documented JEFIT export analyses. The file carries no weight unit anywhere. | No — still needed |
| StrongLifts (`stronglifts`) | One row per exercise with paired columns `Set 1 (Reps)/Set 1 (KG)` … (or `(LB)`), comma or semicolon delimited. Per StrongLifts' export help (Settings > Export Data) and documented StrongLifts import guides. A 0-rep set is left out with a skipped-row reason; Workout A/B on one day stay separate workouts. | No — still needed |
| FitNotes (`fitnotes`) | Android spreadsheet export `Date,Exercise,Category,Weight,Weight Unit,Reps,Distance,Distance Unit,Time` (dates dd-mm-yyyy) and the iOS dialect with `Weight (kg)`/`Weight (lbs)`/`Kind`. Per fitnotes.info export docs, the FitNotes iOS CSV format doc, and a documented emulator-observed Android header. Grouped by date (no workout name in either dialect); Category is only a muscle hint for new custom exercises. | No — still needed |
| openGym (`opengym`) | **CSV mapping branch (decisions Q7 default)** — no native openGym shape was verified, so a generic one-row-per-set CSV is accepted (date, exercise, `weight kg`/`weight lbs`/`weight` + unit, reps, seconds/time, rpe, notes; headers matched ignoring case). The importer shows these instructions when openGym is selected, per openGym's own "your own CSV" documentation. | No — still needed if a native shape is ever claimed |

## Behaviour recorded for the gate

- Report shape per file: `{ imported, workouts, sets, customExercises, skipped: [{ row, reason }], notes }` plus preview specimens and an apply report (written counts, reused customs, remapped ids, failures).
- Every record is validated with the shared Valibot schemas (`WorkoutSchema`, `WorkoutSetSchema`, `CustomExerciseSchema`) in the builder and again in `apply.ts` before any write; failures skip with a reason and a set whose workout did not land is skipped too.
- Record ids are deterministic from source identity (same file -> same ids), so re-imports collide visibly: preview names the conflict count and apply remaps colliding ids to fresh ones (sets follow their workout) instead of overwriting. A custom exercise whose slug already exists is reused, not duplicated. Sets reference custom exercises by slug.
- Unknown exercise names become custom exercises (placeholder `full-body` unless a FitNotes category hints otherwise; equipment guessed from the name) and are counted in the report — no row is silently dropped for an unrecognised name.
- Distance-only rows are skipped with a reason: Kirifina sets have no distance field. Timed rows import as duration sets. Weight 0 with reps imports as bodyweight (null load).
- Units: files that name a unit (Hevy `_kg/_lbs`, Liftosaur unit columns, StrongLifts `(KG)/(LB)`, FitNotes unit columns, Strong metric/per-row layouts) use their own unit. JEFIT, plain-Weight Strong and plain Lyfta name none — the importer offers kg/lb for those and the report note states the assumption. Pounds convert at 0.45359237 kg/lb, rounded to 3 decimals.
- Naive datetimes are stored as UTC wall time so the stored date matches the date the source shows. FitNotes Android dash dates are read dd-mm-yyyy (its documented sample rows with days above 12 pin that order).
- Liftosaur JSON backups, Hevy measurement exports, and any file no adapter recognises are refused with a plain reason and the manual source override; nothing is partially merged.

## Tests (synthetic fixtures only)

One fixture test per adapter (known file -> known workouts/sets/skips)
plus registry/detection, CSV delimiter, deterministic-id, collision
remap, schema-skip, custom-slug reuse, and failed-workout tests in
`apps/web/src/lib/import/import.test.ts` (19 tests).

Commands run in `apps/web` (Bun):

- `bun run check` — exit 0, "svelte-check found 0 errors and 0 warnings"
- `bun test` — exit 0, 258 pass / 0 fail (24 files)
- `bun run build` — exit 0

Svelte MCP: `list-sections` + `get-documentation` before the panel;
`svelte-autofixer` clean on `import-panel.svelte`, and on
`more/data/+page.svelte` except its pre-existing `$effect` suggestion
for `loadData` (unchanged original code). shadcn-svelte MCP:
card / alert-dialog / native-select / badge fetched before component
decisions; the panel reuses those already-installed components. Icons
(`FileUp`, `X`, `Info`) verified via the shadcn-svelte icons tool.

## Browser evidence

Run against the existing dev server on port 5173 (viewport 1600px) with
a synthetic Hevy fixture (`hevy-synthetic-fixture.csv`, built from the
documented shape above; not a real export):

- `import-report-dark.png` — first import: auto-detected as Hevy,
  preview "2 workouts, 5 sets", confirm dialog, then the per-file
  report "Written: 2 workouts, 5 sets, 0 custom exercises." History
  then showed both imported workouts (Push Day, Leg Day) as finished
  with their sets done, confirming the records persisted.
- `import-report-light.png` — the same fixture imported a second time
  in the light theme: preview "7 record ids already exist here" and
  the report "7 colliding records were written as new records instead
  of overwriting", confirming the collision rule end to end.

## Still needed at the M5 gate

One real export file per source (Hevy, Strong, Lyfta, Liftosaur,
JEFIT, StrongLifts, FitNotes) from the owner, checked field by field
against these adapters. openGym stays on the CSV-mapping branch (Q7
default) unless a real openGym export verifies a native shape. Until
then every adapter remains labelled unverified, in the UI and here.