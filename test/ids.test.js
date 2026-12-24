import { cleanEnv } from "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, utimes, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { identifiersFor, letterAt, locateItem, parseRef } from "../src/core/names.js";
import { parseStatusFile } from "../src/core/parse.js";

const exec = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "../bin/pstatus.js");
const items = (...titles) => titles.map((title) => `---\n2026-01-01: TODO: ${title}\n`).join("\n");

/** A home directory with projects in src and, unless `config` is null, a configuration that finds them. */
async function workspace(projects, config = { scan: ["~/src"], output: "~/out" }) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "pstatus-ids-")));
  const file = (project, name = "STATUS.md") => path.join(home, "src", project, name);
  const write = async (project, content, name) => {
    await mkdir(path.dirname(file(project, name)), { recursive: true });
    await writeFile(file(project, name), content);
  };
  for (const [project, content] of Object.entries(projects)) await write(project, content);
  const configure = (value) => writeFile(path.join(home, "pstatus.conf"), JSON.stringify(value));
  if (config) await configure(config);
  const env = cleanEnv({ HOME: home, XDG_DATA_HOME: path.join(home, "data"), PSTATUS_CONFIG: "", PSTATUS_FILES: "", PSTATUS_IGNORE: "", PSTATUS_SHOW_ALL_PROJECTS: "" });
  const run = (args, project = "", extra = {}) => exec(process.execPath, [cli, ...args], { cwd: path.join(home, "src", project), env: { ...env, ...extra } });
  const out = async (...args) => (await run(...args)).stdout;
  const read = (project, name) => readFile(file(project, name), "utf8");
  const snapshotFile = path.join(home, "out/pstatus-data.json");
  const snapshot = async () => JSON.parse(await readFile(snapshotFile, "utf8"));
  return { home, file, write, configure, run, out, read, snapshot, snapshotFile };
}

const listed = (text) => [...text.matchAll(/^ *([A-Z]+\d+)\s.*?(?:TODO|WIP|BLOCKED|DONE)\s+(\S+)/gm)].map(([, id, title]) => `${id} ${title}`);

test("letters continue after Z, and every id tag is an identifier", () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(letterAt), ["A", "Z", "AA", "ZZ", "AAA"]);
  assert.deepEqual(parseRef("b12"), { letter: "B", number: 12 });
  assert.deepEqual(parseRef("apps/web/2"), { name: "apps/web", number: 2 });
  for (const term of ["eta:1h", "homepage", "oauth2", "http://x/2", "2a", undefined]) assert.equal(parseRef(term), null);
  const { metadata } = parseStatusFile(items("Fix id:LOGIN-7 id:AUTH-1 id:a2"), "", []).records[0];
  assert.deepEqual(identifiersFor({ letter: "A", project: "web", position: 2, metadata }), ["A2", "web/2", "LOGIN-7", "AUTH-1"]);
});

test("an item is found again when it moved or progressed, and not when it says something else", () => {
  const parse = (content) => parseStatusFile(content, "", []).records;
  const before = parse(items("one", "same", "same ETA:1h", "three"));
  const find = (index, content) => { const found = locateItem(before[index], before, parse(content)); return found && `${found.source.line} ${found.title}`; };
  assert.equal(find(0, items("zero", "one", "same", "same ETA:1h", "three")), "5 one");
  assert.equal(find(0, items("one").replace("TODO", "DONE").replace("one", "one done:2026-02-02")), "2 one");
  assert.equal(find(3, items("one", "renamed")), null);
  // The first of two alike is gone, so its name must not reach the other one.
  assert.equal(find(1, items("one", "same ETA:1h", "three")), null);
  assert.equal(find(2, items("one", "same ETA:1h", "three")), "5 same");
});

test("names only depend on the configuration and the status files", async () => {
  const { out, read, run, snapshot, snapshotFile } = await workspace({ web: items("w1", "w2 id:LOGIN-7 id:AUTH-1"), api: items("a1", "a2") });
  assert.deepEqual(listed(await out(["all"])), ["A1 a1", "A2 a2", "B1 w1", "B2 w2"]);
  assert.deepEqual(listed(await out([], "web")), ["B1 w1", "B2 w2"]);
  const first = await snapshot();
  assert.deepEqual(first.projects[1].records[1].identifiers, ["B2", "web/2", "LOGIN-7", "AUTH-1"]);
  await rm(snapshotFile);
  await run(["all"]);
  assert.deepEqual({ ...await snapshot(), generated: 0 }, { ...first, generated: 0 });

  for (const name of ["B2", "WEB/2", "login-7", "AUTH-1"]) assert.match(await out([name], "api"), /B2 .*w2/);
  assert.match(await out(["all", "LOGIN-7"]), /B2 .*w2/);
  assert.match(await out(["LOGIN-7", "auth-1", "done"], "api"), /^B2 DONE: w2\n$/);
  assert.match(await read("web"), /TODO: w1[^]*DONE: w2 id:LOGIN-7 id:AUTH-1 done:/);
  await assert.rejects(out(["LOGIN-9", "done"]), /no item named "LOGIN-9".*pstatus -q/);
  await assert.rejects(out(["2", "done"], "web"), /Did you mean B2\?/);
});

test("an ambiguous name changes nothing and shows the other names", async () => {
  const { out, read, write, configure } = await workspace({ api: items("a1 id:X"), web: items("w1 id:x id:OTHER", "w2 id:A1") });
  await assert.rejects(out(["x", "done"]), (error) => {
    assert.match(error.stderr, /"x" is ambiguous: it names 2 items\. Nothing was changed/);
    assert.match(error.stderr, /  api\/1: a1\n  B1 or web\/1 or OTHER: w1/);
    return true;
  });
  await assert.rejects(out(["A1", "done"]), /ambiguous/);
  assert.doesNotMatch(await read("api") + await read("web"), /DONE/);

  await write("worker", items("j1"));
  await configure({ files: { API: ["~/src/api/STATUS.md", { label: "Jobs", file: "~/src/worker/STATUS.md" }] }, output: "~/out" });
  await out(["all"]);
  await assert.rejects(out(["API/1", "done"]), /ambiguous[^]*A1 or X[^]*B1: j1/);
  assert.match(await out(["B1", "done"]), /B1 DONE: j1/);
  assert.match(await out(["--done"], "worker"), /^API\n[^]*Jobs: j1/);
});

test("a name means what was listed, also after the file changed by hand", async () => {
  const { write, out, read } = await workspace({ web: items("w1", "w2", "w3") });
  await out(["all"]);
  await write("web", items("new", "w1", "w2", "w3"));
  assert.match(await out(["A2", "done"], "web"), /DONE: w2/);
  assert.match(await read("web"), /TODO: w1[^]*DONE: w2/);
  assert.deepEqual(listed(await out([], "web")), ["A1 new", "A2 w1", "A4 w3"]);
  await write("web", items("new", "rewritten", "w3"));
  await assert.rejects(out(["A2", "done"], "web"), /was changed or removed since it was listed\. Nothing was changed/);
  await out([], "web");
  assert.match(await out(["A1", "rm"], "web"), /Removed A1: .*new\nItems after it in STATUS\.md have new numbers now/);
  assert.deepEqual(listed(await out([], "web")), ["A1 rewritten", "A2 w3"]);
  assert.doesNotMatch(await out(["A2", "rm"], "web"), /new numbers/);
  assert.match(await out(["add", "w4"], "web"), /Added A2 /);
});

test("every command saves the snapshot when the files or the configuration change, and only then", async () => {
  const { configure, write, run, out, file, snapshot, snapshotFile } = await workspace({ api: items("a1") }, { files: { API: ["~/src/api/STATUS.md"] }, output: "~/out" });
  assert.equal((await run(["all"])).stderr, "");
  const { generated } = await snapshot();
  await run(["all"]);
  assert.equal((await snapshot()).generated, generated);
  await write("api", items("a1", "by-hand"));
  assert.match(await out(["all"]), /A2 .*TODO +by-hand\n/);
  assert.match((await snapshot()).projects[0].records[1].title, /by-hand/);
  // A restored file can be older than the snapshot and still differ from it.
  await write("api", items("restored", "a1"));
  await utimes(file("api"), new Date(0), new Date(0));
  assert.match(await out(["all"]), /restored/);
  await write("web", items("w1"));
  await configure({ files: { API: ["~/src/api/STATUS.md"], Web: ["~/src/web/STATUS.md"] }, output: "~/out" });
  assert.match(await out(["all"]), /^Web\n.*B1 .*TODO +w1/m);
  await writeFile(snapshotFile, "broken");
  assert.match(await out(["all"]), /API[^]*A1 /);
});

test("only what the configuration covers is used", async () => {
  const { out, run, write, read } = await workspace({ api: items("a1"), other: items("o1") }, { files: { API: ["~/src/api/STATUS.md"] }, output: "~/out" });
  await write("api", items("todo"), "TODO.md");
  assert.deepEqual(listed(await out([], "api")), ["A1 a1"]);
  const shown = await run([], "other");
  assert.match(shown.stderr, /Note: STATUS\.md is not in .*pstatus\.conf, so it is not used/);
  assert.match(shown.stdout, /API {2}.*\n.*A1 .*TODO +a1/);
  assert.doesNotMatch(shown.stdout, /o1/);
  await assert.rejects(out(["add", "x"], "other"), /not in .*pstatus\.conf, so pstatus would not show the item\. Nothing was added\. Add it to files/);
  assert.equal(await read("other"), items("o1"));
  assert.equal(await out(["notify", "-S"], "other"), "");
  assert.match(await out(["notify", "-S"], "api"), /a1/);
  assert.match((await run(["init"], "").catch((error) => error)).stderr, /lists its files one by one/);
});

test("all shows everything, and here or nothing only this project", async () => {
  const { out } = await workspace({ api: items("a1"), web: items("w1") });
  assert.deepEqual(listed(await out([], "web")), ["B1 w1"]);
  assert.deepEqual(listed(await out(["here"], "web")), ["B1 w1"]);
  assert.deepEqual(listed(await out(["all"], "web")), ["A1 a1", "B1 w1"]);
  assert.equal(await out(["ALL"], "web"), await out(["all"], "web"));
  // Names work from anywhere.
  assert.match(await out(["A1", "done"], "web"), /A1 DONE: a1/);
  await assert.rejects(out(["here"]), /no project here/);
  await assert.rejects(out(["here", "all"], "web"), /here cannot be combined with all/);
  await assert.rejects(out(["--al"]), /Unknown option --al/);
});

test("below looks below here whatever the configuration covers", async () => {
  const { run, out, write, read, snapshot } = await workspace({ api: items("a1"), other: items("o1") }, { files: { API: ["~/src/api/STATUS.md"] }, output: "~/out" });
  await write("api/lib", items("l1"));
  await out(["all"]);
  assert.deepEqual(listed(await out(["below"])), ["A1 a1", "B1 l1", "C1 o1"]);
  assert.deepEqual(listed(await out(["below"], "other")), ["B1 o1"]);
  const { stderr } = await run(["below", "-v"]);
  const { files } = JSON.parse(`{${/ {2}"files": \{[^]*?\n {2}\}/.exec(stderr)[0]}}`);
  assert.deepEqual(files, { API: ["~/src/api/STATUS.md"], "api/lib": ["~/src/api/lib/STATUS.md"], other: ["~/src/other/STATUS.md"] });
  await assert.rejects(out(["C1", "done"]), /no item named "C1"/);
  assert.match(await out(["below", "C1", "done"]), /C1 DONE: o1/);
  assert.match(await read("other"), /DONE: o1/);
  assert.deepEqual((await snapshot()).projects.map((project) => project.name), ["API"]);
  await assert.rejects(out(["below", "add", "x"], "api"), /add needs one status file, and below has more/);
});

test("without a configuration, a project has the same names in all its directories", async () => {
  const { out, write } = await workspace({ api: items("a1", "a2") }, null);
  await write("api/deep/nested", items("n1"));
  await write("api/deep/empty", "", "x.txt");
  assert.deepEqual(listed(await out([], "api")), ["A1 a1", "A2 a2"]);
  assert.deepEqual(listed(await out([], "api/deep/empty")), ["A1 a1", "A2 a2"]);
  assert.deepEqual(listed(await out(["below"], "api/deep")), ["B1 n1"]);
  assert.match(await out(["B1", "done"], "api/deep/empty"), /DONE: n1/);
});

test("add never creates a status file, and init does not hide one", async () => {
  const { out, write, file } = await workspace({}, null);
  await write("app", "", "x.txt");
  await assert.rejects(out(["add", "x"], "app"), /no status file here, so nothing was added\. Create one with: pstatus init/);
  await assert.rejects(stat(file("app", ".pstatus.md")), /ENOENT/);
  await write("app", items("t1"), "TODO.md");
  await assert.rejects(out(["init"], "app"), /TODO\.md already exists/);
  assert.match(await out(["add", "t2"], "app"), /Added A2 to TODO\.md: t2/);
});

test("-q searches for words that are otherwise commands or names", async () => {
  const { out } = await workspace({ api: items("a1 done", "B2 bomber id:other", "other") });
  assert.deepEqual(listed(await out(["-q", "done"], "api")), ["A1 a1"]);
  assert.deepEqual(listed(await out(["-q", "b2"], "api")), ["A2 B2"]);
  assert.deepEqual(listed(await out(["other"], "api")), ["A2 B2"]);
  assert.deepEqual(listed(await out(["-q", "other"], "api")), ["A2 B2", "A3 other"]);
  assert.deepEqual(listed(await out(["id:^other"], "api")), ["A2 B2"]);
  await assert.rejects(out(["B2"], "api"), /pstatus -q B2/);
});

test("parts that do not start with a date are the user's own, and are not read or reported", async () => {
  const { run } = await workspace({ api: "# Todo\n\n- [ ] milk\n\n---\n- [x] bread\n\n---\nMeeting 2026-12-20: notes\n" });
  const result = await run(["-v"], "api");
  assert.doesNotMatch(result.stdout, /milk|bread|Meeting/);
  assert.doesNotMatch(result.stderr, /STATUS\.md/);
});
