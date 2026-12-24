import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { composeBody, parseBody } from "../src/core/body.js";
import { addRecord, editRecord, recordBody, removeRecord, setBody, setCheck, setStatus } from "../src/core/text.js";
import { readText, replaceFile } from "../src/core/files.js";

async function updateFile(file, edit) {
  const before = await readText(file);
  await replaceFile(file, edit(before).content, before);
}
import { parseStatusFile } from "../src/core/parse.js";

const exec = promisify(execFile);

// Deliberately untidy: none of this may change unless it is edited.
const sample = `# P

Intro${"  "}

---
2026-08-20: TODO: First  ETA:1h

Notes line 1${"  "}
Notes line 2${"  "}
- [X] upper
- [ ] second${"  "}

- [ ] third after blank
  - [ ] nested

---
2026-08-19 CHECKLIST: Group
- [ ] Parent
 one-space note
no-indent note
  - [ ] kid

---
2026-08-21 wip: Last${"\n\n\n"}`;
const FIRST = 5, PARENT = 17, LAST = 23;

/** Change notes and entries the way the browser does. */
function viaBrowser(content, line, change) {
  const record = parseStatusFile(content, "", [], { locate: true }).records.find((item) => item.location.line === line);
  const raw = recordBody(content, record);
  const body = parseBody(raw, record.location.kind);
  change(body);
  return setBody(content, line, composeBody(body, record.location.kind), { expected: raw });
}

const entry = (text) => ({ done: false, text, lines: [] });
const edits = {
  "change a status": [(c) => setStatus(c, FIRST, "WIP"), ["-2026-08-20: TODO: First  ETA:1h", "+2026-08-20: WIP: First  ETA:1h"]],
  "change a title": [(c) => editRecord(c, FIRST, "Other"), ["-2026-08-20: TODO: First  ETA:1h", "+2026-08-20: TODO: Other"]],
  "add an item": [(c) => addRecord(c, "New", { date: "2026-12-16" }), ["+---", "+2026-12-16 TODO: New"]],
  "add to notes": [(c) => viaBrowser(c, FIRST, (body) => { body.notes += "\nadded"; }), ["+added"]],
  "change one line of notes": [(c) => viaBrowser(c, FIRST, (body) => { body.notes = body.notes.replace("line 2  ", "line two"); }), ["-Notes line 2  ", "+Notes line two"]],
  "add an entry": [(c) => viaBrowser(c, FIRST, (body) => { body.entries.push(entry("new")); }), ["+- [ ] new"]],
  "rename an entry": [(c) => viaBrowser(c, FIRST, (body) => { body.entries[0].text = "renamed"; }), ["-- [X] upper", "+- [X] renamed"]],
  "remove an entry": [(c) => viaBrowser(c, FIRST, (body) => { body.entries.splice(0, 1); }), ["-- [X] upper"]],
  "tick an entry": [(c) => setCheck(c, FIRST, 1, true), ["-- [ ] second  ", "+- [x] second  "]],
  "add to notes of a checklist item": [(c) => viaBrowser(c, PARENT, (body) => { body.notes += "\nmore"; }), ["+  more"]],
  "add notes to a bare item": [(c) => viaBrowser(c, LAST, (body) => { body.notes = "hello"; }), ["+hello", "+"]],
  "open and save without changes": [(c) => viaBrowser(c, FIRST, () => {}), []]
};

test("git diff shows only what was edited", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-git-"));
  const git = (...args) => exec("git", ["-C", root, "-c", "user.name=a", "-c", "user.email=a@a", "-c", "core.autocrlf=false", ...args]);
  await git("init", "-q");
  for (const [name, content] of [["LF", sample], ["CRLF", sample.replaceAll("\n", "\r\n")], ["BOM", `﻿${sample}`]]) {
    const file = path.join(root, `${name}.md`);
    await writeFile(file, content);
    await chmod(file, 0o755);
    await git("add", ".");
    await git("commit", "-qm", name);
    for (const [title, [edit, expected]] of Object.entries(edits)) {
      await updateFile(file, edit);
      const { stdout } = await git("diff", "-U0");
      const lines = stdout.replaceAll("\r", "").split("\n");
      assert.ok(!lines.some((line) => /^(old|new) mode/.test(line)), `${name}: ${title} keeps the mode`);
      assert.deepEqual(lines.filter((line) => /^[-+]/.test(line) && !/^(?:--- a\/|\+\+\+ b\/)/.test(line)), expected, `${name}: ${title}`);
      await git("checkout", "-q", ".");
    }
  }
});

test("adding and removing an item leaves the file as it was", () => {
  for (const content of [sample, "# P\n", "# P\n\n", "# P\n---\n2026-01-01: TODO: a\n"]) {
    const added = addRecord(content, "New");
    const removed = removeRecord(added.content, added.line).content;
    assert.equal(removed.trimEnd(), content.trimEnd());
    assert.ok(added.content.startsWith(content));
  }
});

test("files that are not UTF-8 are refused instead of damaged", async () => {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), "pstatus-enc-")), "STATUS.md");
  const bytes = Buffer.from("---\n2026-01-01: TODO: caf\xe9\n", "latin1");
  await writeFile(file, bytes);
  await assert.rejects(updateFile(file, (content) => addRecord(content, "x")), /not UTF-8/);
  assert.deepEqual(await readFile(file), bytes);
});
