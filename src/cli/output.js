/**
 * Printing what an action returned: as text for people, or with --json for scripts.
 */
import { shownPath } from "../core/paths.js";
import { recordOf } from "../core/snapshot.js";
import { printable } from "../core/tags.js";
import { reportWarning } from "../core/diagnostics.js";
import { paint } from "./paint.js";


function describeTags(item) {
  // A decoded value with a space in it would read as a tag and a word, so it is quoted.
  const show = (value) => /[\s:"]/.test(value) ? JSON.stringify(value) : value;
  return Object.entries(item.metadata).map(([key, value]) => `${key}:${[value].flat().map(show).join(",")}`).join(" ");
}

export function formatTitle(item) {
  return item.label ? `${item.label}: ${item.title}` : item.title;
}

/** One line for an item: its name, date, status, title, checklist progress and tags. */
export function formatItem(item, { idWidth = 0, showFile = false } = {}) {
  const progress = item.checklist.length ? ` (${item.derived.checklistCompleted}/${item.checklist.length})` : "";
  const extras = [describeTags(item), showFile ? `[${item.source.file}]` : ""].filter(Boolean).join(" ");
  return [
    `  ${printable(item.identifiers[0]).padEnd(idWidth)}`,
    paint(item.date, "dim"),
    paint(item.status.padEnd(7), item.status),
    printable(formatTitle(item)) + progress + (extras ? `  ${paint(printable(extras), "dim")}` : "")
  ].join("  ");
}

/** The items as JSON: their data, as in the snapshot, with their project. */
function jsonItems(items) {
  return items.map((item) => ({ project: item.doc.project, ...recordOf(item) }));
}

/** Warnings about the files of a scope. Each starts with the name of its file. */
export function printWarnings(warnings, scope) {
  const files = scope.files.map((file) => file.displayPath);
  for (const warning of warnings) {
    if (files.some((file) => warning.startsWith(`${file}:`) || warning.startsWith(`${file} `))) reportWarning(printable(warning));
  }
}

function printList({ items, scope, by }, { cwd }) {
  if (!items.length) {
    if (by !== "scope") return console.log(by === "next" ? "Nothing is ready next: no open item is unclaimed with everything it needs done." : "No matching items.");
    const projects = [...scope.projects].join(", ");
    const where = scope.kind === "here" ? ` in ${scope.files.map((file) => shownPath(file.path, cwd)).join(", ")}` : scope.kind === "below" ? " in or below this directory" : "";
    return console.log(scope.files.length ? `${printable(projects || "Nothing")}: nothing open${where}.` : "No status files in or below this directory. Start with: pstatus init");
  }
  const projects = [...new Set(items.map((item) => item.doc.project))];
  projects.forEach((project, index) => {
    const own = items.filter((item) => item.doc.project === project);
    const files = scope.files.filter((file) => file.project === project);
    const shown = [...new Set((files.length ? files : own.map((item) => item.doc)).map((file) => shownPath(file.path, cwd)))];
    if (index) console.log("");
    //console.log(`${paint(printable(project), "bold")}  ${paint(printable(shown.join(", ")), "dim")}`);
    console.log(`${paint(printable(project), "bold")}`);
    const idWidth = Math.max(...own.map((item) => item.identifiers[0].length));
    //for (const item of own) console.log(formatItem(item, { idWidth, showFile: shown.length > 1 }));
    for (const item of own) console.log(formatItem(item, { idWidth, showFile: false }));
  });
}

function printShow({ items, by }, options) {
  if (!items.length) return printList({ items, by, scope: { files: [], projects: new Set() } }, options);
  items.forEach((item, index) => {
    if (index) console.log("");
    console.log(`${paint(printable(item.doc.project), "bold")}  ${paint(printable(shownPath(item.doc.path, options.cwd)), "dim")}`);
    console.log(formatItem(item));
    if (item.body) console.log(`\n${item.body.split("\n").map((line) => `  ${printable(line)}`).join("\n")}`);
  });
}

function printChange(result) {
  const count = result.lines.length;
  if (result.dryRun) {
    console.log(`Would change ${count} ${count === 1 ? "item" : "items"}:`);
    for (const line of result.lines) console.log(`  ${line}`);
    console.log("Nothing was changed, because of --dry-run.");
    return;
  }
  for (const line of result.lines) console.log(line);
  if (count > 1) console.log(`${result.changed.length} of ${count} items changed.`);
  for (const note of result.notes ?? []) console.log(note);
}

function printAdd({ item, file, dryRun }) {
  const tags = describeTags(item);
  console.log(`${dryRun ? "Would add" : "Added"} ${item.identifiers[0]} to ${file}: ${printable(item.title)}${tags ? `  (tags: ${tags})` : ""}`);
}

/** Print an action's result. */
export function printResult(result, options) {
  const json = (value) => console.log(JSON.stringify(value, null, 2));
  if (result.kind === "query") return json(result.result);
  if (options.json) {
    if (result.kind === "list" || result.kind === "show") return json(jsonItems(result.items));
    if (result.kind === "change") return json({ action: result.action, dry_run: result.dryRun, changed: result.changed, unchanged: result.unchanged });
    if (result.kind === "add") return json({ action: "add", dry_run: result.dryRun, item: result.item.identifiers[0], file: result.file, title: result.item.title });
    if (result.kind === "nothing") return json({ action: result.action, dry_run: options.dryRun, changed: [], unchanged: [] });
  }
  if (result.kind === "lines") for (const line of result.lines) console.log(line);
  else if (result.kind === "list") printList(result, options);
  else if (result.kind === "show") printShow(result, options);
  else if (result.kind === "change") printChange(result);
  else if (result.kind === "add") printAdd(result);
  else if (result.kind === "nothing") console.log(result.message);
}
