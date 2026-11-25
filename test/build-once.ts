import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtCliVar, tempRootVar } from "./cli-harness.ts";

/**
 * Builds dist/ from the current sources once per test run, before any test
 * file starts, and makes the one folder every test's temp folders go under.
 * Both reach the test files through the environment they inherit. The build
 * script deletes dist/ first, so a stale build can never be the one under test.
 */
export function globalSetup(): void {
  const repo = join(import.meta.dirname, "..");
  const build = spawnSync("npm", ["run", "build"], { cwd: repo, encoding: "utf8" });
  assert.equal(build.status, 0, `npm run build failed:\n${build.stdout}${build.stderr}`);
  process.env[builtCliVar] = join(repo, "dist", "cli.js");
  process.env[tempRootVar] = mkdtempSync(join(tmpdir(), "cairnlint-ts-run-"));
}

/**
 * Removes the run's temp folder after every test has finished, passed or
 * failed. A test may leave a folder read-only, so each folder gets its write
 * permission back first, or its contents could not be deleted.
 */
export function globalTeardown(): void {
  const root = process.env[tempRootVar];
  if (root === undefined) {
    return;
  }

  chmodSync(root, 0o700);
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) {
      chmodSync(join(entry.parentPath, entry.name), 0o700);
    }
  }
  rmSync(root, { recursive: true, force: true });
}
