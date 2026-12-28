// prune: old screenshots and evidence go, receipts stay and verify; nothing the lab did not write is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyChain, writeReceipt } from "../src/chain.js";
import { main, parseDays, prune } from "../src/prune.js";

const KEY = Buffer.from("unit-test-key-not-a-secret-0123456789", "utf8");
const OLD = "2026-01-01T00:00:00.000000000Z";
const NEW = "2026-01-09T00:00:00.000000000Z";
const NOW = Date.parse("2026-01-10T00:00:00Z");

async function filled(t) {
  const dir = await mkdtemp(join(tmpdir(), "proof-prune-"));
  t.after(async () => {
    for (const name of await readdir(dir)) await chmod(join(dir, name), 0o644).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  for (const at of [OLD, NEW]) {
    await writeReceipt({ verdict: "PASS", app: null, bug: null, revision: "e5ec1a11e78c", at, checks: [], pageErrors: [], screenshot: null, error: null, next: [] },
      { key: KEY, dir, shot: Buffer.from("png"), evidence: "{}\n" });
  }
  await writeFile(join(dir, "notes.png"), "mine");
  return dir;
}

const names = async dir => (await readdir(dir)).sort();
const oldFiles = list => list.filter(name => name.startsWith("2026-01-01"));

test("only old screenshots and evidence are deleted, and the chain still verifies", async t => {
  const dir = await filled(t);
  const { removed, failed } = await prune({ dir, days: 5, now: NOW });
  assert.deepEqual([removed.length, failed], [2, []]);
  const left = await names(dir);
  assert.deepEqual(oldFiles(left).map(name => name.slice(-5)), [".json"]);
  assert.equal(left.filter(name => name.startsWith("2026-01-09")).length, 3);
  assert.ok(left.includes("notes.png"), "a file the lab did not name is never touched");
  const result = await verifyChain(dir, KEY);
  assert.deepEqual([result.problems, result.checked, result.missingEvidence.length], [[], 2, 1]);
});

test("a dry run deletes nothing", async t => {
  const dir = await filled(t);
  const before = await names(dir);
  assert.equal((await prune({ dir, days: 0, dryRun: true, now: NOW })).removed.length, 4);
  assert.deepEqual(await names(dir), before);
});

test("--all deletes receipts too and leaves other files", async t => {
  const dir = await filled(t);
  assert.equal((await prune({ dir, all: true })).removed.length, 6);
  assert.deepEqual(await names(dir), ["notes.png"]);
});

test("a missing directory is nothing to do; a bad number of days is refused", async () => {
  assert.deepEqual(await prune({ dir: join(tmpdir(), "proof-prune-absent-x") }), { removed: [], failed: [] });
  for (const bad of ["", "-1", "1.5", "five"]) assert.throws(() => parseDays(bad, "--older-than"), /whole number/);
  await assert.rejects(main(["--all", "--older-than", "5"], { defaultReceipts: "x" }), /do not combine/);
});
