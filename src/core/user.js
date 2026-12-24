import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cleanText } from "./tags.js";

const exec = promisify(execFile);

/**
 * Who is making a change, for claims: --as, then PSTATUS_USER, then user in the configuration,
 * then git's user.name, then the login name.
 */
export async function currentUser({ as = null, environment = process.env, config = null, cwd = process.cwd() } = {}) {
  for (const value of [as, environment.PSTATUS_USER, config?.user]) {
    const name = cleanText(value ?? "");
    if (name) return name;
  }
  try {
    const name = cleanText((await exec("git", ["config", "user.name"], { cwd, timeout: 2000 })).stdout);
    if (name) return name;
  } catch {
    // Without git, or without a name in it, the login name is used.
  }
  return os.userInfo().username;
}

/** Whether a change to an item that someone else has claimed is refused, rather than only warned about. */
export function failsOnClaimed(config, environment = process.env) {
  const setting = (environment.PSTATUS_FAIL_EDIT_ON_CLAIMED ?? "").trim().toLowerCase();
  return ["1", "true", "yes"].includes(setting) || config?.failEditOnClaimed === true;
}
