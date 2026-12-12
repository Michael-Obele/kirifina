// Import the pinned Workout Guide catalogue and art into Inyo.
// Upstream: $UPSTREAM_WORKOUT_GUIDE (default /tmp/opencode/workout-guide),
// package at packages/workout-guide, commit pinned in PINNED_COMMIT.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import * as v from "valibot";
import {
  ArtManifestRowSchema,
  ExerciseCatalogueEntrySchema,
  type BodyRegion,
  type Equipment,
  type Level,
} from "../packages/shared/src/index.ts";

const PINNED_COMMIT = "aac599224bb9780305239607ef98540b7e0ce389";
const REPO_URL = "https://github.com/bryllim/workout-guide";
const PACKAGE_PATH = "packages/workout-guide";
const LICENCE = "CC BY-SA 4.0";
const LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";
const ATTRIBUTION = "Workout Guide by Bryl Lim; pose art Everkinetic by Greg Priday";
const CHANGE = "copied unchanged from upstream PNG rendition, geometry unchanged";
const DEFAULT_UPSTREAM = "/tmp/opencode/workout-guide";

// Upstream muscle names (lowercased) -> BodyRegion enum. Unknown names fail
// the import; granular upstream names fold into the coarse Inyo regions.
const BODY_REGION_MAP: Record<string, BodyRegion> = {
  chest: "chest",
  back: "back",
  shoulders: "shoulders",
  biceps: "biceps",
  triceps: "triceps",
  forearms: "forearms",
  core: "core",
  glutes: "glutes",
  quadriceps: "quadriceps",
  quads: "quadriceps",
  hamstrings: "hamstrings",
  calves: "calves",
  "full-body": "full-body",
  "full body": "full-body",
  lats: "back",
  "upper back": "back",
  "lower back": "back",
  "rear delts": "shoulders",
  adductors: "quadriceps",
  hips: "glutes",
  groin: "glutes",
  grip: "forearms",
  legs: "quadriceps",
  "posterior chain": "hamstrings",
  mobility: "full-body",
  cardio: "full-body",
};

const EQUIPMENT_MAP: Record<string, Equipment> = {
  bodyweight: "bodyweight",
  dumbbell: "dumbbell",
  barbell: "barbell",
  kettlebell: "kettlebell",
  cable: "cable",
  machine: "machine",
  bench: "bench",
  "smith machine": "smith-machine",
  "resistance band": "band",
  band: "band",
  cardio: "other",
  "pull-up bar": "other",
  wall: "other",
  towel: "other",
  plate: "other",
  doorway: "other",
  box: "other",
  chair: "other",
  "stability ball": "other",
};

// No curated levels yet: entries omit `level` and the gap is reported.
const LEVEL_MAP: Record<string, Level> = {};

interface UpstreamFrame {
  index: number;
  path: string;
  format: string;
}

interface UpstreamExercise {
  id: string;
  slug: string;
  name: string;
  equipment: string;
  primaryMuscle: string;
  secondaryMuscles: string[];
  frames: UpstreamFrame[];
}

function fail(message: string): never {
  throw new Error(message);
}

function mapMuscle(slug: string, raw: string): BodyRegion {
  const mapped = BODY_REGION_MAP[raw.trim().toLowerCase()];
  if (!mapped) fail(`unknown upstream muscle "${raw}" for exercise "${slug}"`);
  return mapped;
}

function mapEquipment(slug: string, raw: string): Equipment {
  const mapped = EQUIPMENT_MAP[raw.trim().toLowerCase()];
  if (!mapped) fail(`unknown upstream equipment "${raw}" for exercise "${slug}"`);
  return mapped;
}

async function resolvePackageDir(): Promise<{ root: string; pkg: string }> {
  const root = process.env.UPSTREAM_WORKOUT_GUIDE ?? DEFAULT_UPSTREAM;
  const pkg = path.join(root, PACKAGE_PATH);
  if (existsSync(path.join(pkg, "manifest.json"))) return { root, pkg };
  if (existsSync(path.join(root, "manifest.json"))) return { root, pkg: root };
  fail(
    `upstream manifest.json not found under ${root} (looked in ${pkg} and ${root}). ` +
      `Set UPSTREAM_WORKOUT_GUIDE to the workout-guide checkout.`,
  );
}

function assertPinnedCommit(pkg: string): void {
  let head: string | null = null;
  try {
    head = execFileSync("git", ["-C", pkg, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    head = null;
  }
  if (head && head !== PINNED_COMMIT) {
    fail(`upstream commit ${head} does not match pinned commit ${PINNED_COMMIT}`);
  }
}

function assertEntry(entry: unknown, position: number): UpstreamExercise {
  const e = entry as Partial<UpstreamExercise>;
  if (!e || typeof e !== "object") fail(`upstream manifest[${position}] is not an object`);
  for (const key of ["id", "slug", "name", "equipment", "primaryMuscle"] as const) {
    if (typeof e[key] !== "string" || (e[key] as string).length === 0) {
      fail(`upstream manifest[${position}] is missing a non-empty "${key}"`);
    }
  }
  if (!Array.isArray(e.secondaryMuscles) || e.secondaryMuscles.some((s) => typeof s !== "string")) {
    fail(`upstream manifest[${position}] (${e.slug}) secondaryMuscles must be a string array`);
  }
  if (!Array.isArray(e.frames) || e.frames.length < 2 || e.frames.length > 3) {
    fail(`upstream manifest[${position}] (${e.slug}) must carry 2-3 frames`);
  }
  return e as UpstreamExercise;
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const { pkg } = await resolvePackageDir();
  assertPinnedCommit(pkg);

  const manifestRaw: unknown = JSON.parse(await readFile(path.join(pkg, "manifest.json"), "utf8"));
  if (!Array.isArray(manifestRaw)) fail("upstream manifest.json is not an array");

  const artRoot = path.join(repoRoot, "apps", "web", "static", "art");
  if (artRoot !== path.join(repoRoot, "apps/web/static/art")) fail("art output path is not the expected static/art folder");
  await rm(artRoot, { recursive: true, force: true });
  await mkdir(artRoot, { recursive: true });

  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  const catalogue: unknown[] = [];
  const artManifest: unknown[] = [];
  let levelGaps = 0;

  for (let i = 0; i < manifestRaw.length; i++) {
    const exercise = assertEntry(manifestRaw[i], i);
    const { slug } = exercise;
    if (seenIds.has(exercise.id)) fail(`duplicate upstream id "${exercise.id}"`);
    if (seenSlugs.has(slug)) fail(`duplicate upstream slug "${slug}"`);
    seenIds.add(exercise.id);
    seenSlugs.add(slug);

    const primary = mapMuscle(slug, exercise.primaryMuscle);
    const secondary = [
      ...new Set(exercise.secondaryMuscles.map((m) => mapMuscle(slug, m))),
    ].filter((m) => m !== primary);
    const level = LEVEL_MAP[slug];
    if (!level) levelGaps++;

    const entry = {
      id: exercise.id,
      slug,
      name: exercise.name,
      aliases: [] as string[],
      primaryMuscles: [primary],
      secondaryMuscles: secondary,
      equipment: mapEquipment(slug, exercise.equipment),
      ...(level ? { level } : {}),
      artId: slug,
      frames: exercise.frames.length,
      instructions: [] as string[],
      tips: [] as string[],
    };
    const parsedEntry = v.safeParse(ExerciseCatalogueEntrySchema, entry);
    if (!parsedEntry.success) {
      fail(`catalogue entry for "${slug}" failed schema: ${parsedEntry.issues.map((x) => x.message).join("; ")}`);
    }
    catalogue.push(entry);

    const frames = [...exercise.frames].sort((a, b) => a.index - b.index);
    frames.forEach((frame, position) => {
      if (frame.format !== "svg") fail(`frame ${frame.path} for "${slug}" is not svg`);
      if (frame.index !== position + 1) fail(`frames for "${slug}" are not contiguous from 1`);
      if (typeof frame.path !== "string" || frame.path.length === 0) fail(`frame ${position} for "${slug}" has no path`);
    });

    for (const frame of frames) {
      const sourcePath = path.join(pkg, frame.path);
      if (!path.resolve(sourcePath).startsWith(path.resolve(pkg) + path.sep)) {
        fail(`frame path "${frame.path}" escapes the upstream package`);
      }
      if (!existsSync(sourcePath)) fail(`upstream art file missing: ${frame.path}`);
      // Ship the upstream PNG rendition (owner choice, 2026-12-12): the PNGs
      // are the pack's own renders of the same frames and read softer at
      // small sizes than the traced SVG paths. The white silhouette is
      // presented in the active theme's colour by ExerciseArt (inverted
      // on light surfaces), so the shipped files stay byte-identical to
      // upstream and the change note says copied, not converted.
      const pngRelativePath = frame.path.replace(/\.svg$/, ".png");
      if (pngRelativePath === frame.path) fail(`frame ${frame.path} for "${slug}" has no .png rendition`);
      const pngSourcePath = path.join(pkg, pngRelativePath);
      if (!existsSync(pngSourcePath)) fail(`upstream PNG frame missing: ${pngRelativePath}`);
      const png = await readFile(pngSourcePath);
      if (png.length < 4 || png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) {
        fail(`upstream frame ${pngRelativePath} is not a PNG`);
      }

      const destDir = path.join(artRoot, slug);
      await mkdir(destDir, { recursive: true });
      const destPath = path.join(destDir, `frame-${frame.index}.png`);
      await writeFile(destPath, png);

      const row = {
        artId: slug,
        upstreamPath: pngRelativePath,
        sourceUrl: `${REPO_URL}/blob/${PINNED_COMMIT}/${PACKAGE_PATH}/${pngRelativePath}`,
        licence: LICENCE,
        licenceUrl: LICENCE_URL,
        attribution: ATTRIBUTION,
        frameCount: frames.length,
        bytes: png.length,
        change: CHANGE,
      };
      const parsedRow = v.safeParse(ArtManifestRowSchema, row);
      if (!parsedRow.success) {
        fail(`art manifest row for ${frame.path} failed schema: ${parsedRow.issues.map((x) => x.message).join("; ")}`);
      }
      artManifest.push(row);
    }
  }

  for (const licenceFile of ["LICENSE-ASSETS", "ATTRIBUTION.md"]) {
    const source = path.join(pkg, licenceFile);
    if (!existsSync(source)) fail(`upstream licence file missing: ${licenceFile} (art must never ship without its licence text)`);
    await cp(source, path.join(artRoot, licenceFile));
  }

  const sharedSrc = path.join(repoRoot, "packages", "shared", "src");
  await writeFile(path.join(sharedSrc, "catalogue.generated.json"), `${JSON.stringify(catalogue, null, 2)}\n`, "utf8");
  await writeFile(path.join(sharedSrc, "art-manifest.generated.json"), `${JSON.stringify(artManifest, null, 2)}\n`, "utf8");

  console.log(
    `catalogue:import imported ${catalogue.length} exercises, ${artManifest.length} art frames ` +
      `from ${pkg} at ${PINNED_COMMIT}; level omitted for ${levelGaps}/${catalogue.length} exercises (no curated level map entries).`,
  );
}

main().catch((error: unknown) => {
  console.error(`catalogue:import failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});