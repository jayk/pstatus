import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { compileTest, itemsIn, runQuery } from "../src/query/dtl.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");
const item = (status, title) => `---\n2026-01-01: ${status}: ${title}\n`;

async function workspace(projects) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-where-")));
  for (const [project, content] of Object.entries(projects)) {
    await mkdir(path.join(home, "src", project), { recursive: true });
    await writeFile(path.join(home, "src", project, "STATUS.md"), content);
  }
  await writeFile(path.join(home, "pstatus.conf"), JSON.stringify({ scan: ["~/src"], output: "~/out" }));
  const env = cleanEnv({ HOME: home, XDG_DATA_HOME: path.join(home, "data"), PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_IGNORE: "", PSTATUS_SHOW_ALL_PROJECTS: "", PSTATUS_MAX: "" });
  const run = (args, project = "", extra = {}) => exec(process.execPath, [cli, ...args], { cwd: path.join(home, "src", project), env: { ...env, ...extra } });
  const out = async (...args) => (await run(...args)).stdout;
  const fails = async (args, pattern, project = "", extra = {}) => {
    await assert.rejects(run(args, project, extra), (error) => { assert.match(error.stderr, pattern); assert.equal(error.code, 1); return true; });
  };
  const read = (project) => readFile(path.join(home, "src", project, "STATUS.md"), "utf8");
  const write = (project, content) => writeFile(path.join(home, "src", project, "STATUS.md"), content);
  return { run, out, fails, read, write };
}

const names = (text) => [...text.matchAll(/^ *([A-Z]+\d+)\s/gm)].map((match) => match[1]);
const WIP = `--where`, wip = `$item.status == "WIP"`;

test("--where sees each item as in the snapshot, with its project, and mistakes stop at once", () => {
  const records = [
    { status: "WIP", title: "One", metadata: { eta: "1h" }, derived: { etaMinutes: 60 }, identifiers: ["A1"], source: { letter: "A", line: 2 } },
    { status: "TODO", title: "Two", metadata: {}, derived: {}, identifiers: ["A2"], source: { letter: "A", line: 4 } }
  ];
  const views = records.map((record) => ({ ...record, project: "web" }));
  const select = (expression) => views.filter(compileTest("--where", expression)).map((record) => record.identifiers[0]);
  assert.deepEqual(select(wip), ["A1"]);
  assert.deepEqual(select('(: $item.project == "web" && $item.derived.etaMinutes <= 60 :)'), ["A1"]);
  assert.deepEqual(select("$item.title =~ /two/i"), ["A2"]);
  assert.deepEqual(select("$item.metadata.missing.deeper == 1"), []);
  assert.throws(() => compileTest("--where", "$item.status =="), /--where expression failed: .*SyntaxError/);
  assert.throws(() => compileTest("--where", "nosuchhelper($item)"), /--where expression failed: .*unknown helper/);
  assert.throws(() => compileTest("--where", " "), /--where requires an expression/);

  assert.deepEqual(itemsIn(runQuery("grep($.items '(: $item.status == \"TODO\" :)')", views, []), records).map((record) => record.title), ["Two"]);
  assert.equal(itemsIn(runQuery("length($.items)", views, []), records), null);
  assert.equal(itemsIn(runQuery("map($.items '(: $item.title :)')", views, []), records), null);
  assert.deepEqual(itemsIn([], records), []);
});

test("listings take --where and --query in the same scope as always", async () => {
  const { out, run, fails } = await workspace({ api: item("WIP", "a1") + item("TODO", "a2"), web: item("WIP", "w1") + item("DONE", "w2") });
  assert.deepEqual(names(await out([WIP, wip], "api")), ["A1"]);
  assert.deepEqual(names(await out(["all", WIP, wip])), ["A1", "B1"]);
  assert.deepEqual(names(await out([WIP, wip, "-q", "w1"], "web")), ["B1"]);
  assert.deepEqual(names(await out(["--done", WIP, '$item.status == "DONE"'], "web")), ["B2"]);
  assert.deepEqual(names(await out(["--query", "grep($.items '(: $item.title == \"a2\" :)')"], "api")), ["A2"]);
  const counted = JSON.parse(await out(["all", "--query", "group($.items '(: $item.status :)' '(: $item.identifiers[0] :)')"]));
  assert.deepEqual(counted, { WIP: ["A1", "B1"], TODO: ["A2"] });
  assert.equal(JSON.parse(await out(["all", "--done", "--query", "length($.items)"])), 4);
  assert.deepEqual(JSON.parse(await out(["--query", "map($.projects '(: $item.name :)')"], "web")), ["web"]);
  await fails([WIP, "$item.status =="], /--where expression failed/);
  await fails(["--query", "nope("], /--query expression failed/);
  await fails([WIP, wip, "init"], /init does not use a query/);
  await fails([WIP], /--where requires a value/);
  assert.equal((await run(["all", WIP, '$item.status == "BLOCKED"'])).stdout, "No matching items.\n");
});

test("--where and --query select items for a change, in the current scope", async () => {
  const { out, read } = await workspace({ api: item("WIP", "a1") + item("TODO", "a2") + item("WIP", "a3"), web: item("WIP", "w1") });
  assert.match(await out([WIP, wip, "done"], "api"), /^A1 DONE: a1\nA3 DONE: a3\n2 of 2 items changed\.\n/);
  assert.match(await read("api"), /DONE: a1[^]*TODO: a2[^]*DONE: a3/);
  assert.match(await read("web"), /WIP: w1/);
  assert.match(await out(["all", WIP, wip, "blocked"]), /^B1 BLOCKED: w1\n$/);
  assert.match(await out(["--query", "grep($.items '(: $item.title == \"a2\" :)')", "wip"], "api"), /^A2 WIP: a2\n$/);
  assert.equal(await out([WIP, '$item.title == "none"', "done"], "api"), "No items match, so nothing was changed.\n");
  // Finished items are only selected with --done, as in a listing.
  assert.equal(await out([WIP, '$item.title == "a1"', "todo"], "api"), "No items match, so nothing was changed.\n");
  assert.match(await out(["--done", WIP, '$item.title == "a1"', "todo"], "api"), /^A1 TODO: a1\n$/);
  assert.match(await out([WIP, '$item.title == "a1"', "title", "a1 renamed"], "api"), /Changed A1: a1\n {5}to: a1 renamed/);
});

test("--max limits a change, --dry-run shows it, and either way an error changes nothing", async () => {
  const { out, fails, read, write } = await workspace({ api: item("TODO", "a1") + item("TODO", "a2") + item("TODO", "a3"), web: item("TODO", "w1") });
  const before = await read("api");
  const all = [WIP, '$item.status == "TODO"'];
  await fails([...all, "--max", "2", "done"], /selects 3 items, more than 2 \(--max\)\. Nothing was changed/, "api");
  await fails([...all, "done"], /selects 3 items, more than 1 \(PSTATUS_MAX\)/, "api", { PSTATUS_MAX: "1" });
  await fails([...all, "done"], /PSTATUS_MAX must be a whole number/, "api", { PSTATUS_MAX: "lots" });
  await fails(["--max", "0", ...all, "done"], /--max requires a whole number above 0/, "api");
  await fails([...all, "rm"], /rm works on one item at a time, and this selects 3/, "api");
  await fails([...all, "title", "x"], /title works on one item at a time/, "api");
  await fails([...all, "edit"], /edit works on one item at a time, and this selects 3/, "api");
  await fails(["--max", "3"], /--max only works with actions that change items/, "api");
  assert.equal(await read("api"), before);

  const dry = await out([...all, "--dry-run", "done"], "api");
  assert.match(dry, /^Would change 3 items:\n {2}A1 DONE: a1\n {2}A2 DONE: a2\n {2}A3 DONE: a3\nNothing was changed, because of --dry-run\.\n$/);
  assert.equal(await read("api"), before);
  // The command line goes before the environment.
  assert.match(await out([...all, "--max", "3", "wip"], "api", { PSTATUS_MAX: "1" }), /3 of 3 items changed/);

  // One item that cannot be found stops the whole change, also in the other files.
  await out(["all"]);
  await write("api", (await read("api")).replace("WIP: a3", "WIP: rewritten"));
  const api = await read("api"), web = await read("web");
  await fails(["all", "A1", "A3", "B1", "done"], /"A3" \(a3\) was changed or removed/);
  assert.equal(await read("api"), api);
  assert.equal(await read("web"), web);
});

test("search terms select a change only with --max on the command line", async () => {
  const { out, fails, read } = await workspace({ api: item("TODO", "fix login") + item("TODO", "fix signup") + item("TODO", "docs") });
  await fails(["fix", "done"], /no item named "fix"\. To change every item that matches the search words, add --max N/, "api");
  await fails(["fix", "done"], /add --max N/, "api", { PSTATUS_MAX: "5" });
  await fails(["fix", "--max", "1", "done"], /selects 2 items, more than 1 \(--max\)/, "api");
  assert.match(await out(["fix", "--max", "2", "done"], "api"), /A1 DONE: fix login\nA2 DONE: fix signup\n2 of 2 items changed/);
  assert.match(await read("api"), /TODO: docs/);
  // A name keeps meaning a name.
  await fails(["A9", "--max", "5", "done"], /no item named "A9"/, "api");
  assert.match(await out(["-q", "done"], "api"), /No matching items/);
});
