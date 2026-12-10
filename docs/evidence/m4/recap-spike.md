# M4-T4 spike S1 — monthly recap share card vs plain recap

Recorded 2026-12-10. Question (plan/decisions.md, S1): ship a
canvas-drawn share image, or a plain recap screen with copyable text?
Criteria: ship the image only if it renders under 2 seconds on the
Android emulator, stays under 1 MB, and every number on the card is
also real text on the recap screen. Default if unmeasurable: plain.

## Method

- Emulator: Android 16 (API 36), Android SDK built for x86_64,
  Chrome/133 WebView, DPR 1.3125, app `com.michaelobele.kirifina` v1.0.
- Driven over CDP through the WebView devtools socket
  (`adb forward` to `@webview_devtools_remote_<pid>`), evaluating the
  candidate renderer in the app page (Runtime.evaluate), 5 runs.
- Both candidates exercised on the same fixture month (below).

## Fixture month: December 2026

Prior: 2026-11-30 bench press 10x50 kg.
December finished workouts, completed sets only counted:

| Date | Sets |
| --- | --- |
| 2026-12-02 | bench 10x50 |
| 2026-12-07 | bench 10x60, 8x60 (one incomplete 12x100 excluded) |
| 2026-12-08 | squat 5x100, bench 5x80 |
| 2026-12-09 | squat 5x100 |
| 2026-12-10 | bench 3x90 (one unfinished-workout set excluded) |

Derived recap (pinned by `src/lib/recap/recap.test.ts`): 5 workouts,
7 completed sets, 3,250 kg volume, 5 training days, longest streak
4 days (Dec 7-10), best exercise Bench Press 2,250 kg (top set
90 kg x 3), 4 records broken (bench load 50->90, bench Epley
66.7->99, squat load first 100, squat Epley first 117).

## Candidate A — canvas share image (1080x1080 PNG)

Final drawing spec (shipped in `src/lib/recap/share-card.ts`): dark
slate card, orange band, month title, three headline numbers
(workouts / completed sets / volume), five labelled rows (training
days, longest streak, best exercise, top set, records broken),
footer note. Value text shrinks to fit its column when needed.

Measured on the emulator (draw = canvas ops; png = toBlob encode):

| Run | Draw (ms) | PNG encode (ms) | Draw+PNG (ms) | JPEG encode (ms) | PNG bytes | JPEG bytes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 8.3 | 68.1 | 76.4 | 43.5 | 128,315 | 89,037 |
| 2 | 1.5 | 70.5 | 72.0 | 41.1 | 128,315 | 89,037 |
| 3 | 1.9 | 63.7 | 65.6 | 37.2 | 128,315 | 89,037 |
| 4 | 2.0 | 55.7 | 57.7 | 34.9 | 128,315 | 89,037 |
| 5 | 1.4 | 51.4 | 52.8 | 37.5 | 128,315 | 89,037 |

Median draw+PNG 65.6 ms, worst run 76.4 ms.

Legibility at small size: the 1080px card downscaled to 360px wide
(`recap-card-360.png` in this folder) keeps every number readable:
headline numbers render at ~32px effective, row values at ~15px,
labels at ~11px, footer at ~11px. No number relies on colour alone
(each has a text label beside it on the card).

## Candidate B — plain recap with copyable text

Same fixture through the shipped summary builder
(`formatMonthlyRecap` in `src/lib/recap/recap.ts`): 417 UTF-8 bytes
of plain text (413 chars), built by string joins with no encode
step. It carries every headline number plus one line per record
break. On a device with a share sheet this goes out as text; the
screen itself is ordinary DOM text, so accessibility tooling reads
it directly.

## Criteria check

| Criterion | Threshold | Measured | Verdict |
| --- | --- | --- | --- |
| Render time (emulator) | under 2,000 ms | median 65.6 ms, worst 76.4 ms (draw+PNG) | pass, ~26x margin |
| Output size | under 1 MB | PNG 128,315 bytes (0.13 MB); JPEG 89,037 bytes | pass |
| Every number also real text | required | recap screen shows all card numbers as text; summary textarea repeats them with record lines | pass by construction, verified in browser + Android DOM (acceptance.md) |
| Legibility at small size | readable | 360px-wide downscale inspected: all numbers legible | pass |

Shipped-code corroboration (desktop Chrome, production build):
clicking "Share recap image" on the seeded December recap produced
the download announcement in 341 ms and a real 1080x1080 PNG of
140,600 bytes (`recap-card-1080.png`). Desktop rasterisation
differs slightly from the WebView; both are far under 1 MB. The
desktop check caught one defect — at desktop bold metrics the
"COMPLETED SETS" label ran into "VOLUME" — fixed with shrink-to-fit
column labels in `share-card.ts`; the emulator table above was
re-measured with the final spec.

## Verdict: Branch A (image card proven)

Ship the canvas image card **plus** the recap screen with every
number as real text and the copyable summary as the always-available
fallback. Implemented in `src/lib/recap/share-card.ts` and
`src/routes/progress/recap/+page.svelte`: "Share recap image" uses
the platform share sheet for files when `navigator.canShare({files})`
allows it, otherwise downloads the PNG; "Copy summary text" copies
the plain-text recap (with a selected-text fallback when the
clipboard API is unavailable, exercised in headless Chrome).

Not measured: `navigator.share` with files inside the Capacitor
WebView itself (the download fallback and the on-screen text are
the safety net), and any desktop-shell share behaviour (M8/M10).
