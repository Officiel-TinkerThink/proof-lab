// prune: delete old files from a receipts directory so it does not grow without end.
// Usage: node src/lab.js prune [--older-than <days>] [--receipts <dir>] [--all] [--dry-run] [--json]
// By default only screenshots and evidence files go: receipts stay, so the chain still verifies. --all also deletes the
// receipts themselves, whatever their age, and the next run starts a new chain.
// Only files with a name the lab writes are touched. Age is read from that name, not from the file's times.
import { chmod, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EVIDENCE_SUFFIX, LAB_FILE_NAME, LOCK_TIMEOUT_MS, withChainLock } from "./chain.js";
import { runCli } from "./cli.js";
import { isMainModule, parseCli } from "./spec/util.js";

export const KEEP_DAYS_ENV = "PROOF_LAB_KEEP_DAYS";
export const DEFAULT_KEEP_DAYS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLI_OPTIONS = { "older-than": { type: "string" }, receipts: { type: "string" }, all: { type: "boolean" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } };

// A whole number of days, 0 or more. Anything else throws: a typed mistake must never delete more than was meant.
export function parseDays(text, name) {
  if (!/^\d{1,5}$/.test(text)) throw new Error(`${name} takes a whole number of days, 0 or more`);
  return Number(text);
}

// "2026-01-02T03-04-05-123000000Z-..." as milliseconds since 1970.
const writtenAt = file => Date.parse(`${file.slice(0, 10)}T${file.slice(11, 13)}:${file.slice(14, 16)}:${file.slice(17, 19)}.${file.slice(20, 23)}Z`);

const isExtra = file => file.endsWith(".png") || file.endsWith(EVIDENCE_SUFFIX);

export async function prune({ dir, days = DEFAULT_KEEP_DAYS, all = false, dryRun = false, now = Date.now() }) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return { removed: [], failed: [] };
    throw error;
  }
  const cutoff = now - days * DAY_MS;
  const doomed = entries
    .filter(entry => entry.isFile() && LAB_FILE_NAME.test(entry.name))
    .map(entry => entry.name)
    .filter(file => all || (isExtra(file) && writtenAt(file) <= cutoff))
    .sort();
  if (dryRun || doomed.length === 0) return { removed: doomed, failed: [] };
  // Inside the chain lock, so --all never removes the head a run is linking to.
  return withChainLock(dir, LOCK_TIMEOUT_MS, async () => {
    const removed = [];
    const failed = [];
    for (const file of doomed) {
      const path = join(dir, file);
      try {
        await chmod(path, 0o644); // the lab writes read-only files, which Windows cannot delete
        await rm(path);
        removed.push(file);
      } catch (error) {
        if (error.code === "ENOENT") continue; // another prune got there first
        failed.push(file);
      }
    }
    return { removed, failed };
  });
}

export async function main(args, { defaultReceipts }) {
  const values = parseCli(args, CLI_OPTIONS);
  const days = values["older-than"] === undefined ? DEFAULT_KEEP_DAYS : parseDays(values["older-than"], "--older-than");
  if (values.all && values["older-than"] !== undefined) throw new Error("--all deletes everything: do not combine it with --older-than");
  const { removed, failed } = await prune({ dir: values.receipts ?? defaultReceipts, days, all: values.all, dryRun: values["dry-run"] });
  if (values.json) {
    console.log(JSON.stringify({ dryRun: Boolean(values["dry-run"]), removed, failed }, null, 2));
  } else {
    const what = values.all ? "lab files, receipts included" : `screenshots and evidence files older than ${days} days`;
    console.log(`${values["dry-run"] ? "would delete" : "deleted"} ${removed.length} ${what}${failed.length ? `; ${failed.length} could not be deleted` : ""}`);
  }
  return failed.length ? 2 : 0;
}

if (isMainModule(import.meta.url)) {
  await runCli(() => main(process.argv.slice(2), { defaultReceipts: process.env.PROOF_LAB_RECEIPTS ?? join(fileURLToPath(new URL("..", import.meta.url)), "receipts") }));
}
