/**
 * init: create a status file, a personal configuration (--global), or instructions for agents (--agents).
 */
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { CONFIG_ENV, HOME_CONFIG, loadConfig, loadLookup } from "../core/config.js";
import { localDate } from "../core/text.js";
import { findStatusFiles, repositoryRoot } from "../core/find.js";
import { initAgents } from "./agents.js";

function exampleContent(directory) {
  return `# ${path.basename(directory) || "Status"}

---
${localDate()} TODO: Replace this example with your first item ETA:30m type:example

Write notes here, as long as you like. Each item starts with a line of three dashes.

- [x] Create this file
- [ ] Describe what needs doing
`;
}

/** Run the user's editor, which may be a command with options, and wait for it. */
function openEditor(editor, file) {
  const isWindows = process.platform === "win32";
  const child = isWindows
    ? spawn(`${editor} "${file}"`, { shell: true, stdio: "inherit" })
    : spawn("sh", ["-c", `${editor} "$1"`, "sh", file], { stdio: "inherit" });
  return new Promise((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
}

/** Explain when pstatus would not show the new file, which is otherwise hard to find out. */
async function findObstacle(file, { cwd, configFile }) {
  const directory = path.dirname(file);
  const config = await loadConfig({ cwd: directory, configFile: configFile && path.resolve(cwd, configFile) }).catch(() => null);
  if (!config || config.files.some((project) => project.paths.includes(file))) return null;
  if (config.configPath && !config.scanRoots.length) return `${config.configPath} lists its files one by one. Add this one to files there, or pstatus will not use it.`;

  const { names, ignore } = await loadLookup({ cwd, configFile });
  if (!names.some((name) => path.resolve(cwd, name) === file || path.join(directory, name) === file)) {
    return `pstatus does not look for files named ${path.basename(file)}. It looks for ${names.join(", ")}. Set PSTATUS_FILES to add a name.`;
  }
  if (ignore.covers(directory) || ignore.matches(file)) return "this file matches an ignore pattern, so pstatus will not show it.";
  const [first] = await findStatusFiles(directory, { names, ignore });
  if (first && first !== file) return `pstatus uses ${path.basename(first)} in this directory, so it will not show this file.`;
  return config.configPath ? `${config.configPath} does not scan this directory. Add it to scan there, or pstatus will not use this file.` : null;
}

/** The repository's .gitignore when it does not mention the lock files yet, or null outside a repository. */
async function gitignoreWithoutLocks(directory) {
  const root = await repositoryRoot(directory);
  if (!root) return null;
  const file = path.join(root, ".gitignore");
  return (await readFile(file, "utf8").catch(() => "")).includes(".plock") ? null : file;
}

/** Create a status file with an example. An existing file is never changed. */
export async function initStatusFile(name, { cwd = process.cwd(), configFile = null, environment = process.env, isInteractive = process.stdin.isTTY && process.stdout.isTTY, quiet = false } = {}) {
  const lookup = await loadLookup({ cwd, configFile });
  const [present] = name ? [] : await findStatusFiles(cwd, lookup);
  // A second file would hide the first one.
  if (present) throw new Error(`${path.basename(present)} already exists, so nothing was changed. Add to it with: pstatus add "text"`);
  const fileName = name ?? lookup.names[0];
  const file = path.resolve(cwd, fileName);
  const directory = path.dirname(file);
  if (!(await stat(directory).catch(() => null))?.isDirectory()) throw new Error(`The directory ${directory} does not exist.`);

  try {
    // "wx" fails if anything is there already, also when it appears at the last moment.
    await writeFile(file, exampleContent(directory), { flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`${fileName} already exists, so nothing was changed. Add to it with: pstatus add "text"`);
    throw error;
  }

  console.log(`Created ${fileName} with an example item.`);
  const obstacle = await findObstacle(file, { cwd, configFile });
  if (obstacle) console.error(`Note: ${obstacle}`);
  const ignoreFile = await gitignoreWithoutLocks(directory);
  if (ignoreFile && !quiet) console.error(`Tip: add *.plock to ${path.relative(cwd, ignoreFile) || ignoreFile}. pstatus writes a short-lived ${path.basename(file)}.plock while it changes the file.`);

  const editor = environment.VISUAL || environment.EDITOR;
  // Without a terminal, for example in a script, an editor would wait forever.
  if (!quiet && editor && isInteractive) {
    if (!await openEditor(editor, file)) console.error(`Could not open it with ${editor}. The file is there and you can edit it yourself.`);
    return;
  }
  console.log('Edit it in any text editor, or use: pstatus add "text"');
}

/** Create a personal configuration that covers every project below the given directories. */
export async function initGlobalConfig(directories, { cwd = process.cwd(), environment = process.env } = {}) {
  if (!directories.length) throw new Error("Say where your projects are, for example: pstatus init --global ~/src");
  const home = environment.HOME || environment.USERPROFILE || os.homedir();
  const scan = [];
  for (const name of directories) {
    const directory = path.resolve(cwd, name);
    if (!(await stat(directory).catch(() => null))?.isDirectory()) throw new Error(`The directory ${directory} does not exist.`);
    const relative = path.relative(home, directory);
    const isBelowHome = !relative.startsWith("..") && !path.isAbsolute(relative);
    scan.push(isBelowHome ? ["~", ...relative.split(path.sep)].filter(Boolean).join("/") : directory);
  }

  const file = path.join(home, HOME_CONFIG);
  try {
    await writeFile(file, `${JSON.stringify({ scan, dashboard: "$data/dashboard.html" }, null, 2)}\n`, { flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`${file} already exists, so nothing was changed. Edit it to change which directories are searched.`);
    throw error;
  }
  console.log(`Created ${file}, which covers every project below ${scan.join(", ")}.`);
  if (environment[CONFIG_ENV]) console.error(`Note: ${CONFIG_ENV} is set, so pstatus uses ${environment[CONFIG_ENV]} instead.`);
  console.log("See everything with: pstatus all");
}

export default [{
  name: "init", takes: "none", args: true,
  usage: "init [FILE] | init --global DIR... | init --agents", summary: "Create a status file, a configuration for every project below some directories, or instructions for coding agents",
  async run({ args, options }) {
    const [first, ...rest] = args;
    if (first === "--global") await initGlobalConfig(rest, options);
    else if (first === "--agents") {
      if (rest.length) throw new Error("init --agents takes no other arguments.");
      await initAgents(options);
    } else if (first?.startsWith("-")) throw new Error(`init does not know the option ${first}.`);
    else if (rest.length) throw new Error("init creates one file at a time.");
    else {
      if (first && options.statusFile) throw new Error(`init creates the file given with -F, so leave out "${first}".`);
      await initStatusFile(first ?? options.statusFile ?? null, options);
    }
    return { kind: "none" };
  }
}];
