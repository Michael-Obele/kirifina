# M5-T2 evidence: delete everything and corrupt-store recovery

Browser: in-app Chromium (tools.browser) against the existing dev
server on http://localhost:5173 (Vite, current working tree). Both
themes exercised. Console: only the pre-existing /favicon.ico 404.

## Journey

1. Seeded device copy (profile, workout, set, proof marker, media
   blob, rest-timer keys) on top of the profile's existing data:
   danger zone showed 13 records. data-dark.png.
2. Danger zone: opened the confirm dialog. Focus landed on Cancel
   ("Keep my records", id delete-everything-cancel, verified via
   document.activeElement). Typing DELET kept Delete disabled;
   typing DELETE enabled it. delete-dialog-dark.png.
3. Confirmed delete-everything. Verified by direct IndexedDB counts:
   all 13 sync/proof stores 0, media store 0, rest-timer
   localStorage keys []. Page showed "0 records" and the deleted
   message. danger-zone-after-wipe-dark.png.
4. Corrupted the records store by reopening it at version 2, then
   reloaded: full-screen recovery screen, heading focused, detail
   "requested version (1) is less than the existing version (2)",
   Restore offered first, Start fresh second. recovery-dark.png.
5. Fed a known backup ZIP (3 records + 1 media file, generated with
   createBackupZip) through the recovery file input. The browser
   backend's native upload staging is broken ("Upload staging
   directory is missing its ownership marker"), so the file was
   assigned via DataTransfer, which fires the same change handler a
   picker would. Backup checked, counts previewed
   (recovery-checked-dark.png), restore confirmed: "Backup
   restored into a fresh store: 4 records written"
   (recovery-restored-dark.png). Continue landed back on
   /more/data with counts restored (Profiles 1, Workouts 1, Sets 1,
   media 1, DB version 1). data-after-restore-dark.png.
6. Corrupted the store again (version 2), reloaded in light theme
   (recovery-light.png), typed DELETE in the Start fresh card
   (recovery-fresh-light.png), started fresh, continued: store
   empty but open (all stores 0, media 0, version 1) and Today shows
   the first-run empty state. today-empty-light.png.

## Gates (apps/web, Bun)

- bun run check: 0 errors, 0 warnings.
- bun test: 276 pass, 0 fail (18 new: store-health, purge, recovery).
- bun run build: exit 0.
- svelte-autofixer: issues [] on danger-zone.svelte,
  store-recovery.svelte, +layout.svelte, more/data/+page.svelte.
