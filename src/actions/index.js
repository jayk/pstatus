/**
 * Every action, by name. An action says what it takes from the query, and the pipeline checks that:
 *
 *   any    the selected items, also none (list, show)
 *   items  one or more selected items (done, claim, tag, ...)
 *   one    exactly one selected item (title, rm, edit)
 *   file   one status file, from the scope (add)
 *   scope  the scope's files, not single items (board, projects)
 *   none   nothing from the query (init, config, help, ...)
 *
 * `changes` says that it changes items, so the files are locked and written. `text` says that every word
 * after it is its text. `check(context)` finds mistakes in its args before anything is read.
 */
import add from "./add.js";
import board from "./board.js";
import config from "./config.js";
import editor from "./editor.js";
import init from "./init.js";
import shell from "./shell.js";
import show from "./show.js";
import status from "./status.js";
import text from "./text.js";
import { helpText } from "../cli/help.js";

const help = {
  name: "help", takes: "none", args: true,
  usage: "help [ACTION]", summary: "This help, or the help for one action",
  run: async ({ args, options }) => ({ kind: "lines", lines: [await helpText(ACTIONS, args[0] ?? null, options)] })
};

export const ACTIONS = [...show, ...status, ...text, ...editor, ...add, ...board, ...init, ...config, ...shell, help];
const byName = new Map(ACTIONS.map((action) => [action.name, action]));

/** The action with this name, in any case, or undefined. */
export function actionNamed(name) {
  return byName.get(String(name).toLowerCase());
}
