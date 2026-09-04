import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const files = [
  "public/data/course-atlas.json",
  "research/calendar-2026-2027/normalized/site-publication-report.json",
  "research/phase-4c/structured-requirement-generation-report.json",
  "research/phase-4c/structured-ui-readiness-report.json",
];

function withoutVolatileTimestamps(value) {
  if (Array.isArray(value)) return value.map(withoutVolatileTimestamps);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== "generated_at")
    .map(([key, child]) => [key, withoutVolatileTimestamps(child)]));
}

async function substantiveHash() {
  const documents = [];
  for (const path of files) documents.push(withoutVolatileTimestamps(JSON.parse(await readFile(new URL(path, root), "utf8"))));
  return createHash("sha256").update(JSON.stringify(documents)).digest("hex");
}

function generate() {
  const command = process.platform === "win32" ? process.env.ComSpec ?? "cmd.exe" : "pnpm";
  const args = process.platform === "win32" ? ["/d", "/s", "/c", "pnpm data:site"] : ["data:site"];
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
}

generate();
const first = await substantiveHash();
generate();
const second = await substantiveHash();
assert.equal(second, first, "substantive generation hash changed");
console.log(JSON.stringify({ runs: 2, substantive_sha256: second, volatile_fields_excluded: ["generated_at"] }, null, 2));
