// Validate the generated catalogue, art manifest and shipped art files.
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import * as v from "valibot";
import {
  ArtManifestRowSchema,
  ExerciseCatalogueEntrySchema,
} from "../packages/shared/src/index.ts";

const LICENCE = "CC BY-SA 4.0";
const ATTRIBUTION = "Workout Guide by Bryl Lim; pose art Everkinetic by Greg Priday";
const CHANGE = "converted to tinted path, geometry unchanged";
const EXCLUDED_SOURCE = /open[ -]?exercise[ -]?art/i;

const errors: string[] = [];
function check(condition: boolean, message: string): boolean {
  if (!condition) errors.push(message);
  return condition;
}

async function walk(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

async function readJson(file: string): Promise<unknown> {
  if (!existsSync(file)) {
    errors.push(`missing generated file: ${path.relative(process.cwd(), file)}`);
    return null;
  }
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    errors.push(`unparseable JSON at ${file}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const cataloguePath = path.join(repoRoot, "packages/shared/src/catalogue.generated.json");
  const manifestPath = path.join(repoRoot, "packages/shared/src/art-manifest.generated.json");
  const artRoot = path.join(repoRoot, "apps/web/static/art");

  const catalogueRaw = await readJson(cataloguePath);
  const manifestRaw = await readJson(manifestPath);
  if (!Array.isArray(catalogueRaw)) errors.push("catalogue.generated.json is not an array");
  if (!Array.isArray(manifestRaw)) errors.push("art-manifest.generated.json is not an array");
  const catalogue: Record<string, unknown>[] = Array.isArray(catalogueRaw) ? catalogueRaw : [];
  const manifest: Record<string, unknown>[] = Array.isArray(manifestRaw) ? manifestRaw : [];

  // Catalogue entries against the shared schema, with id/slug/artId uniqueness.
  const artIds = new Map<string, Record<string, unknown>>();
  const seenCatalogueIds = new Set<string>();
  catalogue.forEach((entry, index) => {
    const parsed = v.safeParse(ExerciseCatalogueEntrySchema, entry);
    if (!parsed.success) {
      errors.push(`catalogue[${index}] (${String(entry.slug ?? "?")}) failed schema: ${parsed.issues.map((i) => i.message).join("; ")}`);
      return;
    }
    if (seenCatalogueIds.has(parsed.output.id)) errors.push(`duplicate catalogue id "${parsed.output.id}"`);
    seenCatalogueIds.add(parsed.output.id);
    if (artIds.has(parsed.output.artId)) errors.push(`duplicate catalogue artId "${parsed.output.artId}"`);
    artIds.set(parsed.output.artId, entry);
  });

  // Manifest rows against the shared schema plus the brief's exact licence terms.
  const rowsByUpstream = new Map<string, Record<string, unknown>>();
  manifest.forEach((row, index) => {
    const label = `${String(row.upstreamPath ?? `row ${index}`)}`;
    const parsed = v.safeParse(ArtManifestRowSchema, row);
    if (!parsed.success) {
      errors.push(`art manifest row ${index} (${label}) failed schema: ${parsed.issues.map((i) => i.message).join("; ")}`);
    }
    check(row.licence === LICENCE, `art manifest row ${index} (${label}) lacks licence "${LICENCE}"`);
    check(typeof row.licenceUrl === "string" && (row.licenceUrl as string).trim().length > 0, `art manifest row ${index} (${label}) lacks a licenceUrl`);
    check(row.attribution === ATTRIBUTION, `art manifest row ${index} (${label}) attribution is not the required string`);
    check(row.change === CHANGE, `art manifest row ${index} (${label}) lacks the change note "${CHANGE}"`);
    check(typeof row.artId === "string" && artIds.has(row.artId as string), `art manifest row ${index} (${label}) artId "${String(row.artId)}" is not in the catalogue`);
    if (typeof row.artId === "string" && artIds.has(row.artId)) {
      check(row.frameCount === artIds.get(row.artId)?.frames, `art manifest row ${index} (${label}) frameCount does not match the catalogue frames for "${row.artId}"`);
    }
    if (typeof row.upstreamPath === "string") {
      if (rowsByUpstream.has(row.upstreamPath)) errors.push(`duplicate art manifest row for "${row.upstreamPath}"`);
      rowsByUpstream.set(row.upstreamPath, row);
    }
  });

  // The licence text must sit beside the shipped art.
  const licenceAssets = path.join(artRoot, "LICENSE-ASSETS");
  const attributionFile = path.join(artRoot, "ATTRIBUTION.md");
  check(existsSync(licenceAssets), "apps/web/static/art lacks LICENSE-ASSETS beside the shipped art");
  check(existsSync(attributionFile), "apps/web/static/art lacks ATTRIBUTION.md beside the shipped art");
  let shippedFiles: string[] = [];
  if (existsSync(artRoot)) {
    shippedFiles = await walk(artRoot);
    if (existsSync(licenceAssets)) {
      const text = await readFile(licenceAssets, "utf8");
      check(text.includes(LICENCE), "apps/web/static/art/LICENSE-ASSETS does not name CC BY-SA 4.0");
    }
    if (existsSync(attributionFile)) {
      const text = await readFile(attributionFile, "utf8");
      check(text.trim().length > 0, "apps/web/static/art/ATTRIBUTION.md is empty");
    }
  } else {
    errors.push("apps/web/static/art folder is missing");
  }

  // Every shipped file needs a manifest row; every row needs its shipped file.
  const shippedSvg = shippedFiles.filter((f) => f.endsWith(".svg"));
  const unexpected = shippedFiles.filter(
    (f) => !f.endsWith(".svg") && f !== "LICENSE-ASSETS" && f !== "ATTRIBUTION.md",
  );
  for (const file of unexpected) errors.push(`unexpected shipped art file "${file}" has no manifest row`);
  for (const rel of shippedSvg) {
    const [folder, filename] = rel.split("/");
    const upstreamPath = `assets/${rel}`;
    const row = rowsByUpstream.get(upstreamPath);
    if (!row) {
      errors.push(`shipped art file "${rel}" lacks a manifest row`);
      continue;
    }
    check(row.artId === folder, `shipped art file "${rel}" manifest row artId "${String(row.artId)}" does not match its folder`);
    check(/^frame-\d+\.svg$/.test(filename ?? ""), `shipped art file "${rel}" is not a frame-<n>.svg`);
    const full = path.join(artRoot, rel);
    const size = (await stat(full)).size;
    check(row.bytes === size, `shipped art file "${rel}" is ${size} bytes but its manifest row says ${String(row.bytes)}`);
    const svg = await readFile(full, "utf8");
    check(svg.includes('fill="currentColor"'), `shipped art file "${rel}" is not converted to a tinted path`);
    check(!svg.includes('fill="#fff"'), `shipped art file "${rel}" still carries the white fill`);
    check(svg.includes('viewBox="0 0 512 512"'), `shipped art file "${rel}" lost its 512 viewBox`);
  }
  for (const row of manifest) {
    if (typeof row.upstreamPath !== "string" || !row.upstreamPath.startsWith("assets/")) {
      errors.push(`art manifest row has a malformed upstreamPath "${String(row.upstreamPath)}"`);
      continue;
    }
    const rel = row.upstreamPath.slice("assets/".length);
    check(shippedSvg.includes(rel), `art manifest row for "${rel}" has no shipped file`);
  }
  for (const [artId, entry] of artIds) {
    const frames = typeof entry.frames === "number" ? entry.frames : 0;
    for (let n = 1; n <= frames; n++) {
      check(shippedSvg.includes(`${artId}/frame-${n}.svg`), `catalogue artId "${artId}" is missing shipped frame-${n}.svg`);
    }
    const inFolder = shippedSvg.filter((f) => f.startsWith(`${artId}/`)).length;
    check(inFolder === frames, `catalogue artId "${artId}" has ${inFolder} shipped frames, expected ${frames}`);
  }

  // The excluded source must appear nowhere in the shipped catalogue or art.
  const scanTargets = [cataloguePath, manifestPath, licenceAssets, attributionFile];
  for (const file of scanTargets) {
    if (!existsSync(file)) continue;
    const text = await readFile(file, "utf8");
    check(!EXCLUDED_SOURCE.test(text), `${path.relative(repoRoot, file)} contains the excluded Open Exercise Art source`);
  }
  for (const rel of shippedSvg) {
    const text = await readFile(path.join(artRoot, rel), "utf8");
    check(!EXCLUDED_SOURCE.test(text), `shipped art file "${rel}" contains the excluded Open Exercise Art source`);
  }

  if (errors.length > 0) {
    console.error(`catalogue:validate failed with ${errors.length} error(s):`);
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(
    `catalogue:validate ok: ${catalogue.length} catalogue entries, ${manifest.length} manifest rows, ${shippedSvg.length} shipped art frames.`,
  );
}

main().catch((error: unknown) => {
  console.error(`catalogue:validate failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});