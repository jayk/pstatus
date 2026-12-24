import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");
const items = (...lines) => lines.map((line) => `---\n2026-01-01 ${line}\n`).join("\n");

async function workspace(projects) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-pipe-")));
  await mkdir(path.join(home, "src"));
  for (const [project, content] of Object.entries(projects)) {
    await mkdir(path.join(home, "src", project), { recursive: true });
    await writeFile(path.join(home, "src", project, "STATUS.md"), content);
  }
  await writeFile(path.join(home, "pstatus.conf"), JSON.stringify({ scan: ["~/src"], output: "~/out" }));
  const env = cleanEnv({ HOME: home, XDG_DATA_HOME: path.join(home, "data"), PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_USER: "me", PSTATUS_MAX: "", PSTATUS_PROJECT: "", PSTATUS_STATUS_FILE: "" });
  const run = (args, project = "", more = {}) => exec(process.execPath, [cli, ...args], { cwd: path.join(home, "src", project), env: { ...env, ...more } });
  const out = async (...args) => (await run(...args)).stdout;
  const fails = (args, pattern, project = "") => assert.rejects(run(args, project), (error) => { assert.match(error.stderr, pattern); return true; });
  return { home, run, out, fails, read: (project) => readFile(path.join(home, "src", project, "STATUS.md"), "utf8") };
}

test("without an action, one item is shown in full and more are listed", async () => {
  const { out } = await workspace({ api: items("TODO: One\n\nThe notes of one.", "TODO: Two") });
  assert.match(await out(["A1"], "api"), /A1 .*One\n\n {2}The notes of one\./);
  assert.doesNotMatch(await out(["A1", "list"], "api"), /notes of one/);
  assert.match(await out(["A1", "A2"], "api"), /A1 .*One\n.*A2 .*Two\n$/);
  assert.match(await out(["A1", "A2", "show"], "api"), /notes of one[^]*A2 .*Two/);
  assert.match(await out(["two"], "api"), /^api {2}STATUS\.md\n {2}A2 .*Two\n$/);
});

test("options can go anywhere, but after a text action every word is text", async () => {
  const { out, read } = await workspace({ api: items("TODO: One") });
  assert.match(await out(["A1", "done", "--dry-run"], "api"), /Would change 1 item/);
  assert.match(await out(["--dry-run", "A1", "done"], "api"), /Would change 1 item/);
  assert.match(await out(["add", "Fix", "--dry-run", "flag"], "api"), /Added A2 to STATUS\.md: Fix --dry-run flag/);
  assert.match(await out(["--dry-run", "add", "Not", "written"], "api"), /Would add A3 to STATUS\.md: Not written/);
  assert.doesNotMatch(await read("api"), /Not written/);
  assert.match(await out(["A1", "title", "-q", "is", "text"], "api"), /to: -q is text/);
});

test("an action that changes items needs to be told which, and takes nothing after it", async () => {
  const { fails, read } = await workspace({ api: items("TODO: One", "TODO: Two") });
  const before = await read("api");
  await fails(["done"], /Say which items, for example: pstatus A2 done/, "api");
  await fails(["all", "done"], /Say which items/, "api");
  await fails(["A1", "done", "A2"], /done takes nothing after it, so "A2" does not belong there\. The items come first: pstatus A2 done/, "api");
  await fails(["A1", "title"], /Give the new title/, "api");
  await fails(["A1", "A2", "title", "x"], /title works on one item at a time, and this selects 2/, "api");
  await fails(["A1", "init"], /init does not use a query/, "api");
  await fails(["A1", "board", "--json"], /--json does not work with board/, "api");
  assert.equal(await read("api"), before);
});

test("names work from anywhere, and search words stay in the scope", async () => {
  const { out } = await workspace({ api: items("TODO: Api fix"), web: items("TODO: Web fix") });
  assert.match(await out(["A1"], "web"), /A1 .*Api fix/);
  assert.match(await out(["fix"], "web"), /B1 .*Web fix/);
  assert.doesNotMatch(await out(["fix"], "web"), /Api fix/);
  assert.match(await out(["all", "fix"], "web"), /A1 .*Api fix[^]*B1 .*Web fix/);
  assert.match(await out(["--project", "api", "fix"], "web"), /A1 .*Api fix/);
});

test("board puts the search words in the page as its starting search", async () => {
  const { out, home } = await workspace({ api: items("TODO: One type:test") });
  const file = path.join(home, "board.html");
  assert.match(await out(["type:test", "board", "--static", file], "api"), /Wrote/);
  assert.match(await readFile(file, "utf8"), /window\.PSTATUS_INITIAL_SEARCH="type:test"/);
});

test("help lists every action, and says more about one", async () => {
  const { out } = await workspace({});
  const help = await out(["help"]);
  for (const action of ["list", "show", "done", "claim", "tag", "title", "rm", "edit", "add", "board", "projects", "init", "config", "shell-init", "notify", "help"]) {
    assert.match(help, new RegExp(`^ {2}${action}\\b`, "m"));
  }
  assert.match(await out(["help", "tag"]), /pstatus \[query\] tag NAME VALUE\.\.\.[^]*Every word after it is its text/);
  assert.match(await out(["tag", "--help"]), /tag NAME VALUE/);
});
