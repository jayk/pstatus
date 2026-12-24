import os from "node:os";
import path from "node:path";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { createIgnore } from "./ignore.js";

export const FILES_ENV = "PSTATUS_FILES";
export const DEFAULT_FILE_NAMES = ["STATUS.md", "TODO.md", ".pstatus.md", ".todo", ".pstatus"];

// Headings that say what the file is, not which project it belongs to.
const GENERIC_HEADING = /^(?:project |my )?(?:status|to[- ]?dos?|tasks?|notes?)(?: list)?:?$/i;

/** File names to look for, in order. Explicit config names take precedence over the environment. */
export function statusFileNames(environment = process.env, configured = null) {
  if (configured?.length) return configured;
  const names = (environment[FILES_ENV] || "").split(";").map((name) => name.trim()).filter(Boolean);
  return names.length ? names : DEFAULT_FILE_NAMES;
}

/** Status files directly inside one directory, in lookup order. */
export async function findStatusFiles(directory, { names = statusFileNames(), ignore = createIgnore() } = {}) {
  const files = [];
  const seen = new Set();
  for (const name of names) {
    const file = path.join(directory, name);
    if (ignore.matches(file)) continue;
    try {
      if (!(await stat(file)).isFile()) continue;
      const real = await realpath(file);
      if (seen.has(real)) continue;
      seen.add(real);
      files.push(file);
    } catch {
      // Missing or unreadable files are simply not candidates.
    }
  }
  return files;
}

async function exists(file) {
  return stat(file).then(() => true, () => false);
}

/**
 * Find the nearest directory, starting at `cwd`, that holds a status file.
 * The search ends at the repository root and does not pick up files in the
 * home directory or above, unless it started there. Ignored directories are passed over.
 */
export async function findProject(cwd = process.cwd(), { names = statusFileNames(), home = os.homedir(), ignore = createIgnore() } = {}) {
  let directory = path.resolve(cwd);
  while (true) {
    const files = ignore.covers(directory) ? [] : await findStatusFiles(directory, { names, ignore });
    if (files.length) return { directory, files };
    if (await exists(path.join(directory, ".git"))) return null;

    const parent = path.dirname(directory);
    if (parent === directory || directory === home || parent === home) return null;
    directory = parent;
  }
}

function headingName(content) {
  const preamble = content.split(/^---[ \t]*\r?$/m, 1)[0];
  const heading = /^#[ \t]+(.+?)[ \t]*\r?$/m.exec(preamble)?.[1];
  return heading && !GENERIC_HEADING.test(heading) ? heading : null;
}

/** Find every directory below `root`, including itself, that holds status files. Ignored directories are not entered. */
export async function findProjectsBelow(root, { names = statusFileNames(), ignore = createIgnore() } = {}) {
  const nested = names.filter((name) => /[\\/]/.test(name));
  const plain = names.filter((name) => !nested.includes(name)).map((name) => name.toLowerCase());

  const visit = async (directory) => {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    // Only look closer when the listing holds a candidate. Case is ignored because some file systems do.
    const present = new Set(entries.map((entry) => entry.name.toLowerCase()));
    const mayMatch = nested.length > 0 || plain.some((name) => present.has(name));
    const files = mayMatch ? await findStatusFiles(directory, { names, ignore }) : [];

    const children = entries
      .filter((entry) => entry.isDirectory() && !ignore.skipsChild(path.join(directory, entry.name)))
      .map((entry) => entry.name)
      .sort();
    const below = await Promise.all(children.map((child) => visit(path.join(directory, child))));
    return [...(files.length ? [{ directory, files }] : []), ...below.flat()];
  };
  return visit(path.resolve(root));
}

/** The project name from the first file with a telling heading, or null. */
export async function readProjectName(files) {
  for (const file of files) {
    const name = headingName(await readFile(file, "utf8").catch(() => ""));
    if (name) return name;
  }
  return null;
}

/** The root of the Git repository around a directory, or null outside one. */
export async function repositoryRoot(directory) {
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    if (await stat(path.join(current, ".git")).catch(() => null)) return current;
    if (path.dirname(current) === current) return null;
  }
}
