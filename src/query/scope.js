/**
 * Which status files a command is about. Every way of saying it (all, here, below, --project, -F, or
 * nothing) becomes the same thing: a list of files, each with its project and letter.
 */
import os from "node:os";
import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { loadLookup } from "../core/config.js";
import { reportDetail } from "../core/diagnostics.js";
import { findProject } from "../core/find.js";
import { assignLetters } from "../core/names.js";
import { resolveProject } from "./projects.js";

const real = (file) => realpath(file).catch(() => path.resolve(file));
const exists = (file) => stat(file).then(() => true, () => false);

/** Every configured status file, with its project and letter. */
export function configuredFiles(config) {
  const letters = assignLetters(config);
  return config.files.flatMap((project) => project.entries.map((entry) => ({
    project: project.label, letter: letters.get(entry.path), path: entry.path, displayPath: entry.displayPath, label: entry.label ?? null
  })));
}

function scopeOf(kind, files) {
  const keys = new Set(files.map((file) => `${file.project}\n${file.letter}`));
  return {
    kind,
    files,
    has: (project, letter) => keys.has(`${project}\n${letter}`),
    projects: new Set(files.map((file) => file.project))
  };
}

/**
 * The nearest directory, from `cwd` up, with status files that the configuration covers. It stops at the
 * repository root and leaves out the home directory, unless it starts there.
 */
export async function findNearest(config, cwd) {
  const files = [];
  for (const file of configuredFiles(config)) {
    if (await exists(file.path)) files.push({ ...file, directory: await real(path.dirname(file.path)) });
  }
  if (config.statusFile) return files.length ? { directory: files[0].directory, files } : null;
  const home = await real(os.homedir());
  for (let directory = await real(cwd); ;) {
    const matches = files.filter((file) => file.directory === directory);
    if (matches.length) return { directory, files: matches };
    if (await exists(path.join(directory, ".git"))) return null;
    const parent = path.dirname(directory);
    if (parent === directory || directory === home || parent === home) return null;
    directory = parent;
  }
}

/** A status file nearer than anything the configuration covers, which is therefore not used. */
export async function findUncovered(config, nearest, { cwd, configFile }) {
  if (!config.configPath) return null;
  const found = await findProject(cwd, await loadLookup({ cwd, configFile }));
  return found && await real(found.directory) !== nearest?.directory ? found.files[0] : null;
}

/** A files setting for these files, to copy into a configuration. */
function describeAsConfig(files) {
  const home = os.homedir();
  const shorten = (file) => file.startsWith(home + path.sep) ? `~/${path.relative(home, file).split(path.sep).join("/")}` : file;
  const byProject = {};
  for (const file of files) (byProject[file.project] ??= []).push(shorten(file.path));
  return JSON.stringify({ files: byProject }, null, 2).split("\n").slice(1, -1).join("\n");
}

async function hereFiles(config, options, { required }) {
  const nearest = await findNearest(config, options.cwd);
  const uncovered = await findUncovered(config, nearest, options);
  if (uncovered) console.error(`Note: ${path.relative(options.cwd, uncovered) || uncovered} is not in ${config.configPath}, so it is not used.`);
  if (!nearest) {
    if (required) throw new Error("There is no project here that the configuration covers.");
    return null;
  }
  const projects = new Set(nearest.files.map((file) => file.project));
  return { files: configuredFiles(config).filter((file) => projects.has(file.project)), nearest };
}

/**
 * The scope of a command. `query.scope` is all, here, below, project or null; `query.project` the
 * --project value. Without a scope, PSTATUS_PROJECT applies, and otherwise here inside a project and
 * all outside one.
 */
export async function resolveScope(config, query, options) {
  const all = configuredFiles(config);
  let kind = query.scope;
  let spec = query.project;
  if (!kind && !config.statusFile && options.environment?.PSTATUS_PROJECT?.trim()) {
    kind = "project";
    spec = options.environment.PSTATUS_PROJECT.trim();
  }
  if (config.statusFile || kind === "all") return scopeOf("all", all);
  if (kind === "project") {
    const named = new Set(resolveProject(config, spec).map((file) => file.path));
    return scopeOf("project", all.filter((file) => named.has(file.path)));
  }
  if (kind === "below") {
    const shown = [];
    for (const file of all) if (config.shown.has(await real(file.path))) shown.push(file);
    if (shown.length) reportDetail(describeAsConfig(shown));
    return scopeOf("below", shown);
  }
  const here = await hereFiles(config, options, { required: kind === "here" });
  if (here) return { ...scopeOf("here", here.files), nearest: here.nearest };
  // Outside any project, a search of this directory shows what is below it.
  return scopeOf(config.configSource === "built-in" ? "below" : "all", all);
}
