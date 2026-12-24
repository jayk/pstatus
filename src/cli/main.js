/**
 * Every command runs the same way:
 *
 *   arguments -> scope -> load -> select -> action -> write -> snapshot -> output
 *
 * An action that changes items gets its files locked first, and the files are read again under the lock,
 * so that two commands at once take turns. Nothing is written if anything fails.
 */
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { STATUS_FILE_ENV, loadConfig, loadRecursiveConfig } from "../core/config.js";
import { configureDiagnostics, reportWarning } from "../core/diagnostics.js";
import { replaceFile, withLocks } from "../core/files.js";
import { changedDocs } from "../core/item.js";
import { loadFiles } from "../core/load.js";
import { buildSnapshot, readSnapshot, saveSnapshot, scopedSnapshot } from "../core/snapshot.js";
import { currentUser } from "../core/user.js";
import { actionNamed } from "../actions/index.js";
import { resolveScope } from "../query/scope.js";
import { selectItems } from "../query/select.js";
import { parseArgs } from "./args.js";
import { printResult, printWarnings } from "./output.js";

/** The most items that one change may touch: --max, or else PSTATUS_MAX. Null for no limit. */
function changeLimit(max, environment) {
  if (max !== null) return { limit: max, source: "--max" };
  const setting = (environment.PSTATUS_MAX ?? "").trim();
  if (!setting) return { limit: null };
  if (!/^[1-9]\d*$/.test(setting)) throw new Error(`PSTATUS_MAX must be a whole number above 0, not "${setting}".`);
  return { limit: Number(setting), source: "PSTATUS_MAX" };
}

function checkOptions(action, options) {
  const name = action?.name ?? "list";
  if (options.dryRun && !action?.changes && name !== "edit") throw new Error("--dry-run only works with actions that change items, such as: pstatus A2 done --dry-run");
  if (options.max !== null && !action?.changes) throw new Error("--max only works with actions that change items, such as: pstatus login done --max 3");
  if (options.json && action && !action.changes && !action.json) throw new Error(`--json does not work with ${name}. It works for listing, showing and changing items.`);
}

/** -F, or PSTATUS_STATUS_FILE, stands in for the configuration. Only init may name a file that does not exist yet. */
async function useStatusFile(query, action, options) {
  if (query.statusFile && options.configFile) throw new Error("-F and -c cannot be combined: -F uses one status file instead of a configuration.");
  if (query.statusFile) process.env[STATUS_FILE_ENV] = path.resolve(options.cwd, query.statusFile);
  const file = !options.configFile && process.env[STATUS_FILE_ENV];
  if (!file) return null;
  const resolved = path.resolve(options.cwd, file);
  const info = await stat(resolved).catch(() => null);
  if (!info && action?.name !== "init") throw new Error(`The status file ${resolved} does not exist. Create it with: pstatus -F ${resolved} init`);
  if (info && !info.isFile()) throw new Error(`${resolved} is not a file.`);
  return resolved;
}

/** The selected items, checked against what the action takes. Returns a result instead when there is nothing to do. */
function choose(context, loaded) {
  const { action, scope, query, previous, options } = context;
  const projects = scopedSnapshot(context.snapshot, scope.files).projects;
  const selection = selectItems({ docs: loaded.docs, previous, scope, query, projects });
  const name = action?.name ?? (selection.items?.length === 1 ? "show" : "list");
  if (selection.items === null) {
    if (action) throw new Error(`The --query result is not a list of items, so there is nothing to ${name}. Nothing was changed.`);
    return { result: { kind: "query", result: selection.result } };
  }
  const { items, by } = selection;
  const takes = actionNamed(name).takes;
  if (actionNamed(name).changes) {
    if (by === "scope") throw new Error(`Say which items, for example: pstatus A2 ${name}${name === "title" ? ' "new text"' : ""}. Run pstatus to see the items.`);
    if (by === "search" && options.max === null) {
      const [word] = [...query.words, ...query.terms];
      throw new Error(`There is no item named "${word}". To change every item that matches the search words, add --max N. To search for this text: pstatus -q ${word}`);
    }
    const { limit, source } = changeLimit(options.max, context.environment);
    if (limit !== null && items.length > limit) throw new Error(`This selects ${items.length} items, more than ${limit} (${source}). Nothing was changed.`);
  }

  if (takes === "items" && !items.length) {
    return { result: { kind: "nothing", action: name, message: query.next ? "Nothing is ready next, so nothing was changed." : "No items match, so nothing was changed." } };
  }
  if (takes === "one" && items.length !== 1) {
    throw new Error(items.length ? `${name} works on one item at a time, and this selects ${items.length}. Nothing was changed.` : "No items match.");
  }
  return { action: actionNamed(name), items, by };
}

async function runAction(context, loaded) {
  const needsItems = !context.action || ["any", "items", "one"].includes(context.action.takes);
  const chosen = needsItems ? choose(context, loaded) : { action: context.action, items: [], by: "scope" };
  if (chosen.result) return chosen.result;
  return chosen.action.run({ ...context, ...chosen, docs: loaded.docs });
}

/** The files that a change locks: add's file, the named items' files, or every file of the scope. */
async function filesToLock(context, loaded) {
  if (context.action.target) return [context.target = await context.action.target(context)];
  const chosen = choose(context, loaded);
  return chosen.by === "name" ? [...new Set(chosen.items.map((item) => item.doc.path))] : context.scope.files.map((file) => file.path);
}

export async function main(argv, { cwd = process.cwd(), environment = process.env } = {}) {
  const request = parseArgs(argv);
  const options = { ...request.options, cwd, environment };
  configureDiagnostics(options);
  if (options.version) return console.log(JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")).version);
  const action = options.help ? actionNamed("help") : request.action ? actionNamed(request.action) : null;
  const args = options.help && request.action ? [request.action] : request.args;
  checkOptions(action, options);
  if (action && !action.args && !action.text && args.length && !options.help) {
    throw new Error(`${action.name} takes nothing after it, so "${args[0]}" does not belong there. The items come first: pstatus ${args[0]} ${action.name}`);
  }
  options.statusFile = await useStatusFile(request.query, action, options);
  const base = { action, args, query: request.query, options, environment };
  if (action?.takes === "none") {
    const { words, terms, where, query, next, scope } = request.query;
    if (!options.help && (words.length || terms.length || where || query || next || (scope && scope !== "file"))) throw new Error(`${action.name} does not use a query, so put nothing before it.`);
    return printResult(await action.run(base), options);
  }

  const config = request.query.scope === "below" ? await loadRecursiveConfig({ cwd, configFile: options.configFile }) : await loadConfig({ cwd, configFile: options.configFile });
  let who = null;
  const user = () => who ??= currentUser({ as: options.as, environment, config, cwd });
  const context = { ...base, config, user, scope: await resolveScope(config, request.query, options), previous: await readSnapshot(config) };
  action?.check?.(context);

  let loaded = await loadFiles(config);
  context.snapshot = buildSnapshot(config, loaded, context.previous);
  let result;
  if (action?.changes) {
    result = await withLocks(await filesToLock(context, loaded), async () => {
      loaded = await loadFiles(config);
      const outcome = await runAction(context, loaded);
      if (!options.dryRun) for (const doc of changedDocs(loaded.docs)) await replaceFile(doc.path, doc.working, doc.content);
      return outcome;
    });
    if (!options.dryRun) loaded = await loadFiles(config);
  } else {
    result = await runAction(context, loaded);
  }
  try {
    await saveSnapshot(config, buildSnapshot(config, loaded, context.previous), context.previous);
  } catch (error) {
    reportWarning(`the snapshot could not be saved: ${error.message}`);
  }
  if (result.kind === "list" || result.kind === "show") printWarnings(context.snapshot.warnings, context.scope);
  printResult(result, options);
}
