/**
 * list, show and projects: the actions that only look. They hand what they found to the output.
 */
import { projectFileLines } from "../query/projects.js";

const list = {
  name: "list", takes: "any", changes: false, json: true,
  summary: "One line per item, by project. The default when more than one item is selected",
  run: ({ items, scope, by }) => ({ kind: "list", items, scope, by })
};

const show = {
  name: "show", takes: "any", changes: false, json: true,
  summary: "Each item with its notes and checklist. The default when one item is selected",
  run: ({ items, scope, by }) => ({ kind: "show", items, scope, by })
};

const projects = {
  name: "projects", takes: "scope", changes: false,
  summary: "Each status file, with the names that --project takes, separated by tabs",
  run: ({ config, scope }) => {
    const paths = new Set(scope.files.map((file) => file.path));
    return { kind: "lines", lines: projectFileLines(config, (file) => paths.has(file.path)) };
  }
};

export default [list, show, projects];
