// Measure the catalogue index and shipped art sizes against the M2 budgets.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

const CATALOGUE_GZIP_BUDGET = 400_000; // 400 KB, decimal as in the plan examples.
const ART_BUDGET = 200_000; // 200 KB raw.

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : ((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function p95(sorted: number[]): number {
  // Nearest-rank percentile.
  return sorted[Math.max(0, Math.ceil(0.95 * sorted.length) - 1)]!;
}

function stats(values: number[]): { count: number; min: number; median: number; p95: number; max: number; total: number } {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0] ?? 0,
    median: median(sorted),
    p95: p95(sorted),
    max: sorted[sorted.length - 1] ?? 0,
    total: sorted.reduce((sum, n) => sum + n, 0),
  };
}

function fmt(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dir, "..");
  const cataloguePath = path.join(repoRoot, "packages/shared/src/catalogue.generated.json");
  const artRoot = path.join(repoRoot, "apps/web/static/art");
  if (!existsSync(cataloguePath)) throw new Error(`missing ${cataloguePath}; run bun run catalogue:import first`);
  if (!existsSync(artRoot)) throw new Error(`missing ${artRoot}; run bun run catalogue:import first`);

  const catalogueRaw = await readFile(cataloguePath);
  const catalogueGzip = gzipSync(catalogueRaw).length;
  const catalogue: Record<string, unknown>[] = JSON.parse(catalogueRaw.toString("utf8"));
  const levelOmitted = catalogue.filter((entry) => !("level" in entry)).length;

  const frameSizes: number[] = [];
  const perExercise = new Map<string, number>();
  for (const folder of await readdir(artRoot, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    let exerciseTotal = 0;
    for (const file of await readdir(path.join(artRoot, folder.name), { withFileTypes: true })) {
      if (!file.isFile() || !/^frame-\d+\.svg$/.test(file.name)) continue;
      const size = (await stat(path.join(artRoot, folder.name, file.name))).size;
      frameSizes.push(size);
      exerciseTotal += size;
    }
    if (exerciseTotal > 0) perExercise.set(folder.name, exerciseTotal);
  }
  if (frameSizes.length === 0) throw new Error("no shipped art frames found under apps/web/static/art");

  const frameStats = stats(frameSizes);
  const exerciseSizes = [...perExercise.values()];
  const exerciseStats = stats(exerciseSizes);
  const worstExercise = [...perExercise.entries()].sort((a, b) => b[1] - a[1])[0]!;
  const overBudget = [...perExercise.entries()].filter(([, bytes]) => bytes > ART_BUDGET).sort((a, b) => b[1] - a[1]);
  const catalogueVerdict = catalogueGzip <= CATALOGUE_GZIP_BUDGET ? "PASS" : "FAIL";
  const frameVerdict = frameStats.max <= ART_BUDGET ? "PASS" : "FAIL";
  const summedVerdict = overBudget.length === 0 ? "PASS" : "FAIL";

  const lines = [
    "# M2 catalogue budget evidence",
    "",
    "Measured by `scripts/measure-catalogue.ts` from the generated catalogue index",
    "and the shipped SVG frames (raw bytes on disk).",
    "",
    `Upstream pin: workout-guide commit aac599224bb9780305239607ef98540b7e0ce389.`,
    "",
    "## Counts",
    "",
    "| Measure | Value |",
    "| --- | --- |",
    `| Catalogue exercises | ${catalogue.length} |`,
    `| Shipped art frames | ${frameStats.count} |`,
    `| Frames per exercise | ${catalogue.length > 0 ? frameStats.count / catalogue.length : 0} |`,
    `| Exercises with shipped art | ${exerciseStats.count} |`,
    "",
    "## Catalogue index",
    "",
    "| Measure | Bytes | Budget | Verdict |",
    "| --- | --- | --- | --- |",
    `| catalogue.generated.json raw | ${fmt(catalogueRaw.length)} | - | - |`,
    `| catalogue.generated.json gzip | ${fmt(catalogueGzip)} | ${fmt(CATALOGUE_GZIP_BUDGET)} (400 KB) | ${catalogueVerdict} |`,
    "",
    "## Art frames (per shipped SVG file)",
    "",
    "| Measure | Bytes |",
    "| --- | --- |",
    `| Count | ${fmt(frameStats.count)} |`,
    `| Min | ${fmt(frameStats.min)} |`,
    `| Median | ${fmt(frameStats.median)} |`,
    `| p95 | ${fmt(frameStats.p95)} |`,
    `| Max | ${fmt(frameStats.max)} |`,
    `| Total | ${fmt(frameStats.total)} |`,
    "",
    `Largest single frame against the ${fmt(ART_BUDGET)} byte (200 KB) budget: ${frameVerdict}.`,
    "",
    "## Art per exercise (three frames summed)",
    "",
    "| Measure | Bytes |",
    "| --- | --- |",
    `| Count | ${fmt(exerciseStats.count)} |`,
    `| Min | ${fmt(exerciseStats.min)} |`,
    `| Median | ${fmt(exerciseStats.median)} |`,
    `| p95 | ${fmt(exerciseStats.p95)} |`,
    `| Max | ${fmt(exerciseStats.max)} (${worstExercise[0]}) |`,
    `| Total | ${fmt(exerciseStats.total)} |`,
    "",
    `Summed three-frame totals against the ${fmt(ART_BUDGET)} byte (200 KB) per-exercise budget: ${summedVerdict} ` +
      `(${overBudget.length} of ${exerciseStats.count} exercises over budget).`,
    ...(overBudget.length > 0
      ? [
          "",
          `Over-budget exercises (largest first): ${overBudget.map(([slug, bytes]) => `${slug} (${fmt(bytes)})`).join(", ")}.`,
          "",
          "The plan budget needs its M2 revisit on this reading: as single frames every file fits,",
          "but the summed three-frame art for these exercises does not. Frames load on demand,",
          "so no exercise ships in the initial bundle either way.",
        ]
      : []),
    "",
    "## Level gap",
    "",
    `The \`level\` field is omitted for ${levelOmitted} of ${catalogue.length} catalogue entries: no curated`,
    "level map supplied them, so the import records the gap instead of inventing values.",
    "",
    "## Method",
    "",
    "- Median is the middle value (average of the two middle values for even counts).",
    "- p95 is the nearest-rank 95th percentile.",
    "- KB budgets use decimal bytes (400 KB = 400,000 bytes, 200 KB = 200,000 bytes).",
    "",
  ];

  const evidencePath = path.join(repoRoot, "docs/evidence/m2/budget.md");
  await mkdir(path.dirname(evidencePath), { recursive: true });
  await writeFile(evidencePath, lines.join("\n"), "utf8");
  console.log(
    `catalogue:budget wrote docs/evidence/m2/budget.md: index gzip ${catalogueGzip} bytes (${catalogueVerdict} vs 400 KB), ` +
      `${frameStats.count} frames, per-frame median ${frameStats.median} / p95 ${frameStats.p95} / max ${frameStats.max} bytes, ` +
      `per-exercise summed max ${exerciseStats.max} bytes (${summedVerdict} vs 200 KB, ${overBudget.length} over).`,
  );
  if (catalogueVerdict === "FAIL" || frameVerdict === "FAIL") process.exit(1);
}

main().catch((error: unknown) => {
  console.error(`catalogue:budget failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});