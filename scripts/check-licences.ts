// Licence gate: fails (exit 1) if any shipped asset or dependency is missing
// from the committed inventory, if the inventory is stale relative to
// bun.lock / the shipped sources, or if NOTICE / art-folder licence texts
// drift from the required attribution.
//
// Run locally:  bun run licences:check
// Run in CI:    web workflow (.github/workflows/web.yml), after install.
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { APP_DATA_PATH, INVENTORY_PATH, buildInventory } from "./generate-licence-inventory.ts";

const errors: string[] = [];
function check(condition: boolean, message: string): void {
  if (!condition) errors.push(message);
}

async function walk(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

const root = path.resolve(import.meta.dir, "..");
let built: Awaited<ReturnType<typeof buildInventory>>;
try {
  built = await buildInventory(root);
} catch (error) {
  console.error(
    "LICENCE GATE FAILED: inventory cannot be built: " +
      (error instanceof Error ? error.message : String(error)),
  );
  process.exit(1);
}

// 1. Committed inventory + bundled app copy must match a fresh regeneration.
for (const [rel, expected] of [
  [INVENTORY_PATH, built.inventoryJson],
  [APP_DATA_PATH, built.appModule],
] as Array<[string, string]>) {
  const file = path.join(root, rel);
  check(existsSync(file), "missing generated file: " + rel + " (run bun run licences:generate)");
  if (existsSync(file)) {
    const actual = await readFile(file, "utf8");
    check(
      actual === expected,
      rel + " is stale against bun.lock / shipped sources (run bun run licences:generate and commit)",
    );
  }
}

// 2. Every shipped art file is listed; every listed artwork file ships.
const inventory = built.inventory as {
  counts: Record<string, number>;
  packages: Array<Record<string, any>>;
  assets: Array<Record<string, any>>;
  featuredSources: Array<Record<string, any>>;
};
const artRoot = path.join(root, "apps/web/static/art");
const shippedArt = (await walk(artRoot)).filter((f) => f.endsWith(".svg"));
const listedArt = inventory.assets
  .filter((a) => a.kind === "artwork")
  .map((a) => String(a.path).replace("apps/web/static/art/", ""));
for (const file of shippedArt) {
  check(listedArt.includes(file), "shipped art file missing from inventory: apps/web/static/art/" + file);
}
for (const file of listedArt) {
  check(shippedArt.includes(file), "inventory lists art file that does not ship: " + file);
}
check(
  inventory.counts.artFiles === shippedArt.length,
  "inventory artFiles count does not match shipped art files",
);
check(
  inventory.assets.every((a) => a.kind !== "artwork" || (a.licence === "CC BY-SA 4.0" && Boolean(a.attribution))),
  "an artwork inventory row lacks a licence or attribution",
);

// 3. Required featured sources and packages are present with licences.
const featuredIds = new Set(inventory.featuredSources.map((f) => String(f.id)));
for (const id of ["workout-guide", "everkinetic", "barlow", "barlow-condensed", "lucide", "body-map-data"]) {
  check(featuredIds.has(id), "featured licence source missing from inventory: " + id);
}
const byName = new Map<string, Array<Record<string, any>>>();
for (const pkg of inventory.packages) {
  const list = byName.get(String(pkg.name)) ?? [];
  list.push(pkg);
  byName.set(String(pkg.name), list);
}
for (const name of ["layerchart", "@lucide/svelte", "@fontsource/barlow", "@fontsource/barlow-condensed"]) {
  const rows = byName.get(name) ?? [];
  check(rows.length > 0, "package missing from inventory: " + name);
  check(rows.every((r) => Boolean(r.licence)), "package row lacks a licence: " + name);
}
const layerchart = (byName.get("layerchart") ?? [])[0];
check(layerchart?.kind === "runtime", "layerchart must be classified as a runtime dependency");
check(layerchart?.shippedWeb === true, "layerchart must be marked as shipped in the web build");
check(
  inventory.packages.every((p) => !p.shippedWeb || Boolean(p.licence)),
  "a shipped web package has no licence in the inventory",
);
check(inventory.counts.unresolvedLicences === 0, "inventory contains unresolved licences");

// 4. NOTICE never claims the third-party works and points at the inventory.
const notice = await readFile(path.join(root, "NOTICE"), "utf8");
check(/All rights reserved/.test(notice), "NOTICE must keep the all-rights-reserved code notice");
check(
  /Exercise art, fonts and icons are third-party works/.test(notice),
  "NOTICE must state that exercise art, fonts and icons are third-party works under their own licences",
);
check(
  /docs\/licences\/inventory\.json/.test(notice),
  "NOTICE must point at docs/licences/inventory.json",
);
check(
  !/artwork (is|are) (licensed|owned) by (us|Michael|Kirifina)/i.test(notice),
  "NOTICE must never claim ownership of the borrowed artwork",
);

// 5. The art folder keeps its licence texts beside the shipped art.
const licenceAssets = path.join(artRoot, "LICENSE-ASSETS");
const attribution = path.join(artRoot, "ATTRIBUTION.md");
check(existsSync(licenceAssets), "apps/web/static/art/LICENSE-ASSETS is missing");
check(existsSync(attribution), "apps/web/static/art/ATTRIBUTION.md is missing");
if (existsSync(licenceAssets)) {
  const text = await readFile(licenceAssets, "utf8");
  check(text.includes("CC BY-SA 4.0"), "LICENSE-ASSETS must name CC BY-SA 4.0");
  check(text.includes("Bryl Lim"), "LICENSE-ASSETS must name Bryl Lim");
}
if (existsSync(attribution)) {
  const text = await readFile(attribution, "utf8");
  check(text.includes("Everkinetic"), "ATTRIBUTION.md must name Everkinetic");
  check(text.includes("CC BY-SA 4.0"), "ATTRIBUTION.md must name CC BY-SA 4.0");
}

if (errors.length > 0) {
  console.error("LICENCE GATE FAILED (" + errors.length + " problem" + (errors.length === 1 ? "" : "s") + "):");
  for (const error of errors) console.error("  - " + error);
  process.exit(1);
}
console.log(
  "Licence gate passed: " +
    inventory.counts.lockfilePackages + " lockfile packages (" +
    inventory.counts.runtime + " runtime, " + inventory.counts.dev + " dev, " +
    inventory.counts.asset + " asset; " + inventory.counts.shippedWeb + " shipped in web), " +
    inventory.counts.artFiles + " art files across " + inventory.counts.artExercises +
    " exercises, " + inventory.counts.featuredSources + " featured sources. " +
    "Inventory and bundled app copy are current.",
);
