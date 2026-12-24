/**
 * edit: open the status file in the editor, at the item's first line, as `$EDITOR +LINE file`.
 */
import { spawn } from "node:child_process";
import { shownPath } from "../core/paths.js";

/** The editor to use: VISUAL, then EDITOR, then vi, as most command-line tools do. */
export function editorCommand(environment = process.env) {
  return (environment.VISUAL || environment.EDITOR || "vi").trim();
}

/** Run the editor through the shell, so a setting such as "code --wait" or "emacs -nw" works. */
export function runEditor(editor, args, environment) {
  const child = process.platform === "win32"
    ? spawn(`${editor} ${args.map((arg) => `"${arg}"`).join(" ")}`, { stdio: "inherit", shell: true, env: environment })
    : spawn("/bin/sh", ["-c", `${editor} "$@"`, editor, ...args], { stdio: "inherit", env: environment });
  return new Promise((resolve, reject) => {
    child.on("error", (error) => reject(new Error(`Could not start the editor "${editor}": ${error.message}`)));
    child.on("exit", (status, signal) => resolve(signal ? 1 : status));
  });
}

export default [{
  name: "edit", takes: "one", changes: false,
  summary: "Open the status file in $VISUAL or $EDITOR, at the item",
  check: ({ args, options }) => {
    if (args.length) throw new Error('edit opens the item in your editor, and takes nothing after it. To change the title, use: pstatus A2 title "new text"');
    if (options.json) throw new Error("--json does not work with edit, which opens an editor.");
  },
  async run({ items, options, environment }) {
    const [item] = items;
    const line = item.location.line + 1;
    const editor = editorCommand(environment);
    if (options.dryRun) return { kind: "lines", lines: [`Would run: ${editor} +${line} ${shownPath(item.doc.path, options.cwd)}`] };
    const interactive = options.isInteractive ?? (process.stdin.isTTY && process.stdout.isTTY);
    if (!interactive && !options.force) {
      throw new Error("edit opens an editor, which needs a terminal. From a script, use title, tag or a status action instead, or add --force to run the editor anyway.");
    }
    const code = await runEditor(editor, [`+${line}`, item.doc.path], environment);
    if (code !== 0) throw new Error(`The editor "${editor}" exited with ${code}. Set VISUAL or EDITOR to choose another.`);
    return { kind: "none" };
  }
}];
