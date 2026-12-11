# Licence inventory

Generated from `bun.lock` by `scripts/generate-licence-inventory.ts` and
checked by `scripts/check-licences.ts`. The in-app About > Licences screen
(app: More > About > Licences and attribution) bundles the same data, so no
network is needed at runtime.

## Commands

```sh
bun run licences:generate   # rewrite inventory.json + the bundled app copy
bun run licences:check      # gate: exit 1 if anything is unlisted or stale
```

Run `licences:generate` after any lockfile change (`bun install` /`bun add`),
any art change under `apps/web/static/art`, or any font/icon source change,
then commit both generated files:

- `docs/licences/inventory.json` — every package in `bun.lock` (name, version,
  licence, kind: runtime / dev / asset, whether it ships in the web build),
  every shipped art file, and the featured art/font/icon sources.
- `apps/web/src/lib/licences/licence-data.generated.ts` — the bundled copy
  the licences screen renders, including full licence texts.

The web workflow (`.github/workflows/web.yml`) runs `licences:check` after
install, so an unlisted dependency or asset, a stale inventory, a NOTICE
drift, or a missing art-folder licence text fails CI.

## How licences are resolved

- Installed packages: the `license` field of the installed `package.json`,
  falling back to the package `LICENSE` file (Bun's isolated store under
  `node_modules/.bun` plus workspace links).
- Workspace packages (`@kirifina/*`): proprietary, all rights reserved (see
  `NOTICE`).
- Platform binaries that `bun.lock` lists for other operating systems and
  that are not installed here (e.g. `@esbuild/darwin-arm64`): the licence of
  their installed parent package (e.g. `esbuild`), recorded per row in
  `licenceSource`.
- Art, fonts, icons and other shipped assets: listed per file/source in the
  inventory `assets` array and cross-checked against the shared art
  manifest (`packages/shared/src/art-manifest.generated.json`).

Re-running the generator with an unchanged lockfile and source tree is
byte-identical (no timestamps; the lockfile SHA-256 is recorded instead).

## Inventory at current commit

| Measure | Count |
| --- | --- |
| Unique lockfile packages (name + version) | 424 |
| Runtime | 126 |
| Dev | 295 |
| Asset (fonts + icons packages) | 3 |
| Shipped in the web build | 106 (103 runtime + 3 asset) |
| Unresolved licences | 0 |
| Art exercises / frames | 302 / 906 |
| Featured sources on the licences screen | 7 |

Featured sources: Workout Guide artwork by Bryl Lim (CC BY-SA 4.0, change
note "converted to tinted path, geometry unchanged"), Everkinetic pose
artwork by Greg Priday (CC BY-SA 4.0), Barlow and Barlow Condensed
(SIL OFL 1.1), Lucide icons (ISC), body-map polygon data (MIT, Plexa) and
the Svelte-logo favicon (MIT).

## NOTICE review

`NOTICE` covers original Kirifina code only (all rights reserved); it states
that exercise art, fonts and icons are third-party works under their own
licences and points at the art folders, the in-app licences screen and this
inventory. `apps/web/static/art/` keeps `LICENSE-ASSETS` and
`ATTRIBUTION.md` beside the shipped art; the gate fails if either goes
missing or stops naming CC BY-SA 4.0 / Bryl Lim / Everkinetic.

Store and trademark clearance for the product name is a parked owner step:
see `store-trademark-clearance.md`.
