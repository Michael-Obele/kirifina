# M2 catalogue budget evidence

Measured by `scripts/measure-catalogue.ts` from the generated catalogue index
and the shipped SVG frames (raw bytes on disk).

Upstream pin: workout-guide commit aac599224bb9780305239607ef98540b7e0ce389.

## Counts

| Measure | Value |
| --- | --- |
| Catalogue exercises | 302 |
| Shipped art frames | 906 |
| Frames per exercise | 3 |
| Exercises with shipped art | 302 |

## Catalogue index

| Measure | Bytes | Budget | Verdict |
| --- | --- | --- | --- |
| catalogue.generated.json raw | 106,952 | - | - |
| catalogue.generated.json gzip | 7,663 | 400,000 (400 KB) | PASS |

## Art frames (per shipped SVG file)

| Measure | Bytes |
| --- | --- |
| Count | 906 |
| Min | 8,167 |
| Median | 18,388 |
| p95 | 80,797 |
| Max | 173,310 |
| Total | 25,906,033 |

Largest single frame against the 200,000 byte (200 KB) budget: PASS.

## Art per exercise (three frames summed)

| Measure | Bytes |
| --- | --- |
| Count | 302 |
| Min | 29,401 |
| Median | 63,901.5 |
| p95 | 215,954 |
| Max | 312,603 (belt-squat) |
| Total | 25,906,033 |

Summed three-frame totals against the 200,000 byte (200 KB) per-exercise budget: FAIL (19 of 302 exercises over budget).

Over-budget exercises (largest first): belt-squat (312,603), assault-bike (296,734), hip-abduction-machine (293,268), smith-machine-bulgarian-split-squat (269,198), reverse-pec-deck (254,542), cable-rear-delt-fly (251,827), battle-ropes (250,043), cycling (247,034), rowing (245,563), cable-standing-hip-abduction (231,735), reverse-hyperextension (229,573), machine-lateral-raise (226,946), sumo-deadlift (222,093), trap-bar-deadlift (218,081), smith-machine-hip-thrust (217,536), machine-glute-kickback (215,954), walking (212,039), assisted-chin-up (211,487), smith-machine-split-squat (208,506).

The plan budget needs its M2 revisit on this reading: as single frames every file fits,
but the summed three-frame art for these exercises does not. Frames load on demand,
so no exercise ships in the initial bundle either way.

## Level gap

The `level` field is omitted for 302 of 302 catalogue entries: no curated
level map supplied them, so the import records the gap instead of inventing values.

## Method

- Median is the middle value (average of the two middle values for even counts).
- p95 is the nearest-rank 95th percentile.
- KB budgets use decimal bytes (400 KB = 400,000 bytes, 200 KB = 200,000 bytes).

## Validator negative test

Recorded gate evidence, appended after generation (re-running
`bun run catalogue:budget` regenerates the measured tables above).

- Scratch copy: `/tmp/opencode/catalogue-scratch` (scripts, generated JSON,
  shipped art and `node_modules` links copied from this repo; real
  artifacts untouched).
- Breakage: deleted the `licence` field from manifest row 0
  (`assets/bench-press/frame-1.svg`) in the scratch copy.
- Command: `bun scripts/validate-catalogue.ts` in the scratch copy.
- Result: exit 1.

```
catalogue:validate failed with 2 error(s):
- art manifest row 0 (assets/bench-press/frame-1.svg) failed schema: Invalid key: Expected "licence" but received undefined
- art manifest row 0 (assets/bench-press/frame-1.svg) lacks licence "CC BY-SA 4.0"
```

## Budget revisit (M2 gate decision)

The plan allows revisiting the art budget at M2. Decision: keep the 200 KB cap per
single frame, and revise the per-exercise (three-frame) cap to 350 KB raw, because
19 of 302 exercises exceed 200 KB when summed (max 312,603, belt-squat).
Rationale: art never ships in the initial bundle; it loads per exercise on demand and
is cached, so the exercise cap bounds one lazy fetch, not startup. Re-measure if the
upstream art changes.
