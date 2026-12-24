import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { loadConfig } from "../src/core/config.js";
import { startBoardServer } from "../src/web/server.js";
import { dataHome } from "../src/core/paths.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");

async function workspace(files) {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-builtin-")));
  const root = path.join(base, "work"), data = path.join(base, "data");
  await mkdir(root);
  const write = async (name, content = `---\n2026-12-12: TODO: in ${name}.\n`) => {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), content);
  };
  for (const name of files) await write(name);
  const env = cleanEnv({ PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_IGNORE: "", XDG_DATA_HOME: data, HOME: "/nonexistent" });
  const run = (args, { cwd = ".", extra = {} } = {}) => exec(process.execPath, [cli, ...args], { cwd: path.join(root, cwd), env: { ...env, ...extra } });
  const load = (options = {}) => loadConfig({ cwd: root, environment: { XDG_DATA_HOME: data }, ...options });
  return { base, root, data, env, write, run, load };
}

const names = (text) => [...text.matchAll(/in (\S+)\.\s/g)].map((match) => match[1]);

test("without a configuration, everything below the current directory is used", async () => {
  const { root, run } = await workspace(["a/STATUS.md", "b/c/.todo", "b/.pstatus", "d/vendor/TODO.md", "node_modules/x/TODO.md", "e/venv/TODO.md", "f/Pods/TODO.md"]);
  const expected = ["a/STATUS.md", "b/.pstatus", "b/c/.todo", "d/vendor/TODO.md"];
  assert.deepEqual(names((await run([])).stdout), expected);
  assert.deepEqual(names((await run(["all"])).stdout), expected);
  assert.deepEqual(names((await run(["all", "project:^a$"])).stdout), ["a/STATUS.md"]);
  // Inside a directory with a status file, only that directory is listed.
  assert.deepEqual(names((await run([], { cwd: "b" })).stdout), ["b/.pstatus"]);
  assert.deepEqual(names((await run(["all"], { cwd: "b" })).stdout), ["b/.pstatus", "b/c/.todo"]);
  assert.deepEqual((await readdir(root)).sort(), ["a", "b", "d", "e", "f", "node_modules"]);
});

test("reports directory-based config selection and lists reads at -vv", async () => {
  const { run } = await workspace(["a/STATUS.md"]);
  const normal = await run([]);
  assert.doesNotMatch(normal.stderr, /configuration/i);

  const verbose = await run(["-v"]);
  assert.match(verbose.stderr, /Configuration: built-in/);

  const veryVerbose = await run(["-vv"]);
  assert.match(veryVerbose.stderr, /Configuration: built-in/);
  assert.match(veryVerbose.stderr, /Reading status file: .*a[\\/]STATUS\.md/);

  const quiet = await run(["-S"]);
  assert.equal(quiet.stderr, "");
});

test("config --show prints the configuration in use and its status files", async () => {
  const { root, run } = await workspace(["a/STATUS.md"]);
  const shown = await run(["config", "--show", "-S"]);
  assert.match(shown.stdout, /Current resolved pstatus configuration/);
  assert.match(shown.stdout, /Selected from: built-in defaults/);
  assert.ok(shown.stdout.includes(path.join(root, "a", "STATUS.md")));
  assert.doesNotMatch(shown.stdout, /"scan"\s*:/);
});

test("discovered and explicitly selected configs use the same configured-project output", async () => {
  const { root, run, write } = await workspace(["STATUS.md", "other/TODO.md"]);
  const configPath = path.join(root, "pstatus.conf");
  await writeFile(configPath, JSON.stringify({
    files: { Misc: ["STATUS.md"], Other: ["other/TODO.md"] },
    output: "$data"
  }));
  // Inside a project, plain commands stay with that project.
  assert.match((await run([])).stdout, /^Misc {2}STATUS\.md\n {2}A1 /);
  assert.doesNotMatch((await run([])).stdout, /Other/);
  assert.equal((await run([])).stdout, (await run(["-c", configPath])).stdout);

  const discovered = await run(["all"]);
  const explicit = await run(["-c", configPath, "all"]);
  assert.equal(discovered.stdout, explicit.stdout);
  assert.match(discovered.stdout, /^Misc\n {2}A1 /m);
  assert.match(discovered.stdout, /^Other\n {2}B1 /m);
});

test("every command reads the files as they are now", async () => {
  const { run, write } = await workspace(["a/STATUS.md"]);
  await run(["all"]);
  await write("new/TODO.md");
  assert.deepEqual(names((await run(["all"])).stdout), ["a/STATUS.md", "new/TODO.md"]);
});

test("generated files go to one data folder per directory", async () => {
  const { root, data, run } = await workspace(["one/app/TODO.md", "two/app/TODO.md"]);
  await run([], { cwd: "one/app" });
  await run([], { cwd: "two/app" });
  const folders = await readdir(path.join(data, "pstatus"));
  assert.equal(folders.length, 2);
  assert.ok(folders.every((name) => /^app-[0-9a-f]{8}$/.test(name)));
  assert.deepEqual((await readdir(path.join(data, "pstatus", folders[0]))).sort(), ["dashboard.html", "pstatus-data.json"]);
  assert.deepEqual(await readdir(path.join(root, "one/app")), ["TODO.md"]);
});

test("the data folder follows each platform's convention", () => {
  const at = (platform, environment = {}) => dataHome({ platform, environment, home: "/h" });
  assert.equal(at("linux"), "/h/.local/share/pstatus");
  assert.equal(at("linux", { XDG_DATA_HOME: "/x" }), "/x/pstatus");
  assert.equal(at("linux", { XDG_DATA_HOME: "relative" }), "/h/.local/share/pstatus");
  assert.equal(at("darwin"), "/h/Library/Application Support/pstatus");
  assert.equal(at("win32", { LOCALAPPDATA: "/local" }), "/local/pstatus");
});

test("the printed configuration works unchanged, here or as a personal configuration", async () => {
  const { base, root, run, load } = await workspace(["a/STATUS.md", "b/TODO.md"]);
  const { stdout } = await run(["config", "--print-default"]);
  const elsewhere = path.join(base, "personal.conf");
  await writeFile(elsewhere, stdout);
  const comparable = ({ configPath, configDisplayPath, configSource, output, dashboard, ...rest }) => rest;
  const builtIn = await load();
  assert.deepEqual(comparable(await load({ configFile: elsewhere })), comparable(builtIn));
  assert.deepEqual(names((await run([], { extra: { PSTATUS_CONFIG: elsewhere } })).stdout), ["a/STATUS.md", "b/TODO.md"]);

  // The shell creates the file before pstatus starts, so an empty one must not matter.
  await writeFile(path.join(root, "pstatus.conf"), "");
  await writeFile(path.join(root, "pstatus.conf"), (await run(["config", "--print-default"])).stdout);
  assert.deepEqual(comparable(await load()), comparable(builtIn));
});

test("'.' means the configuration's directory and $cwd the current one", async () => {
  const { base, root, load, write } = await workspace(["conf/x/TODO.md", "here/STATUS.md", "here/deep/TODO.md"]);
  const conf = path.join(root, "conf/p.conf");
  const paths = async (config, cwd = "here") => {
    await writeFile(conf, JSON.stringify(config));
    return (await load({ configFile: conf, cwd: path.join(root, cwd) })).files.flatMap((project) => project.paths).map((file) => path.relative(root, file));
  };
  assert.deepEqual(await paths({ scan: ["."] }), ["conf/x/TODO.md"]);
  assert.deepEqual(await paths({ scan: ["$cwd"] }), ["here/STATUS.md", "here/deep/TODO.md"]);
  assert.deepEqual(await paths({ scan: ["$cwd", ".", "$cwd/deep"] }), ["here/STATUS.md", "here/deep/TODO.md", "conf/x/TODO.md"]);
  assert.deepEqual(await paths({ files: { Here: ["$cwd/STATUS.md"] } }), ["here/STATUS.md"]);
  assert.deepEqual(await paths({ files: { Here: ["$cwd/STATUS.md"] } }, "conf"), []);
  await write("$cwdx/TODO.md");
  assert.deepEqual(await paths({ scan: ["../$cwdx"] }), ["$cwdx/TODO.md"]);
  await writeFile(conf, JSON.stringify({ scan: ["missing"] }));
  await assert.rejects(load({ configFile: conf }), /scan directory not found/);
  assert.ok(base);
});

test("a configuration has either scan or files, and a scan uses one file per directory", async () => {
  const { root, load, run } = await workspace(["a/STATUS.md", "a/TODO.md", "b/TODO.md"]);
  const conf = path.join(root, "pstatus.conf");
  await writeFile(conf, JSON.stringify({ files: { Mine: ["a/STATUS.md"] }, scan: ["."] }));
  await assert.rejects(load(), /has both scan and files/);
  await writeFile(conf, JSON.stringify({ scan: ["."] }));
  assert.deepEqual((await load()).files.map((project) => [project.label, project.paths.map((file) => path.basename(file))]), [["a", ["STATUS.md"]], ["b", ["TODO.md"]]]);
  assert.match((await run(["all"])).stdout, /^a\n.*in a\/STATUS\.md\./m);
  assert.doesNotMatch((await run(["all"])).stderr, /Ignoring/);
  assert.match((await run(["-v", "all"])).stderr, /Ignoring .*a\/TODO\.md because STATUS\.md is used/);
});

test("project names use telling, unique headings and otherwise the path", async () => {
  const { load, write } = await workspace([]);
  const item = "\n---\n2026-12-12: TODO: x\n";
  await write("STATUS.md", `# TODO${item}`);
  await write("a/STATUS.md", `# Site${item}`);
  await write("b/STATUS.md", `# Site${item}`);
  await write("c/STATUS.md", `# Todo List${item}`);
  await write("d/STATUS.md", `# Todo App${item}`);
  assert.deepEqual((await load()).files.map((project) => project.label), ["work", "a", "b", "c", "Todo App"]);
});

test("an empty directory explains itself, and a wrong configuration path is an error", async () => {
  const { run } = await workspace([]);
  assert.match((await run([])).stdout, /No status files in or below .*pstatus init/);
  assert.match((await run(["all"])).stdout, /No status files in or below .*pstatus init/);
  await assert.rejects(run(["-c", "nope.conf", "all"]), /Configuration file not found/);
  await assert.rejects(run(["all"], { extra: { PSTATUS_CONFIG: "/nope.conf" } }), /Configuration file not found/);
});

test("board opens a page that contains its data", async () => {
  const { base, run } = await workspace(["a/STATUS.md"]);
  const bin = path.join(base, "bin");
  await mkdir(bin);
  await writeFile(path.join(bin, "xdg-open"), `#!/bin/sh\necho "$1" > "${base}/opened"\n`);
  await chmod(path.join(bin, "xdg-open"), 0o755);
  await run(["board", "-o"], { extra: { PATH: `${bin}:${process.env.PATH}` } });
  const opened = new URL((await readFile(path.join(base, "opened"), "utf8")).trim());
  assert.match(await readFile(opened, "utf8"), /PSTATUS_EMBEDDED_DATA=.*in a\/STATUS\.md/);
}, { skip: process.platform !== "linux" });

test("board --edit never offers to create a status file", async () => {
  const { root, load } = await workspace(["sub/TODO.md"]);
  const server = await startBoardServer({ loadConfig: () => load(), select: (config, snapshot) => snapshot, editable: true, port: 0 });
  try {
    const snapshot = await (await fetch(`${server.url}api/snapshot`)).json();
    assert.deepEqual(snapshot.projects.map((project) => [project.name, project.records.length]), [["sub", 1]]);
    assert.deepEqual(await readdir(root), ["sub"]);
  } finally {
    await server.close();
  }
});

test("file_names from the configuration apply to add, list and the bash hook", async () => {
  const { base, root, run } = await workspace([]);
  const conf = path.join(base, "p.conf");
  await writeFile(conf, JSON.stringify({ scan: ["$cwd"], file_names: ["JAY'S.md"] }));
  const extra = { PSTATUS_CONFIG: conf };
  await writeFile(path.join(root, "JAY'S.md"), "");
  await run(["add", "one"], { extra });
  assert.deepEqual(await readdir(root), ["JAY'S.md"]);
  assert.match((await run([], { extra })).stdout, /one/);
  const { stdout } = await run(["shell-init"], { extra });
  const result = await exec("bash", ["-c", `pstatus() { echo "called $1"; }; command() { "$@"; }; ${stdout}\n__pstatus_prompt`], { cwd: root });
  assert.equal(result.stdout, "called notify\n");
});
