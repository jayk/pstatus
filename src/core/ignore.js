import os from "node:os";
import path from "node:path";

export const IGNORE_ENV = "PSTATUS_IGNORE";
export const DEFAULT_IGNORE = ["node_modules", "bower_components", "venv", "site-packages", "__pycache__", "Pods"];

function toSlashes(file) {
  return file.split(path.sep).join("/");
}

function globToRegex(glob) {
  return glob.replace(/\*\*\/|\*\*|\*|\?|[^*?]+/g, (part) => {
    if (part === "**/") return "(?:.*/)?";
    if (part === "**") return ".*";
    if (part === "*") return "[^/]*";
    if (part === "?") return "[^/]";
    return part.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
  });
}

function compilePattern(source, home) {
  const ignored = !source.startsWith("!");
  let pattern = toSlashes(ignored ? source : source.slice(1)).replace(/^\.\//, "");
  if (pattern === "~" || pattern.startsWith("~/")) pattern = toSlashes(home) + pattern.slice(1);
  if (pattern.length > 1) pattern = pattern.replace(/\/+$/, "");
  if (!pattern) return null;
  const isAbsolute = pattern.startsWith("/") || /^[A-Za-z]:\//.test(pattern);
  return { ignored, regex: new RegExp(`${isAbsolute ? "^" : "(?:^|/)"}${globToRegex(pattern)}$`) };
}

/**
 * Build the rules for which directories and files to skip. The last matching pattern wins,
 * and a pattern that starts with "!" brings something back.
 */
export function createIgnore(patterns = DEFAULT_IGNORE, { home = os.homedir() } = {}) {
  const rules = patterns.map((pattern) => compilePattern(pattern, home)).filter(Boolean);
  const decide = (target) => rules.findLast((rule) => rule.regex.test(toSlashes(target)))?.ignored;

  return {
    /** Whether this exact file or directory is ignored. */
    matches: (target) => decide(target) === true,

    /** Whether to skip a directory found while searching downward. Hidden ones are skipped unless a "!" pattern names them. */
    skipsChild: (directory) => decide(directory) ?? path.basename(directory).startsWith("."),

    /** Whether a directory, or any directory that contains it, is ignored. */
    covers(directory) {
      let current = path.resolve(directory);
      while (true) {
        if (decide(current) === true) return true;
        const parent = path.dirname(current);
        if (parent === current) return false;
        current = parent;
      }
    }
  };
}

/** The configuration's list replaces the defaults; PSTATUS_IGNORE adds to whichever applies. */
export function ignoreFor(configured, environment = process.env) {
  const added = (environment[IGNORE_ENV] || "").split(";").map((pattern) => pattern.trim()).filter(Boolean);
  return createIgnore([...(configured ?? DEFAULT_IGNORE), ...added]);
}
