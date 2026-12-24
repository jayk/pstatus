import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { parseArgs } from "../src/cli/args.js";
import { findProject } from "../src/core/find.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");

async function workspace() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-cmd-")));
  const data = await mkdtemp(path.join(os.tmpdir(), "pstatus-data-"));
  const run = async (args, { cwd = root, env = {} } = {}) => {
    const environment = cleanEnv({ PSTATUS_CONFIG: "", PSTATUS_FILES: "", HOME: "/nonexistent", XDG_DATA_HOME: data, ...env });
    return (await exec(process.execPath, [cli, ...args], { cwd, env: environment })).stdout;
  };
  return { root, run };
}

test("the command line is a query, then an action with its args", () => {
  const parse = (...args) => {
    const { query, action, args: rest } = parseArgs(args);
    return { words: query.words, action, args: rest };
  };
  assert.deepEqual(parse("add", "fix", "-s", "flag"), { words: [], action: "add", args: ["fix", "-s", "flag"] });
  assert.deepEqual(parse("A2", "web/3", "done"), { words: ["A2", "web/3"], action: "done", args: [] });
  assert.deepEqual(parse("A2", "DONE"), { words: ["A2"], action: "done", args: [] });
  assert.deepEqual(parse("A2", "title", "B5", "new"), { words: ["A2"], action: "title", args: ["B5", "new"] });
  // Every word after a text action is text, also one that looks like an option.
  assert.deepEqual(parse("A2", "tag", "owner", "--dry-run"), { words: ["A2"], action: "tag", args: ["owner", "--dry-run"] });
  assert.deepEqual(parse("homepage", "type:x"), { words: ["homepage", "type:x"], action: null, args: [] });
  assert.equal(parseArgs(["A2", "done", "--dry-run"]).options.dryRun, true);
  assert.deepEqual(parseArgs(["-q", "done", "-q", "A2"]).query.terms, ["done", "A2"]);
  assert.equal(parseArgs(["-q", "done"]).action, null);
  const next = parseArgs(["NEXT", "claim", "--as", "bot"]);
  assert.deepEqual([next.query.next, next.action, next.options.as], [true, "claim", "bot"]);
  const board = parseArgs(["all", "board", "--edit", "-o", "--json"]);
  assert.deepEqual([board.query.scope, board.args, board.options.json], ["all", ["--edit", "-o"], true]);
  assert.equal(parseArgs(["--project", "web:1", "list"]).query.project, "web:1");
  assert.throws(() => parseArgs(["all", "--project", "web"]), /all cannot be combined with --project/);
  assert.throws(() => parseArgs(["here", "below"]), /here cannot be combined with below/);
  assert.throws(() => parseArgs(["login", "--bogus"]), /Unknown option --bogus\. .*pstatus -q --bogus/);
  assert.throws(() => parseArgs(["--max", "0", "done"]), /--max requires a whole number above 0/);
  assert.throws(() => parseArgs(["--where"]), /--where requires a value/);
});

test("add, list, finish and remove", async () => {
  const { root, run } = await workspace();
  const file = path.join(root, "STATUS.md");
  await writeFile(file, "");
  await run(["add", "first ETA:1h"]);
  await run(["add", "second"]);
  await run(["add", "third"]);
  assert.match(await readFile(file, "utf8"), /first[^]*second[^]*third/);

  const list = await run([]);
  assert.match(list, /A1 .*first.*\n.*A2 .*second\n.*A3 .*third/);
  assert.match(await run(["eta:1h"]), /A1 .*first/);

  assert.match(await run(["A2", "wip"]), /A2 WIP: second/);
  await assert.rejects(run(["done"]), /Say which items, for example: pstatus A2 done/);
  await assert.rejects(run(["2", "done"]), /Did you mean A2\?/);
  assert.match(await run(["a2", "A3", "done"]), /A2 DONE: second\nA3 DONE: third/);
  await assert.rejects(run(["A1", "A9", "done"]), /no item named "A9"/);
  await assert.rejects(run(["Z1", "done"]), /no item named "Z1"/);
  assert.match(await run([]), /first/);
  await assert.rejects(run(["A1", "A3", "rm"]), /rm works on one item at a time, and this selects 2\. Nothing was changed/);
  assert.match(await run(["A3", "rm"]), /Removed A3: .*third/);
  assert.match(await run(["A1", "rm"]), /Removed A1: .*first/);
  assert.doesNotMatch(await readFile(file, "utf8"), /first|third/);
});

test("lookup stops at the repository root and ignores files in the home directory", async () => {
  const { root } = await workspace();
  const repo = path.join(root, "repo"), deep = path.join(repo, "a/b");
  await mkdir(deep, { recursive: true });
  await writeFile(path.join(root, "STATUS.md"), "");
  assert.equal((await findProject(deep, { home: "/x" })).directory, root);
  assert.equal(await findProject(deep, { home: root }), null);
  assert.equal((await findProject(root, { home: root })).directory, root);
  await mkdir(path.join(repo, ".git"));
  assert.equal(await findProject(deep, { home: "/x" }), null);
  await writeFile(path.join(repo, "TODO.md"), "");
  assert.equal((await findProject(deep, { home: "/x" })).directory, repo);
});

test("PSTATUS_FILES sets the names, the first existing file gets new items, links are read once", async () => {
  const { root, run } = await workspace();
  const env = { PSTATUS_FILES: "NOTES.md; WORK.md ;" };
  await writeFile(path.join(root, "WORK.md"), "");
  await writeFile(path.join(root, "NOTES.md"), "");
  await run(["add", "one"], { env });
  assert.match(await readFile(path.join(root, "NOTES.md"), "utf8"), /one/);

  const other = await workspace();
  await writeFile(path.join(other.root, "TODO.md"), "---\n2026-01-01: TODO: from todo\n");
  await symlink("TODO.md", path.join(other.root, ".pstatus.md"));
  await other.run(["add", "two"]);
  const list = await other.run([]);
  assert.equal(list.match(/from todo/g).length, 1);
  assert.match(list, /two/);
});

test("configured file_names take precedence over PSTATUS_FILES", async () => {
  const { root, run } = await workspace();
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ scan: ["$cwd"], file_names: ["JAY.md"] }));
  await writeFile(path.join(root, "JAY.md"), "---\n2026-01-01: TODO: configured name\n");
  await writeFile(path.join(root, "ENV.md"), "---\n2026-01-01: TODO: environment name\n");

  const list = await run([], { env: { PSTATUS_FILES: "ENV.md" } });
  assert.match(list, /configured name/);
  assert.doesNotMatch(list, /environment name/);
  await run(["add", "new item"], { env: { PSTATUS_FILES: "ENV.md" } });
  assert.match(await readFile(path.join(root, "JAY.md"), "utf8"), /new item/);
  assert.doesNotMatch(await readFile(path.join(root, "ENV.md"), "utf8"), /new item/);
});

test("below groups projects and notify is limited to the current directory", async () => {
  const { root, run } = await workspace();
  const sub = path.join(root, "apps/web");
  const skipped = path.join(root, "node_modules/x");
  await mkdir(sub, { recursive: true });
  await mkdir(skipped, { recursive: true });
  await writeFile(path.join(sub, "STATUS.md"), "# Web App\n---\n2026-12-12: TODO: only \u001b[31mone\n");
  await writeFile(path.join(skipped, "TODO.md"), "---\n2026-12-12: TODO: hidden\n");

  const all = await run(["below"]);
  assert.match(all, /Web App {2}\.\/apps\/web/);
  assert.doesNotMatch(all, /hidden|\u001b/);
  assert.equal(await run(["notify"]), "");
  assert.equal(await run(["notify"], { cwd: sub }), "TODO: 2026-12-12 only  [31mone\n");
  await run(["add", "two"], { cwd: sub });
  await run(["A1", "wip"], { cwd: sub });
  assert.equal(await run(["notify"], { cwd: sub }), "2 todos found (1 WIP)\n");
});

test("changing a configured file refreshes the snapshot, and all reads it", async () => {
  const { root, run } = await workspace();
  await writeFile(path.join(root, "STATUS.md"), "---\n2026-12-12: TODO: one\n");
  await writeFile(path.join(root, "pstatus.conf"), JSON.stringify({ files: { Alpha: ["STATUS.md"] }, output: "out", history: "out/history" }));
  await run(["add", "two"]);
  assert.match(await run(["all"]), /^Alpha\n.*A1 .*one\n.*A2 .*TODO +two/);
  // Every snapshot that says something new is kept in the history.
  const { readdir } = await import("node:fs/promises");
  assert.equal((await readdir(path.join(root, "out/history"))).length, 1);
  await run(["all"]);
  assert.equal((await readdir(path.join(root, "out/history"))).length, 1);
});

test("the bash hook reports once per directory and keeps the exit status", async () => {
  const { root, run } = await workspace();
  const bin = path.join(root, "bin"), project = path.join(root, "my project");
  await mkdir(bin);
  await mkdir(project);
  await symlink(cli, path.join(bin, "pstatus"));
  await writeFile(path.join(project, "STATUS.md"), "");
  await run(["add", "spaced out"], { cwd: project });
  const script = `set -u
    PROMPT_COMMAND='seen=$?'
    eval "$(pstatus shell-init)"; eval "$(pstatus shell-init)"
    echo "$PROMPT_COMMAND"
    prompt() { (exit 7); eval "$PROMPT_COMMAND"; echo "status $seen"; }
    cd "${project}"; prompt; prompt; cd ..; prompt; pushd "${project}" >/dev/null; prompt
    unset PROMPT_COMMAND; PROMPT_COMMAND=(first); eval "$(pstatus shell-init)"; echo "\${PROMPT_COMMAND[@]}"`;
  const { stdout } = await exec("bash", ["-c", script], {
    env: cleanEnv({ PATH: `${bin}:${process.env.PATH}`, PSTATUS_FILES: "STATUS.md ; .pstatus.md", HOME: "/nonexistent", XDG_DATA_HOME: path.join(root, ".data") })
  });
  const lines = stdout.trim().split("\n");
  assert.equal(lines[0], "__pstatus_prompt;seen=$?");
  assert.equal(lines.filter((line) => line.includes("spaced out")).length, 2);
  assert.equal(lines.filter((line) => line === "status 7").length, 4);
  assert.equal(lines.at(-1), "__pstatus_prompt first");
});
