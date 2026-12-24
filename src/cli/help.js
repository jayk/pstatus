/**
 * pstatus help, and pstatus help ACTION. The actions describe themselves, so the list is always complete.
 */
import path from "node:path";
import { loadConfig, loadLookup } from "../core/config.js";
import { findProject } from "../core/find.js";

/** Say which files and settings apply here. Problems are shown instead of stopping the help. */
async function describeSituation({ cwd, configFile }) {
  const lines = [];
  const add = (label, value) => lines.push(`  ${label.padEnd(17)}${value}`);
  let names = null;
  try {
    const lookup = await loadLookup({ cwd, configFile });
    names = lookup.names;
    const found = await findProject(cwd, lookup);
    add("Status files:", found ? found.files.map((file) => path.relative(cwd, file)).join(", ") : "none here yet. Create one with: pstatus init");
  } catch {
    // The configuration line below explains this.
  }
  try {
    const config = await loadConfig({ cwd, configFile, discover: false });
    add("Configuration:", config.configPath ?? "none, so the built-in settings apply");
    add("Generated files:", config.output);
  } catch (error) {
    add("Configuration:", `cannot be used. ${error.message}`);
  }
  if (names) add("Looks for:", names.join(", "));
  return lines.join("\n");
}

const TAKES = {
  any: "the selected items",
  items: "one or more selected items",
  one: "exactly one selected item",
  file: "one status file: --project with one file, -F, or the one in this directory",
  scope: "the files of the scope",
  none: "nothing from the query"
};

function row(left, right) {
  return `  ${left.padEnd(34)} ${right}`;
}

function actionHelp(action) {
  return [
    `pstatus [query] ${action.usage ?? action.name}`,
    "",
    `  ${action.summary}.`,
    `  It takes ${TAKES[action.takes]}.${action.changes ? " It changes them all, or nothing if anything fails." : ""}`,
    action.text ? "  Every word after it is its text, so put options before it." : null
  ].filter((line) => line !== null).join("\n");
}

export async function helpText(actions, name = null, { cwd = process.cwd(), configFile = null } = {}) {
  if (name) {
    const action = actions.find((candidate) => candidate.name === name.toLowerCase());
    if (!action) throw new Error(`There is no action named ${name}. Run pstatus help to see them.`);
    return actionHelp(action);
  }
  return `pstatus keeps the todos and status of your projects in Markdown files next to your work.

  pstatus [query] [action [args]] [options]

The query says which items, and the action what to do with them. Without an action, pstatus shows the
items: in full for one item, as a list for more.

GETTING STARTED

  cd my-project
  pstatus init                       Create STATUS.md with an example, and open it in $EDITOR
  pstatus add "test the signup page" ETA:30m type:test
  pstatus                            List what is open, with a name for each item
  pstatus A1 done                    Complete item A1
  pstatus board --edit -o            Open a board in the browser where you can do all this
  pstatus init --global ~/src        Cover every project below ~/src, so that
  pstatus all                        lists all of them from anywhere

THIS DIRECTORY

${await describeSituation({ cwd, configFile })}

QUERY: WHICH FILES

${row("all", "Every status file in the configuration")}
${row("here", "The project that this directory belongs to (the default inside one)")}
${row("below", "Status files in this directory and below, whatever the configuration says")}
${row("--project NAME", "A project, or one of its files: pan, api, api:1, api:Backend")}
${row("-F FILE", "Only this status file, without a configuration")}

QUERY: WHICH ITEMS

${row("A2  web/2  LOGIN-7", "Items by name. Names work from anywhere")}
${row("signup  type:test  eta:1h", "Search words: text, or tag:value. All must match")}
${row("-q WORD", "A search word that is also an action or query word, such as -q done")}
${row("--where EXPR", "Items for which a DTL expression about $item is true")}
${row("--query EXPR", "A DTL expression over $.items and $.projects; items, or JSON")}
${row("next", "The first TODO item nobody has claimed, with its needs: items DONE")}
${row("--done", "Include finished items")}

ACTIONS

${actions.map((action) => row(action.usage ?? action.name, action.summary)).join("\n")}

  pstatus help ACTION says more about one action.

OPTIONS

${row("-c FILE", "Use this configuration")}
${row("--json", "Print items and changes as JSON")}
${row("--dry-run", "Do the action, print what would change, and write nothing")}
${row("--force", "Take over or release someone else's claim, or change their items")}
${row("--as NAME", "Who you are, for claims (or PSTATUS_USER, the user setting, git)")}
${row("--max N", "Change nothing if more than N items are selected")}
${row("-v, -vv, -S", "Say more about which files are used, or no warnings at all")}

  Options can go anywhere, except after add, title, tag and untag, where every word is text.
  Changing items found by search words needs --max on the command line.

ENVIRONMENT

${row("PSTATUS_PROJECT", "As --project, unless the query has a scope")}
${row("PSTATUS_STATUS_FILE", "As -F, unless the query has a scope")}
${row("PSTATUS_USER", "As --as")}
${row("PSTATUS_MAX", "As --max, for every change")}
${row("PSTATUS_FAIL_EDIT_ON_CLAIMED", "Set to 1 to refuse changes to someone else's items without --force")}
${row("PSTATUS_CONFIG", "The configuration file, as with -c")}
${row("PSTATUS_FILES", "File names to look for, separated by semicolons")}
${row("PSTATUS_IGNORE", "More directories or files to ignore, separated by semicolons")}
${row("PSTATUS_PASSWORD", "A password for board --edit and board --serve")}

CONFIGURATION

  With a configuration, pstatus uses the status files that it covers and no others. It has either
  scan, with directories to search, or files, with status files by project. Without one, pstatus
  searches the project that you are in. The configuration is, in this order:
    1. -c FILE  2. -F FILE or PSTATUS_STATUS_FILE  3. PSTATUS_CONFIG  4. ~/pstatus.conf
    5. pstatus.conf in this directory  6. the built-in settings
  A configuration that is found but cannot be used is an error. pstatus config --show says which
  one applies, and pstatus config --print-default prints every setting to start one from.

A status file is Markdown. A part that starts with a line of --- and then a date belongs to pstatus:

  ---
  2026-12-16 TODO: Test the signup page ETA:30m type:test
  Notes, as long as you like.
  - [x] Create an account

Every other part is yours, and pstatus leaves it alone. More: https://github.com/jayk/pstatus`;
}
