// Which proof-lab code produced a receipt: the commit of this checkout and whether it had uncommitted changes.
// It goes inside the signed body, so a reviewer or CI can require a pinned, clean harness when the chain is verified
// (prove.js --verify --require-harness <commit>), instead of restricting how a run is started.
// Limit: the code reports on itself. Code that was changed to lie here would not be caught; a run that must be
// independent of the author belongs in CI, with a key the author cannot read.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const COMMIT = /^[0-9a-f]{40}$/;
const GIT_TIMEOUT_MS = 10000;

// Anything that cannot be told is "unknown" and dirty, so it never satisfies --require-harness.
export function readHarnessState(root = ROOT) {
  // GIT_DIR and friends would point git at another repository, so none of them is inherited.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")));
  // cwd: Windows looks for a bare program name in the working directory first, so it is the checkout, not the caller's.
  const git = args => execFileSync("git", ["-C", root, ...args], { cwd: root, encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"], timeout: GIT_TIMEOUT_MS }).trim();
  try {
    const commit = git(["rev-parse", "HEAD"]);
    if (!COMMIT.test(commit)) return { commit: "unknown", dirty: true };
    return { commit, dirty: git(["status", "--porcelain", "--untracked-files=normal"]) !== "" };
  } catch {
    return { commit: "unknown", dirty: true };
  }
}

// Read as this module loads, so it describes the code this process runs: a long-lived queue worker keeps running that
// code even if the checkout moves before its first job.
const LOADED = Object.freeze(readHarnessState());
export const harnessState = () => ({ ...LOADED });
