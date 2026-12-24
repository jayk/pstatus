import os from "node:os";
import path from "node:path";
import { assignLetters } from "../core/names.js";

/**
 * Every configured status file, with the ways --project can name it on its own: the project's name when
 * it has only this file, then name:number, counted from 0 in the order of the configuration, then name:label.
 */
export function projectFiles(config) {
  const letters = assignLetters(config);
  return config.files.flatMap((project) => project.entries.map((entry, index) => ({
    project: project.label,
    index,
    label: entry.label ?? null,
    path: entry.path,
    displayPath: entry.displayPath,
    letter: letters.get(entry.path) ?? null,
    forms: [
      ...(project.entries.length === 1 ? [project.label] : []),
      `${project.label}:${index}`,
      ...(entry.label ? [`${project.label}:${entry.label}`] : [])
    ]
  })));
}

/** The path of a file as -p shows it, with ~ for the home directory. */
function shownPath(file) {
  const home = os.homedir();
  return file === home || file.startsWith(`${home}${path.sep}`) ? `~${file.slice(home.length)}` : file;
}

/** The lines of `pstatus projects`: each status file, then the ways to name it, separated by tabs. */
export function projectFileLines(config, keep = () => true) {
  return projectFiles(config).filter(keep).map((file) => [shownPath(file.path), ...file.forms].join("\t"));
}

const LIST_ADVICE = "Run pstatus all projects to see the projects and their files.";

/**
 * The status files that a --project value names: a whole project by its name, or one of its files in
 * any of the forms that `pstatus projects` shows for it. Case does not matter. A name that fits no file
 * is an error.
 */
export function resolveProject(config, spec) {
  const files = projectFiles(config);
  const wanted = spec.toLowerCase();
  const project = files.filter((file) => file.project.toLowerCase() === wanted);
  if (project.length) return project;
  const found = files.filter((file) => file.forms.some((form) => form.toLowerCase() === wanted));
  if (found.length === 1) return found;
  if (found.length > 1) {
    throw new Error(`--project ${spec} fits ${found.length} status files: ${found.map((file) => file.forms.join(" / ")).join(", ")}. Use one that fits only one.`);
  }
  throw new Error(`No project or status file is named ${spec}. ${LIST_ADVICE}`);
}
