import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { chmod, lstat, mkdtemp, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { addRecord, editRecord, localDate, removeRecord, removeTag, setCheck, setStatus, setTag } from "../src/core/text.js";
import { readText, replaceFile } from "../src/core/files.js";

const date = "2026-12-15";
const sample = `# Project

---
2026-08-20: TODO: First. ETA:1h

Body stays.

---
2026-08-19 CHECKLIST: Group type:list

- [ ] Parent.
  - [x] One.
  - [ ] Two.

- [ ] Plain.

---
2026-08-21 wip: Second.
`;
const FIRST = 3, PARENT = 10, PLAIN = 14, SECOND = 17;

function changedLines(before, after) {
  const left = before.split("\n"), right = after.split("\n");
  assert.equal(left.length, right.length);
  return right.filter((line, index) => line !== left[index]);
}

test("adds records at the end, whatever the file ended with", () => {
  for (const content of ["", "# P\n", "# P", sample, `${sample}\n\n`]) {
    const result = addRecord(content, "  New \n item ETA:5m ", { date });
    assert.ok(result.content.endsWith("---\n2026-12-15 TODO: New item ETA:5m\n"));
    assert.ok(result.content.startsWith(content.trimEnd()));
  }
});

test("refuses items without a title", () => {
  for (const text of ["", "  \n", "eta:1h", "<b></b>"]) assert.throws(() => addRecord(sample, text), /needs/);
  assert.throws(() => editRecord(sample, FIRST, "eta:1h"), /needs a title/);
});

test("changing status touches only the status line", () => {
  const done = setStatus(sample, FIRST, "DONE", { date }).content;
  assert.deepEqual(changedLines(sample, done), ["2026-08-20: DONE: First. ETA:1h done:2026-12-15"]);
  assert.equal(setStatus(done, FIRST, "TODO").content, sample);
  assert.deepEqual(changedLines(sample, setStatus(sample, SECOND, "BLOCKED").content), ["2026-08-21 BLOCKED: Second."]);
});

test("completing again keeps an earlier completion date", () => {
  const text = "---\n2026-08-20: TODO: A done:2026-08-21\n";
  assert.equal(setStatus(text, 1, "DONE", { date }).content, text.replace("TODO", "DONE"));
  const list = "---\n2026-08-20 CHECKLIST: G\n- [ ] A done:2026-08-21\n";
  assert.equal(setStatus(list, 2, "DONE", { date }).content, list.replace("[ ]", "[x]"));
});

test("keeps Windows line endings", () => {
  const windows = sample.replaceAll("\n", "\r\n");
  let { content } = setStatus(windows, FIRST, "DONE", { date });
  content = setStatus(content, PARENT, "DONE").content;
  content = editRecord(content, SECOND, "Renamed").content;
  content = addRecord(content, "new").content;
  content = removeRecord(content, FIRST).content;
  assert.doesNotMatch(content, /[^\r]\n/);
});

test("a checklist item's status is its mark, and its sub-items stay as they are", () => {
  const done = setStatus(sample, PARENT, "DONE", { date }).content;
  assert.deepEqual(changedLines(sample, done), ["- [x] Parent. done:2026-12-15"]);
  assert.equal(setStatus(done, PARENT, "TODO").content, sample);
  for (const [status, line] of [["WIP", "- [W] Plain."], ["BLOCKED", "- [B] Plain."]]) {
    const next = setStatus(sample, PLAIN, status).content;
    assert.deepEqual(changedLines(sample, next), [line]);
    assert.equal(setStatus(next, PLAIN, "TODO").content, sample);
  }
});

test("a checklist item has its own tags as well as the CHECKLIST line's", () => {
  const tagged = setTag(sample, PARENT, "claimed", "Jay Kuri").content;
  assert.deepEqual(changedLines(sample, tagged), ["- [ ] Parent. claimed:?Jay%20Kuri"]);
  assert.equal(removeTag(tagged, PARENT, "claimed").content, sample);
  assert.throws(() => removeTag(sample, PARENT, "type"), /comes from the CHECKLIST line/);
  assert.throws(() => removeTag(sample, PARENT, "task_group"), /comes from the CHECKLIST line/);
  assert.deepEqual(changedLines(sample, setTag(sample, PARENT, "type", "own").content), ["- [ ] Parent. type:own"]);
});

test("editing can keep or replace tags", () => {
  assert.match(editRecord(sample, FIRST, "Renamed", { keepTags: true }).content, /TODO: Renamed ETA:1h\n/);
  assert.match(editRecord(sample, FIRST, "Renamed eta:2h", { keepTags: true }).content, /TODO: Renamed eta:2h\n/);
  assert.match(editRecord(sample, FIRST, "Renamed").content, /TODO: Renamed\n/);
  assert.match(editRecord(sample, PARENT, "Renamed").content, /- \[ \] Renamed\n {2}- \[x\] One/);
});

test("removing takes the body or sub-items and nothing else", () => {
  assert.equal(removeRecord(sample, FIRST).content, sample.replace("---\n2026-08-20: TODO: First. ETA:1h\n\nBody stays.\n\n", ""));
  assert.equal(removeRecord(sample, PARENT).content, sample.replace("- [ ] Parent.\n  - [x] One.\n  - [ ] Two.\n\n", ""));
  assert.equal(removeRecord(sample, PLAIN).content, sample.replace("- [ ] Plain.\n", ""));
  assert.equal(removeRecord(sample, SECOND).content, sample.replace("\n---\n2026-08-21 wip: Second.\n", ""));
  assert.throws(() => removeRecord(sample, 5), /no longer where it was/);
});

test("ticks single checklist entries", () => {
  assert.deepEqual(changedLines(sample, setCheck(sample, PARENT, 1, true).content), ["  - [x] Two."]);
  assert.throws(() => setCheck(sample, PARENT, 2, true), /could not be found/);
  const dated = "---\n2026-08-20: TODO: A.\n\n- [ ] one\n  - [ ] nested\n- [ ] two\n";
  assert.deepEqual(changedLines(dated, setCheck(dated, 1, 1, true).content), ["- [x] two"]);
});

test("replaceFile keeps symlinks and permissions, leaves no temporary files, and never overwrites a change", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstatus-edit-"));
  const file = path.join(root, "real.md"), link = path.join(root, "STATUS.md");
  await writeFile(file, sample);
  await chmod(file, 0o600);
  await symlink("real.md", link);
  const before = await readText(link);
  await replaceFile(link, addRecord(before, "new").content, before);
  assert.ok((await lstat(link)).isSymbolicLink());
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.match(await readFile(file, "utf8"), /TODO: new/);
  await assert.rejects(replaceFile(link, "other", before), /changed while it was being edited/);
  assert.deepEqual((await readdir(root)).sort(), ["STATUS.md", "real.md"]);
});

test("dates are local, not UTC", () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});
