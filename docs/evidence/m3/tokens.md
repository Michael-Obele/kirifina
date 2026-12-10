# M3 design foundation evidence: tokens, contrast, shell size

Recorded 2026-12-10. Theme layer lives in `apps/web/src/routes/layout.css`,
mapped from the measured table in `plan/ux.md` and the brand tokens in
`plan/design-system/inyo/tokens.css`.

## Commands

| Command (in `apps/web/`) | Result |
| --- | --- |
| `bun run check` | exit 0 (`svelte-check found 0 errors and 0 warnings`) |
| `bun run build` | exit 0 (writes site to `build`) |

Build note: SvelteKit 3 prints a `config_option_deprecated_alias` warning.
The project uses `#lib` subpath imports, and SvelteKit 3 removed `$lib` by
default, so `alias: { $lib: 'src/lib' }` is set in `vite.config.ts` for the
CLI-generated shadcn-svelte components, which import from `$lib`. The warning
is the config-load deprecation notice, not a check diagnostic.

## Installed via the verified CLI (shadcn-svelte MCP)

All component names, props and install commands were confirmed with the
shadcn-svelte MCP (`shadcn-svelte-get` / search / icons) before use.

| Step | Command |
| --- | --- |
| Tailwind CSS v4 add-on (MCP manual install prerequisite) | `bunx sv add 'tailwindcss=plugins:none' --package-manager bun --no-git-check` |
| shadcn-svelte init | `bunx shadcn-svelte@latest init --preset a2r6bw --base-color neutral --css src/routes/layout.css --lib-alias '$lib' --components-alias '$lib/components' --utils-alias '$lib/utils' --hooks-alias '$lib/hooks' --ui-alias '$lib/components/ui'` |
| Components | `bunx shadcn-svelte@latest add button card -y` |

`button` and `card` are the only components installed; no upstream component
source was hand-written. `--preset a2r6bw` is the example preset shown in
the MCP CLI documentation; its font/icon packages (`@fontsource-variable/roboto`,
`remixicon-svelte`) were removed and `components.json` set to
`"iconLibrary": "lucide"` before adding components. The generated stylesheet
values were then replaced by the Kirifina tokens below.

Additional packages: `@lucide/svelte` (icons verified with
`shadcn-svelte-icons`: House, Dumbbell, Library, ChartColumn, Ellipsis, Sun,
Moon), `mode-watcher` (dark-mode doc: `ModeWatcher` + `toggleMode`, persists
the manual choice in `localStorage` under `mode-watcher-mode`, defaults to
the OS scheme with `track` on), `@fontsource/barlow`,
`@fontsource/barlow-condensed`.

## Tokens

Brand fills (both modes): primary `#F97316` on `#0F172A`, accent `#22C55E`
on `#0F172A`, ring `#F97316`.

Dark (the generated system's native mode): background `#1F2937`, foreground
`#F8FAFC`, muted-foreground `#CBD5E1`, card `#313742`, border `#4B5563`,
destructive `#F87171`.

Light (derived): background `#F8FAFC`, foreground `#0F172A`,
muted-foreground `#475569`, border `#E2E8F0`, card `#FFFFFF`, destructive
`#B91C1C`, primary text `#C2410C`, accent text `#15803D`.

Text shades that differ from fills are exposed as `--primary-text` /
`--accent-text` (Tailwind `text-primary-text`, `text-accent-text`): primary
orange and accent green are fills with dark text, never body text on light
surfaces, per `plan/ux.md`.

## Measured contrast (WCAG relative luminance, computed 2026-12-10)

Pairs from `plan/ux.md`, reproduced exactly:

| Pair | Light | Ratio | Dark | Ratio |
| --- | --- | --- | --- | --- |
| Foreground on background | `#0F172A` on `#F8FAFC` | 17.06 | `#F8FAFC` on `#1F2937` | 14.03 |
| Muted foreground on background | `#475569` on `#F8FAFC` | 7.24 | `#CBD5E1` on `#1F2937` | 9.89 |
| Primary text on background | `#C2410C` on `#F8FAFC` | 4.95 | `#FB923C` on `#1F2937` | 6.49 |
| Accent text on background | `#15803D` on `#F8FAFC` | 4.79 | `#22C55E` on `#1F2937` | 6.44 |
| Destructive text on background | `#B91C1C` on `#FFFFFF` (card) 6.47, on `#F8FAFC` 6.18 | 6.47 | `#F87171` on `#1F2937` | 5.31 |
| On-primary (dark text on orange button) | `#0F172A` on `#F97316` | 6.37 | same | 6.37 |
| On-accent (dark text on green button) | `#0F172A` on `#22C55E` | 7.83 | same | 7.83 |

Additional token pairs the shell relies on, measured the same way:

| Pair | Light ratio | Dark ratio |
| --- | --- | --- |
| Foreground on card | 17.85 | 11.43 |
| Muted foreground on card | 7.58 | 8.06 |
| Muted foreground on muted | 6.74 (`#EEF2F7`) | 6.96 (`#37414F`) |
| Foreground on muted (hover state) | 15.88 | 9.88 |
| Secondary foreground on secondary | 14.48 | 9.88 |
| Sidebar foreground on sidebar | 17.85 | 14.03 |
| Primary text on card | 5.18 | 5.28 |
| Accent text on card | 5.02 | 5.25 |
| Destructive foreground on solid destructive | 6.47 (white on `#B91C1C`) | 6.45 (`#0F172A` on `#F87171`) |

Known limits, recorded rather than rounded away:

- Borders are decorative only (light `#E2E8F0` on white 1.23, dark
  `#4B5563` on `#1F2937` 1.94, per `plan/ux.md`). Selected state in the nav
  pairs fill with font weight and `aria-current`, never border or colour alone.
- Focus ring `#F97316` against the light background measures 2.68 (against
  the dark background 5.24). The brief mandates the primary-token ring; the
  light value is under the 3:1 non-text guide and is flagged for the M8
  re-measure named in `plan/ux.md`.
- Dark destructive text `#F87171` on the dark card `#313742` measures 4.32.
  Destructive text is specified on the background (5.31 above); do not put
  small destructive text on dark cards without re-measuring.

## Typography

Bundled locally, no Google Fonts runtime fetch:

| Package | Weights imported | Licence |
| --- | --- | --- |
| `@fontsource/barlow@5.3.1` | 400, 500, 600 | SIL Open Font License 1.1 (package `LICENSE`, Barlow Project Authors) |
| `@fontsource/barlow-condensed@5.3.1` | 600 | SIL Open Font License 1.1 (package `LICENSE`, Barlow Project Authors) |

Base 16px, line-height 1.5. No text under 12px is used in the shell (smallest
shell text is 14px). Licence names recorded here for the M9 inventory.

Focus and motion: `:focus-visible` is a 2px solid `var(--ring)` outline with
2px offset on every element. Touch targets in the shell are at least 44px
(`min-h-11 min-w-11`, `size-11` on the theme toggle). Reduced motion is
handled at token level (`--motion-fast/base/slow` set to `0ms` under
`prefers-reduced-motion`, plus animation/transition duration suppression).

## Shell size

Method: production build output in `apps/web/build`. Every emitted JS and
CSS file under `_app/` plus `index.html` was gzip-compressed per file
(level 9, `mtime=0`) and summed. This is an upper bound for the initial
shell: it includes lazy route nodes (including storage-proof) that Today
does not load before first interaction.

| Measure | Bytes | Budget | Verdict |
| --- | --- | --- | --- |
| HTML + all emitted JS/CSS gzip | 89,877 | 350,000 (350 KB) | PASS |

Fonts are separate from the HTML/CSS/JS budget above. Emitted Latin woff2
files for the four imported weights total 89,284 raw bytes (woff2 is already
compressed); browsers fetch only the weight/subset glyphs a page uses.
All emitted latin + latin-ext woff2 files total 147,452 raw bytes.

## Screenshots

Served the production build (`python3 -m http.server 4173 --directory build`)
and captured with Playwright at the requested widths. Theme was set through
the persisted `mode-watcher-mode` localStorage value and reloaded; each
capture was verified in-page (`innerWidth`, `dark` class on `<html>`, the
`h1`, and `aria-current="page"` on Today) before shooting. Console showed
0 errors on the final navigation.

| File | Viewport | Theme verified |
| --- | --- | --- |
| `docs/evidence/m3/shell-390-light.png` | 390 x 844 | light, bottom nav, `aria-current` Today |
| `docs/evidence/m3/shell-390-dark.png` | 390 x 844 | dark, bottom nav, `aria-current` Today |
| `docs/evidence/m3/shell-1280-light.png` | 1280 x 800 | light, side nav, `aria-current` Today |
| `docs/evidence/m3/shell-1280-dark.png` | 1280 x 800 | dark, side nav, `aria-current` Today |

## M3 fix round 2 re-measure: dark destructive (2026-12-10)

The dark destructive token was lightened in fix round 1 to #FECACA
(see the comment above --destructive in apps/web/src/routes/layout.css);
round 2 changed no token values. Ratios re-measured with WCAG relative
luminance (opacity blends composited in sRGB over the card), computed
2026-12-10. These supersede the #F87171 dark destructive rows above:

| Pair | Ratio |
| --- | --- |
| #FECACA on dark card #313742 | 8.27 |
| #FECACA on dark background #1F2937 | 10.15 |
| #FECACA on card + destructive/10 (#464650) | 6.44 |
| #FECACA on card + destructive/20 (#5A545D, alert-dialog destructive action) | 5.07 |
| #0F172A foreground on solid #FECACA | 12.34 |

Known limit, unchanged: the transient dark hover blend
(card + destructive/30, #6E636B) measures 3.97 for #FECACA text,
under the 4.5:1 text guide. No resting surface uses /30; destructive
text at rest is on the card, background, or the /10 and /20 blends
above, all at or over 5.07:1.
