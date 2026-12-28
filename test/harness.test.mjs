// The harness stamp: which proof-lab code produced a receipt, signed, and required by verify on request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyChain, writeReceipt } from "../src/chain.js";
import { harnessState, readHarnessState } from "../src/harness.js";

const KEY = Buffer.from("unit-test-key-not-a-secret-0123456789", "utf8");
const PINNED = "a".repeat(40);

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "proof-harness-"));
  t.after(async () => {
    for (const name of await readdir(dir)) await chmod(join(dir, name), 0o644).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

const receipt = harness => ({
  verdict: "PASS", app: null, bug: null, revision: "e5ec1a11e78c", ...(harness ? { harness } : {}),
  at: "2026-01-01T00:00:00.000000000Z", checks: [], pageErrors: [], screenshot: null, error: null, next: [],
});

const problemsFor = async (t, harness, requireHarness) => {
  const dir = await tempDir(t);
  await writeReceipt(receipt(harness), { key: KEY, dir });
  return (await verifyChain(dir, KEY, { requireHarness })).problems;
};

test("a clean harness at the required commit verifies", async t => {
  assert.deepEqual(await problemsFor(t, { commit: PINNED, dirty: false }, PINNED), []);
});

test("another commit, uncommitted changes or no harness fails the requirement", async t => {
  for (const harness of [{ commit: "b".repeat(40), dirty: false }, { commit: PINNED, dirty: true }, null]) {
    const problems = await problemsFor(t, harness, PINNED);
    assert.equal(problems.length, 1, JSON.stringify(harness));
    assert.match(problems[0], /not produced by a clean harness/);
  }
});

test("without a requirement, any harness and an older receipt without one still verify", async t => {
  assert.deepEqual(await problemsFor(t, { commit: "unknown", dirty: true }, ""), []);
  assert.deepEqual(await problemsFor(t, null, ""), []);
});

test("a folder that is not a git checkout reads as unknown and dirty", async t => {
  assert.deepEqual(readHarnessState(await tempDir(t)), { commit: "unknown", dirty: true });
});

test("the state follows the checkout: clean after a commit, dirty after an edit", async t => {
  const dir = await tempDir(t);
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  await writeFile(join(dir, "a.txt"), "one");
  git("add", "a.txt");
  git("commit", "-q", "-m", "one");
  assert.deepEqual(readHarnessState(dir), { commit: git("rev-parse", "HEAD"), dirty: false });
  await writeFile(join(dir, "b.txt"), "two");
  assert.equal(readHarnessState(dir).dirty, true);
});

test("harnessState reads this checkout, and a caller cannot change what later callers get", () => {
  const first = harnessState();
  assert.match(first.commit, /^([0-9a-f]{40}|unknown)$/);
  first.commit = "changed";
  assert.notEqual(harnessState().commit, "changed");
});

test("verify refuses a --require-harness value that is not a full commit hash", async t => {
  const prove = fileURLToPath(new URL("../src/prove.js", import.meta.url));
  const keyFile = join(await tempDir(t), "test.key");
  await writeFile(keyFile, KEY, { mode: 0o600 });
  const env = { ...process.env };
  delete env.PROOF_LAB_KEY;
  const refused = [
    [["--require-harness", "abc123"], /full 40-character/],
    [["--require-harness"], /full 40-character/],
    [[`--require-harness=${PINNED}`], /full 40-character/],
    [[`--expect-head=${PINNED}`], /as a separate argument/],
  ];
  for (const [flags, message] of refused) {
    assert.throws(() => execFileSync(process.execPath, [prove, "--verify", "--key-file", keyFile, ...flags], { env, stdio: "pipe" }),
      error => error.status === 2 && message.test(String(error.stderr)), flags.join(" "));
  }
});
