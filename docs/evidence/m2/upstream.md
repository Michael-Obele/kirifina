# M2 upstream pin — Workout Guide

Recorded 2026-12-10 before the catalogue pipeline was written.

| Field | Value |
| --- | --- |
| Package | `@bryllim/workout-guide` version `1.0.0` |
| Repository | https://github.com/bryllim/workout-guide |
| Commit | `aac599224bb9780305239607ef98540b7e0ce389` |
| Local checkout used by the pipeline | `/tmp/opencode/workout-guide` (set `UPSTREAM_WORKOUT_GUIDE` to override) |
| Code licence | MIT (LICENSE) |
| Visual asset licence | CC BY-SA 4.0 (LICENSE-ASSETS), copyright Bryl Lim except where ATTRIBUTION.md names an upstream source |
| Underlying pose art | Everkinetic, CC BY-SA 4.0, project by Greg Priday |
| Excluded source | Open Exercise Art (unresolved GPL-3.0 vs CC claim) is not used |

## Reproduce the checkout

```sh
git clone https://github.com/bryllim/workout-guide /tmp/opencode/workout-guide
git -C /tmp/opencode/workout-guide checkout aac599224bb9780305239607ef98540b7e0ce389
```

## Measured asset facts

- 302 exercise folders, 906 SVG frames (three per exercise), single `<path>` each, 512x512 viewBox.
- Frame bytes: min 8,159 · median 18,378 · p95 80,715 · max 173,302 · total 25,898,785.
- Every frame fits the plan's 200 KB raw per-exercise art budget (max frame 173,302 bytes).
- The upstream `manifest.json` carries per-frame attribution, including the Everkinetic source URL and recorded change for vector-traced poses.

## Transform rule

Each shipped frame keeps the upstream path geometry untouched and changes
only the paint: `fill="#fff"` becomes `fill="currentColor"` so the art
follows the active theme. The change is recorded per file in the Inyo art
manifest for CC BY-SA change indication.
