/**
 * Keeps the developer's shell out of the tests. Importing this module, which every test
 * file does first, removes from process.env everything that changes what pstatus does or
 * prints, so tests that run pstatus in-process, or start it without an env, see none of it:
 * - every PSTATUS_ variable;
 * - FORCE_COLOR, which node --test sets on a terminal, and which makes Node warn when it
 *   meets NO_COLOR;
 * - HOME and XDG_DATA_HOME, so a personal pstatus.conf or snapshot is never read. Data
 *   goes to a fresh temporary directory instead.
 */
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

for (const key of Object.keys(process.env)) {
  if (key.startsWith("PSTATUS_") || key === "FORCE_COLOR") delete process.env[key];
}
process.env.HOME = "/nonexistent";
process.env.XDG_DATA_HOME = mkdtempSync(path.join(os.tmpdir(), "pstatus-test-data-"));
process.env.NO_COLOR = "1";

/** The clean environment, with a test's own settings on top. */
export function cleanEnv(overrides = {}) {
  return { ...process.env, ...overrides };
}
