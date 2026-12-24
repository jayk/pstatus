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
const items = (...lines) => lines.map((line) => `---\n2026-01-01: ${line}\n`).join("\n");

async function workspace(projects) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-next-")));
  for (const [project, content] of Object.entries(projects)) {
    await mkdir(path.join(home, "src", project), { recursive: true });
    await writeFile(path.join(home, "src", project, "STATUS.md"), content);
  }
  await writeFile(path.join(home, "pstatus.conf"), JSON.stringify({ scan: ["~/src"], output: "~/out" }));
  const env = cleanEnv({ HOME: home, XDG_DATA_HOME: path.join(home, "data"), PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_USER: "me", PSTATUS_MAX: "", PSTATUS_SHOW_ALL_PROJECTS: "", PSTATUS_FAIL_EDIT_ON_CLAIMED: "" });
  const run = (args, project = "", more = {}) => exec(process.execPath, [cli, ...args], { cwd: path.join(home, "src", project), env: { ...env, ...more } });
  const out = async (...args) => (await run(...args)).stdout;
  const json = async (...args) => JSON.parse(await out(...args));
  const read = (project) => readFile(path.join(home, "src", project, "STATUS.md"), "utf8");
  return { home, run, out, json, read };
}

test("next is the first unclaimed TODO item whose needs are all DONE", async () => {
  const { out, run, json } = await workspace({
    api: items("DONE: Design id:DESIGN", "WIP: Running", "TODO: Taken claimed:bot", "TODO: Waits needs:A6", "TODO: Build needs:DESIGN,A1", "TODO: Later"),
    web: items("TODO: Web work needs:api/1", "TODO: Typo needs:NOPE")
  });
  assert.match(await out(["next"], "api"), /^api {2}STATUS\.md\n {2}A5 .*TODO {5}Build/);
  assert.match(await out(["next", "--where", '$item.title == "Later"'], "api"), /A6 .*Later/);
  assert.match(await out(["next"], "web"), /B1 .*Web work/);
  assert.match((await run(["next"], "web")).stderr, /B2 needs NOPE, but no item has that name, so it is never next/);
  assert.deepEqual((await json(["all", "next", "--json"])).map((item) => [item.identifiers[0], item.project]), [["A5", "api"]]);
  assert.deepEqual(await json(["next", "--json", "--where", '$item.title == "Nothing"'], "api"), []);
  assert.match(await out(["next", "--where", '$item.title == "Nothing"'], "api"), /Nothing is ready next/);
});

test("next with an action changes that item, and agents that race each get a different one", async () => {
  const { out, run, read, json } = await workspace({ api: items("TODO: One", "TODO: Two", "TODO: Three") });
  await out(["all"]);
  const agents = ["a1", "a2", "a3", "a4", "a5"];
  const results = await Promise.all(agents.map((user) => run(["next", "claim", "--json"], "api", { PSTATUS_USER: user })));
  const claimed = results.map((result) => JSON.parse(result.stdout).changed).flat();
  const winner = agents.find((agent, index) => JSON.parse(results[index].stdout).changed.length);
  assert.deepEqual(claimed.toSorted(), ["A1", "A2", "A3"]);
  const content = await read("api");
  assert.equal(new Set(content.match(/claimed:a\d/g)).size, 3);
  assert.equal((content.match(/WIP: /g) ?? []).length, 3);
  assert.deepEqual(await json(["next", "claim", "--json"], "api"), { action: "claim", dry_run: false, changed: [], unchanged: [] });
  await assert.rejects(run(["next", "done", "A1"]), /done takes nothing after it, so "A1" does not belong there/);
  assert.match(await out(["--as", winner, "--where", `$item.metadata.claimed == "${winner}"`, "done"], "api"), /^A\d DONE: /);
});

test("--json gives listings as items from the snapshot, and changes as a summary", async () => {
  const { json, out, run, read } = await workspace({ api: items("TODO: One ETA:1h", "WIP: Two"), web: items("TODO: Three") });
  const listed = await json(["--json"], "api");
  assert.deepEqual(listed.map((item) => [item.identifiers[0], item.project, item.status, item.derived.etaMinutes ?? null]), [["A1", "api", "TODO", 60], ["A2", "api", "WIP", null]]);
  assert.deepEqual((await json(["all", "--json"])).map((item) => item.identifiers[0]), ["A1", "A2", "B1"]);
  assert.deepEqual((await json(["below", "--json"])).map((item) => item.identifiers[0]), ["A1", "A2", "B1"]);
  assert.deepEqual(await json(["--json", "nothing-matches"], "api"), []);
  assert.deepEqual((await json(["A2", "B1", "--json"])).map((item) => [item.identifiers[0], item.project]), [["A2", "api"], ["B1", "web"]]);
  assert.deepEqual((await json(["all", "--json", "--query", "grep($.items '(: $item.status == \"WIP\" :)')"])).map((item) => item.title), ["Two"]);
  assert.equal(await json(["all", "--json", "--query", "length($.items)"]), 3);

  assert.deepEqual(await json(["A1", "A2", "done", "--json", "--dry-run"], "api"), { action: "done", dry_run: true, changed: ["A1", "A2"], unchanged: [] });
  assert.deepEqual(await json(["A2", "WIP", "--json"], "api"), { action: "wip", dry_run: false, changed: [], unchanged: ["A2"] });
  assert.deepEqual(await json(["--json", "add", "Four"], "web"), { action: "add", dry_run: false, item: "B2", file: "STATUS.md", title: "Four" });
  assert.match(await read("web"), /TODO: Four/);
  assert.equal((await run(["--json"], "api")).stdout.split("\n").filter((line) => line.startsWith("[")).length, 1);
  for (const args of [["config", "--json"], ["init", "--json"], ["board", "--json"], ["projects", "--json"]]) await assert.rejects(run(args, "api"), /--json does not work with/);
  assert.match(await out(["--json", "--where", '$item.status == "WIP"'], "api"), /"title": "Two"/);
});

test("edit opens the status file in the editor, at the item's line", async () => {
  const { home, run, out } = await workspace({ api: "# API\n\nNotes of my own.\n" + items("TODO: One", "WIP: Two", "TODO: Three") });
  const script = path.join(home, "editor.mjs"), record = path.join(home, "args.json");
  await writeFile(script, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));`);
  const editor = `${JSON.stringify(process.execPath)} ${JSON.stringify(script)} --wait`;
  await assert.rejects(run(["A2", "edit"], "api", { VISUAL: "", EDITOR: editor }), /needs a terminal/);
  await run(["A2", "edit", "--force"], "api", { VISUAL: "", EDITOR: editor });
  const [wait, line, file] = JSON.parse(await readFile(record, "utf8"));
  assert.equal(wait, "--wait");
  assert.equal(file, path.join(home, "src", "api", "STATUS.md"));
  const lines = (await readFile(file, "utf8")).split("\n");
  assert.match(lines[Number(line.slice(1)) - 1], /^2026-01-01: WIP: Two$/);
  assert.match(await out(["A3", "edit", "--dry-run"], "api", { VISUAL: "myeditor", EDITOR: editor }), /^Would run: myeditor \+\d+ STATUS\.md$/m);
  await assert.rejects(run(["A1", "edit", "--force"], "api", { VISUAL: "", EDITOR: "false" }), /exited with 1/);
  await assert.rejects(run(["A1", "edit", "--json"], "api", { EDITOR: editor }), /--json does not work with edit/);
});
