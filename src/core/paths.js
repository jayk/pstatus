import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

/** Where this platform keeps application data, with a pstatus folder in it. */
export function dataHome({ environment = process.env, platform = process.platform, home = os.homedir() } = {}) {
  if (platform === "win32") return path.join(environment.LOCALAPPDATA || path.join(home, "AppData", "Local"), "pstatus");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "pstatus");
  const configured = environment.XDG_DATA_HOME;
  // The XDG specification says to ignore relative paths.
  return path.join(configured && path.isAbsolute(configured) ? configured : path.join(home, ".local", "share"), "pstatus");
}

/** A readable folder name that stays unique when two directories share a name. */
export function dataFolderName(directory, identity = directory) {
  const name = path.basename(directory).replace(/[^\p{L}\p{N}._-]+/gu, "-") || "root";
  return `${name}-${createHash("sha256").update(identity).digest("hex").slice(0, 8)}`;
}

export function usesToken(value, token) {
  return value === token || value.startsWith(`${token}/`) || value.startsWith(`${token}\\`);
}

/** Resolve a configured path. `$cwd`, `$data` and `~` may start it; other relative paths start at `base`. */
export function resolvePath(value, { base, cwd, data, home = os.homedir() }) {
  for (const [token, directory] of [["$cwd", cwd], ["$data", data], ["~", home]]) {
    if (usesToken(value, token)) return path.join(directory, value.slice(token.length));
  }
  return path.resolve(base, value);
}

/** A path as it is shown: relative to the current directory. */
export function shownPath(file, cwd) {
  const relative = path.relative(cwd, file);
  return relative.includes(path.sep) && !relative.startsWith("..") ? `./${relative}` : relative;
}
