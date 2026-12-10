# M3 acceptance — one full workout offline

Recorded 2026-12-10 on the Android emulator (`ikoro`, API 36), debug APK, driven through the
WebView DevTools socket (CDP) so the evidence is DOM values rather than tap coordinates.

## Airplane mode

- `adb shell cmd connectivity airplane-mode enable` → `airplane_mode_on=1`,
  `Active default network: none` for the whole journey.
- Disabled again afterwards (`airplane_mode_on=0`).

## Journey

| Step | Observed |
| --- | --- |
| Train → body map | 12 regions, Chest selected via its role=button region |
| Picker | 48 chest exercises, filters and search present, Bench Press selected |
| Start workout | `/train/session/1bee57bc-…` created |
| Log set | 10 reps, 60 kg, RPE 8 |
| Complete set | rest timer 1:29 "Resting between sets"; Sets done 1/1; Volume 600 kg |
| Kill app mid-rest (`am force-stop`) + relaunch | in-progress workout listed: "1 of 1 set done · 600 kg volume" |
| Resume | reps 10, load 60, RPE 8, completed true; timer 0:49 (wall-clock target survived, not reset) |
| Finish | `/history`: "Chest workout · 1 exercise · 1 of 1 set done · 1:59 · 600 kg volume · Finished" |

Screenshot of history: `docs/evidence/m3/android-history.png`.

## Not covered here

Visual pixel review on Android is limited to the screenshot above; the UI/UX review runs on the
DOM and the browser screenshots in this folder.
