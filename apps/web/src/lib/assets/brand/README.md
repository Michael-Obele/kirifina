# Kirifina brand mark

Original work for Kirifina, all rights reserved like the code in this
repository (see the root NOTICE). It is not a third-party icon and carries
no separate licence.

## Concept: the Ascent K

Kirifina means slow growth (Ijaw). The mark is a capital K built from
three strokes on a 24x24 grid:

- a bold upright stem (strength, the work itself),
- an upper arm that rises into a leaf tip (slow growth, progress you can
  feel week by week),
- a lower leg driving down-right (a rep, steady effort, breath).

The white wedge between the leaf and the leg is the counterform: the path
upward. It reads as one glance at 16px, survives in pure mono, and does
not look like the generic dumbbell or heartbeat fitness logo. Colour is
second, shape is first: orange (#F97316) is energy, green (#22C55E) is
progress, tested mono before colour.

### Concepts scored (1-5 per criterion, 30 max)

| Concept | Fluency | 16px | Mono | Distinct | Meaning | Simplicity | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A. Ascent K (chosen, refined) | 5 | 4 | 5 | 4 | 5 | 5 | 28 |
| B. Slow rings (broken timer ring + rep dot) | 4 | 2 | 3 | 3 | 3 | 4 | 19 |
| C. Steps to a sprout (rising bars + leaf) | 3 | 2 | 3 | 2 | 4 | 4 | 18 |

B read as a generic timer/target and its dot vanished at 16px. C read as
signal-strength/chart bars. A was refined twice: the first leaf was too
large and crossed the leg; the final leaf is slim, the arms keep a clean
white counterform, and the stem is drawn last so the junction stays solid
at favicon size.

## Files

- kirifina-mark.svg — transparent two-tone mark (24 grid), for light surfaces.
- kirifina-mark-mono.svg — single-colour currentColor mark, for any theme.
- kirifina-lockup.svg — mark + KIRIFINA wordmark (Barlow Condensed).
  The wordmark is a text element; where Barlow Condensed is unavailable
  it falls back to Arial Narrow / system sans.
- kirifina-mark-maskable.svg — full-bleed slate tile, mark inside the
  maskable safe zone (central 80 percent circle).
- kirifina-icon.svg — full-bleed slate tile at 512, source for app icons.
- src/lib/assets/favicon.svg and static/favicon.svg — the rounded tile
  favicon (identical copies; keep them in step).

## Rules

- Clear space: at least one quarter of the mark height on every side.
- Minimum size: mark 16px digital (the tile favicon is legible at 16px);
  lockup 96px wide. Below that, use the tile favicon, not the lockup.
- Mono first: kirifina-mark-mono.svg on photography, dark surfaces, or
  single-colour print. The in-app component themes the two tones with
  the design tokens (--primary-text / --accent-text) so both themes pass.
- Do not: add gradients, swap the leaf/leg colours, rotate or outline the
  mark, set the transparent slate-stem version on a dark surface, or bake
  the wordmark into app icons.

## Colours

| Role | Value |
| --- | --- |
| Primary (energy) | #F97316 |
| Accent (progress) | #22C55E |
| Foreground (stem on light) | #0F172A |
| Tile background | #0F172A |
| Tile stem | #F8FAFC |
