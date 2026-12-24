/**
 * shell-init and notify: a hook for ~/.bashrc that says what is open whenever you cd into a project.
 */
import path from "node:path";
import { realpath } from "node:fs/promises";
import { loadConfig, loadLookup } from "../core/config.js";
import { readText } from "../core/files.js";
import { parseStatusFile } from "../core/parse.js";
import { printable } from "../core/tags.js";
import { findNearest } from "../query/scope.js";
import { paint } from "../cli/paint.js";

/** Bash code that reports open items when the prompt appears in a new directory. */
function shellCode(names) {
  return `__pstatus_prompt() {
  local last_status=$?
  [[ "$PWD" == "\${__PSTATUS_PWD-}" ]] && return $last_status
  __PSTATUS_PWD=$PWD
  local default_names='${names.join(";").replaceAll("'", "'\\''")}' names name
  IFS=';' read -ra names <<< "\${PSTATUS_FILES:-$default_names}"
  for name in "\${names[@]}"; do
    name="\${name#"\${name%%[![:space:]]*}"}"
    name="\${name%"\${name##*[![:space:]]}"}"
    if [[ -n "$name" && -f "$PWD/$name" ]]; then
      command pstatus notify -S
      break
    fi
  done
  return $last_status
}
if [[ "\${PROMPT_COMMAND[*]-}" != *__pstatus_prompt* ]]; then
  if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
    PROMPT_COMMAND=(__pstatus_prompt "\${PROMPT_COMMAND[@]}")
  else
    PROMPT_COMMAND="__pstatus_prompt\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
  fi
fi`;
}


/** File names that can have open items: the configured ones, or those that a scan looks for. */
async function namesToNotice(options) {
  const config = await loadConfig({ cwd: options.cwd, configFile: options.configFile });
  if (config.scanRoots.length) return (await loadLookup({ cwd: options.cwd, configFile: options.configFile })).names;
  return [...new Set(config.files.flatMap((project) => project.paths.map((file) => path.basename(file))))];
}

/** One line about the open items in exactly this directory, or nothing. */
async function notify(options) {
  const config = await loadConfig({ cwd: options.cwd, configFile: options.configFile });
  const nearest = await findNearest(config, options.cwd);
  if (nearest?.directory !== await realpath(options.cwd)) return [];
  const open = [];
  for (const file of nearest.files) {
    open.push(...parseStatusFile(await readText(file.path), file.path).records.filter((record) => record.status !== "DONE"));
  }
  if (!open.length) return [];
  if (open.length === 1) {
    const [record] = open;
    return [`${paint(`${record.status}:`, record.status)} ${record.date} ${printable(record.title)}`];
  }
  const counts = ["WIP", "BLOCKED"].map((status) => [open.filter((record) => record.status === status).length, status])
    .filter(([count]) => count).map(([count, status]) => `${count} ${status}`);
  return [`${paint(`${open.length} todos found`, "TODO")}${counts.length ? ` (${counts.join(", ")})` : ""}`];
}

export default [
  {
    name: "shell-init", takes: "none", summary: "Print the cd hook for ~/.bashrc: eval \"$(pstatus shell-init)\"",
    run: async ({ options }) => ({ kind: "lines", lines: [shellCode(await namesToNotice(options))] })
  },
  {
    name: "notify", takes: "none", summary: "What the cd hook runs: one line about the open items here",
    run: async ({ options }) => ({ kind: "lines", lines: await notify(options) })
  }
];
