/**
 * add: a new item at the end of one status file. The scope must come down to one file: --project with
 * one file, -F, or the status file of the directory you are in.
 */
import { shownPath as shown } from "../core/paths.js";
import { addItem } from "../core/item.js";
import { cleanText } from "../core/tags.js";
import { findUncovered } from "../query/scope.js";


/** The status file that add writes to, before anything is read. */
async function target({ config, scope, query, options }) {
  if (scope.kind === "here" && scope.nearest) return scope.nearest.files[0].path;
  if (config.statusFile || (scope.kind === "project" && scope.files.length === 1)) return scope.files[0].path;
  if (scope.kind === "project") {
    throw new Error(`${scope.files[0].project} has ${scope.files.length} status files. Say which one, such as --project ${scope.files[0].project}:0. Run pstatus projects to see them.`);
  }
  if (query.scope === "all" || query.scope === "below") throw new Error(`add needs one status file, and ${query.scope} has more. Use --project, or run it in the directory of the status file.`);
  const uncovered = await findUncovered(config, null, options);
  if (uncovered) {
    const advice = config.scanRoots.length ? "Add its directory to scan there" : "Add it to files there";
    throw new Error(`${shown(uncovered, options.cwd)} is not in ${config.configPath}, so pstatus would not show the item. Nothing was added. ${advice}, or use -c to select another configuration.`);
  }
  throw new Error("There is no status file here, so nothing was added. Create one with: pstatus init");
}

export default [{
  name: "add", takes: "file", changes: true, text: true, json: true,
  usage: "add TEXT... [tags]", summary: "Add an item at the end of the status file",
  check: ({ args, query }) => {
    if (query.words.length || query.terms.length || query.next || query.where || query.query) throw new Error("add takes no items. To say which file, use --project or -F.");
    if (!cleanText(args.join(" "))) throw new Error('The item needs some text, for example: pstatus add "Fix the login page" ETA:15m');
  },
  target,
  run({ docs, target: file, args, options }) {
    const doc = docs.find((candidate) => candidate.path === file);
    const item = addItem(doc, args.join(" "));
    return { kind: "add", item, file: shown(file, options.cwd), dryRun: options.dryRun };
  }
}];
