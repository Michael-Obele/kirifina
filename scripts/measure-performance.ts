// M8 performance budget measurement (plan/ux.md "Performance budgets").
//
// Static mode (default) audits the production build in apps/web/build:
//   - initial shell: index.html + every JS/CSS asset it preloads, gzipped
//     per file and summed (the HTML+CSS+JS needed before first interaction
//     on the SPA fallback page, decision D7);
//   - the latin woff2 font files the CSS references (woff2 is already
//     compressed, so these are counted at raw size; the .woff fallbacks
//     and latin-ext subsets are declared in CSS but a browser only
//     downloads the subset a page's text actually uses);
//   - catalogue index gzip against the 400 KB budget;
//   - art lazy-loading proof: no "/art/" reference and no catalogue id in
//     the initial JS, while the frames exist as separate static files and
//     the "/art/" reference lives in a non-initial chunk.
// Timing mode (--timing) additionally serves the build locally and loads
// "/" in a fresh headless Chrome context three times, reporting the time
// until the Today screen's heading is visible (cold cache each run).
//
// Run after `bun run build` in apps/web:
//   bun scripts/measure-performance.ts [--timing]
import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

const SHELL_BUDGET = 350_000; // 350 KB gzip, decimal as in plan examples.
const CATALOGUE_BUDGET = 400_000; // 400 KB gzip.

function gz(data: Buffer | string): number {
  return gzipSync(data, { level: 9 }).length;
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

type Asset = { rel: string; raw: number; gzip: number };

async function assetOf(buildDir: string, rel: string): Promise<Asset> {
  const data = await readFile(path.join(buildDir, rel));
  return { rel, raw: data.length, gzip: gz(data) };
}

async function main(): Promise<void> {
  const timing = process.argv.includes("--timing");
  const repoRoot = path.resolve(import.meta.dir, "..");
  const buildDir = path.join(repoRoot, "apps/web/build");
  const cataloguePath = path.join(repoRoot, "packages/shared/src/catalogue.generated.json");
  if (!existsSync(path.join(buildDir, "index.html"))) {
    throw new Error("missing apps/web/build/index.html; run bun run build in apps/web first");
  }
  if (!existsSync(cataloguePath)) throw new Error("missing catalogue; run bun run catalogue:import first");

  // --- Initial shell: assets linked from the SPA fallback index.html ---
  const html = await readFile(path.join(buildDir, "index.html"), "utf8");
  const linked = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
  const shellAssets: Asset[] = [];
  for (const rel of linked) {
    const clean = rel.replace(/^\//, "");
    if (existsSync(path.join(buildDir, clean))) shellAssets.push(await assetOf(buildDir, clean));
  }
  const htmlAsset = await assetOf(buildDir, "index.html");
  const shellGzip = shellAssets.reduce((sum, a) => sum + a.gzip, 0) + htmlAsset.gzip;
  const shellRaw = shellAssets.reduce((sum, a) => sum + a.raw, 0) + htmlAsset.raw;

  // --- Fonts: latin woff2 subsets referenced by the shell CSS ---
  const cssAssets = shellAssets.filter((a) => a.rel.endsWith(".css"));
  const latinFonts: Asset[] = [];
  for (const css of cssAssets) {
    const cssText = await readFile(path.join(buildDir, css.rel), "utf8");
    for (const match of cssText.matchAll(/url\((\.\/[^)]+\.woff2)\)/g)) {
      const file = match[1]!.replace(/^\.\//, "");
      const name = path.basename(file);
      if (!name.includes("-latin-") || name.includes("-latin-ext-")) continue; // latin only
      const rel = path.posix.join(path.posix.dirname(css.rel), file);
      if (!latinFonts.some((f) => f.rel === rel) && existsSync(path.join(buildDir, rel))) {
        latinFonts.push(await assetOf(buildDir, rel));
      }
    }
  }
  const fontBytes = latinFonts.reduce((sum, f) => sum + f.raw, 0);
  const shellWithFonts = shellGzip + fontBytes;
  const shellVerdict = shellWithFonts <= SHELL_BUDGET ? "PASS" : "FAIL";

  // --- Catalogue index ---
  const catalogueRaw = await readFile(cataloguePath);
  const catalogueGzip = gz(catalogueRaw);
  const catalogue: { id?: string; slug?: string }[] = JSON.parse(catalogueRaw.toString("utf8"));
  const catalogueVerdict = catalogueGzip <= CATALOGUE_BUDGET ? "PASS" : "FAIL";
  const sampleId = catalogue[0]?.id ?? "";

  // --- Art lazy loading ---
  const shellJsText = (
    await Promise.all(
      shellAssets.filter((a) => a.rel.endsWith(".js")).map((a) => readFile(path.join(buildDir, a.rel), "utf8")),
    )
  ).join("\n");
  const catalogueInShell = sampleId !== "" && shellJsText.includes(sampleId);
  const artRefInShell = shellJsText.includes("/art/");
  const artRoot = path.join(buildDir, "art");
  const artDirs = (await readdir(artRoot, { withFileTypes: true })).filter((d) => d.isDirectory());
  const sampleDir = artDirs.map((d) => d.name).sort()[0]!;
  const sampleFrames: Asset[] = [];
  for (const n of [1, 2, 3]) {
    const rel = path.join("art", sampleDir, `frame-${n}.svg`);
    if (existsSync(path.join(buildDir, rel))) sampleFrames.push(await assetOf(buildDir, rel));
  }
  // Which build chunk references /art/? (must exist, must not be initial)
  const immutableDir = path.join(buildDir, "_app/immutable");
  let artRefChunk: string | null = null;
  async function walk(dir: string): Promise<string[]> {
    const out: string[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await walk(full)));
      else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
    }
    return out;
  }
  for (const file of await walk(immutableDir)) {
    const text = await readFile(file, "utf8");
    if (text.includes("/art/")) {
      artRefChunk = path.relative(buildDir, file);
      break;
    }
  }
  const artLazyOk = !catalogueInShell && !artRefInShell && artRefChunk !== null && sampleFrames.length === 3;

  console.log("# M8 performance budgets");
  console.log("");
  console.log("## Initial shell (apps/web/build/index.html preloads)");
  console.log("");
  console.log("| Asset | Raw bytes | Gzip bytes |");
  console.log("| --- | ---: | ---: |");
  console.log(`| index.html | ${fmt(htmlAsset.raw)} | ${fmt(htmlAsset.gzip)} |`);
  for (const a of [...shellAssets].sort((x, y) => y.gzip - x.gzip)) {
    console.log(`| ${a.rel} | ${fmt(a.raw)} | ${fmt(a.gzip)} |`);
  }
  console.log(`| **Shell subtotal (HTML+CSS+JS preloads)** | **${fmt(shellRaw)}** | **${fmt(shellGzip)}** |`);
  for (const f of latinFonts) console.log(`| ${f.rel} (font, raw) | ${fmt(f.raw)} | - |`);
  console.log(`| **Shell + latin woff2 fonts fetched** | | **${fmt(shellWithFonts)}** |`);
  console.log(`| Budget 350 KB gzip (350,000) | | ${shellVerdict} |`);
  console.log("");
  console.log("## Catalogue index");
  console.log("");
  console.log(`| Entries | ${fmt(catalogue.length)} |`);
  console.log(`| catalogue.generated.json raw | ${fmt(catalogueRaw.length)} |`);
  console.log(`| catalogue.generated.json gzip | ${fmt(catalogueGzip)} (budget 400,000: ${catalogueVerdict}) |`);
  console.log(`| Sample catalogue id "${sampleId}" in initial JS? | ${catalogueInShell ? "YES (FAIL)" : "no"} |`);
  console.log("");
  console.log("## Exercise art lazy loading");
  console.log("");
  console.log(`| Art exercises in build | ${fmt(artDirs.length)} |`);
  console.log(`| Sample exercise | ${sampleDir} |`);
  for (const f of sampleFrames) console.log(`| ${f.rel} | raw ${fmt(f.raw)}, gzip ${fmt(f.gzip)} |`);
  console.log(`| "/art/" reference in initial JS? | ${artRefInShell ? "YES (FAIL)" : "no"} |`);
  console.log(`| Chunk referencing "/art/" | ${artRefChunk ?? "none found (FAIL)"} |`);
  console.log(`| Verdict | ${artLazyOk ? "PASS" : "FAIL"} |`);

  if (timing) {
    console.log("");
    console.log("## Cold start to interactive Today (headless Chrome, local static host)");
    console.log("");
    const runs = await measureColdStart(buildDir);
    if (runs === null) {
      console.log("playwright-core not resolvable here; timing skipped (rerun where it is installed).");
    } else {
      for (const r of runs.ms) console.log(`| run | ${fmt(r)} ms |`);
      console.log(`| median | ${fmt(Math.round(median(runs.ms)))} ms (budget 2000 ms: ${median(runs.ms) < 2000 ? "PASS" : "FAIL"}) |`);
      console.log("");
      console.log("Fetched on first load (run 1):");
      for (const f of runs.fetched) console.log(`- ${f}`);
    }
  }

  console.log("");
  console.log(
    `summary: shell+fonts gzip ${fmt(shellWithFonts)} (${shellVerdict} vs 350 KB), catalogue gzip ${fmt(catalogueGzip)} (${catalogueVerdict} vs 400 KB), art lazy ${artLazyOk ? "PASS" : "FAIL"}.`,
  );
  if (shellVerdict === "FAIL" || catalogueVerdict === "FAIL" || !artLazyOk) process.exit(1);
}

async function measureColdStart(buildDir: string): Promise<{ ms: number[]; fetched: string[] } | null> {
  let chromiumModule: { chromium: { launch: (opts: unknown) => Promise<unknown> } } | null = null;
  try {
    chromiumModule = (await import("playwright-core")) as typeof chromiumModule;
  } catch {
    const cacheHome = process.env.HOME ?? "";
    const glob = new Bun.Glob("playwright-core@*/index.mjs");
    for await (const hit of glob.scan({ cwd: path.join(cacheHome, ".bun/install/cache"), absolute: true })) {
      chromiumModule = (await import(hit)) as typeof chromiumModule;
      break;
    }
  }
  if (chromiumModule === null) return null;
  const { chromium } = chromiumModule;

  const mime: Record<string, string> = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".png": "image/png",
    ".txt": "text/plain",
  };
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
      const file = Bun.file(path.join(buildDir, rel));
      if (await file.exists()) {
        return new Response(file, { headers: { "content-type": mime[path.extname(rel)] ?? "application/octet-stream" } });
      }
      const index = Bun.file(path.join(buildDir, "index.html"));
      return new Response(index, { headers: { "content-type": "text/html" } });
    },
  });
  const exe = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
  const browser = (await chromium.launch(
    existsSync(exe) ? { executablePath: exe, args: ["--no-sandbox"] } : { args: ["--no-sandbox"] },
  )) as {
    newContext: (opts: unknown) => Promise<{
      newPage: () => Promise<{
        on: (ev: string, fn: (res: { url: () => string }) => void) => void;
        goto: (url: string, opts: unknown) => Promise<void>;
        getByText: (text: string) => { waitFor: (opts: unknown) => Promise<void> };
      }>;
      close: () => Promise<void>;
    }>;
    close: () => Promise<void>;
  };
  const ms: number[] = [];
  let fetched: string[] = [];
  try {
    for (let run = 0; run < 3; run++) {
      const ctx = await browser.newContext({ viewport: { width: 412, height: 915 } });
      const page = await ctx.newPage();
      const seen: string[] = [];
      page.on("response", (res) => {
        try {
          const u = new URL(res.url());
          if (u.port === String(server.port)) seen.push(u.pathname);
        } catch {
          // ignore non-parsable urls
        }
      });
      const t0 = Date.now();
      await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: "commit" });
      await page.getByText("Nothing planned for today yet").waitFor({ timeout: 15000 });
      ms.push(Date.now() - t0);
      if (run === 0) fetched = seen;
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.stop(true);
  }
  return { ms, fetched };
}

main().catch((error: unknown) => {
  console.error(`measure-performance failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
