// One version source: root package.json. Every distributed shell mirrors
// it in the format its toolchain requires; this check fails on drift.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function read(rel: string) {
  return readFile(path.join(root, rel), "utf8");
}

function grab(text: string, re: RegExp, label: string) {
  const m = text.match(re);
  if (!m) throw new Error(`could not find ${label}`);
  return m[1];
}

const expected = JSON.parse(await read("package.json")).version as string;
const sites: Array<[string, string]> = [
  ["apps/web/package.json", grab(await read("apps/web/package.json"), /"version":\s*"([^"]+)"/, "web version")],
  ["apps/server/package.json", grab(await read("apps/server/package.json"), /"version":\s*"([^"]+)"/, "server version")],
  ["packages/shared/package.json", grab(await read("packages/shared/package.json"), /"version":\s*"([^"]+)"/, "shared version")],
  ["apps/web/src-tauri/tauri.conf.json", grab(await read("apps/web/src-tauri/tauri.conf.json"), /"version":\s*"([^"]+)"/, "tauri version")],
  ["apps/web/src-tauri/Cargo.toml", grab(await read("apps/web/src-tauri/Cargo.toml"), /^version\s*=\s*"([^"]+)"/m, "cargo version")],
  ["apps/web/android/app/build.gradle versionName", grab(await read("apps/web/android/app/build.gradle"), /versionName\s+"([^"]+)"/, "android versionName")],
  ["apps/web/src/lib/licences/licence-data.generated.ts APP_VERSION", grab(await read("apps/web/src/lib/licences/licence-data.generated.ts"), /export const APP_VERSION = "([^"]+)"/, "APP_VERSION")],
];

let failed = false;
for (const [where, found] of sites) {
  const ok = found === expected;
  if (!ok) failed = true;
  console.log(`${ok ? "ok" : "MISMATCH"} ${where}: ${found} (root package.json: ${expected})`);
}
if (failed) process.exit(1);
console.log(`All version sites match root package.json ${expected}.`);
