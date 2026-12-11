# Kirifina brand mark

Original work for Kirifina, all rights reserved like the code in this
repository (see the root NOTICE). It is not a third-party icon and carries
no separate licence. The owner chose this mark (round-3 concept hy-b) on
2026-12-11, replacing the previous Ascent K.

## Concept: the Flame Timer Plate

A weight-plate / rest-timer ring with a flame rotated into the timer hand,
pointing at the rim notch. It says workout (plate + timer) and
burn/growth (flame) at once. Geometry on a 24x24 grid, centre 12,12:

- a plate disc (r 9.5) whose groove band (r 6.6 to 8.4) is cut negative
  space — on a surface the groove shows the surface, so the transparent
  mark carries no background colour;
- a 24-degree sector gap in the groove at north-east (-45 degrees):
  the island and rim join in a spoke across the groove, and a notch dot
  (r 1.1) is punched in the rim above the spoke;
- the flame as a solid silhouette inside the island, tip at r 5.63
  pointing exactly along -45 degrees at the notch — the timer hand.

Refinements from the 32-grid concept sheet for production: the flame is
rotated 45 degrees (was 38) so its tip aims at the notch axis; the groove
is a sector with a gap rather than a full ring so the notch dot cuts
through cleanly with no filled lens where dot and groove would overlap;
the flame sits about one grid unit inside the groove so the hand stays
separated from the ring at 32px. At 16px the flame merges into an orange
centre and the plate/groove/notch carry the read (as the concept sheet
already noted). Inspired by Lucide flame + timer (names verified with the
shadcn-svelte icon tool); the geometry is redrawn original 24-grid work.

Mono first: kirifina-mark-mono.svg is a single evenodd path — disc,
groove, notch and flame are all cut from one fill — so the mark survives
in one colour on any surface. Colour is second: the flame's orange
(#F97316) is the only accent.

## Files

- kirifina-mark.svg — transparent plate (slate) + orange flame, for
  light surfaces only.
- kirifina-mark-mono.svg — single-colour currentColor negative-space
  mark, for any theme or surface.
- kirifina-lockup.svg — mark + KIRIFINA wordmark (Barlow Condensed).
  The wordmark is a text element; where Barlow Condensed is unavailable
  it falls back to Arial Narrow / system sans.
- kirifina-mark-maskable.svg — full-bleed slate tile, light plate
  inside the maskable safe zone (central 80 percent circle).
- kirifina-icon.svg — full-bleed slate tile at 512, source for app icons.
- static/favicon.svg (apps/web/static/favicon.svg) — the rounded slate
  tile favicon, the only shipped copy (referenced by src/app.html).
  There is no src/lib/assets/ copy to keep in sync; edit this file
  directly.

## Rules

- Clear space: at least one quarter of the mark height on every side.
- Minimum size: mark 16px digital (the tile favicon is legible at 16px,
  flame detail merging to its centre); lockup 96px wide. Below that,
  use the tile favicon, not the lockup.
- Mono first: kirifina-mark-mono.svg on photography, dark surfaces, or
  single-colour print. The in-app component (BrandMark) fills the plate
  with currentColor and the flame with the --brand-flame token
  (#F97316 on the slate plate in light theme, #C2410C on the light
  plate in dark theme) so both themes pass.
- Do not: add gradients, recolour the flame outside that token pairing,
  rotate the mark (the flame must point at the notch), outline the disc,
  set the slate-plate colour version on a dark surface, set a slate
  plate on the slate tile, or bake the wordmark into app icons.

## Colours

| Role | Value |
| --- | --- |
| Flame (energy) | #F97316 |
| Foreground (plate on light) | #0F172A |
| Tile background | #0F172A |
| Tile plate | #F8FAFC |
| In-app flame, light theme | #F97316 (on slate plate) |
| In-app flame, dark theme | #C2410C (on light plate) |
