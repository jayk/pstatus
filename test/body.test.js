import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { bodyProblem, composeBody, parseBody } from "../src/core/body.js";
import { addRecord, recordBody, setBody } from "../src/core/text.js";
import { parseStatusFile } from "../src/core/parse.js";

const bodies = {
  dated: [
    "", "Just notes.", "Para one.\n\n- bullet\n  indented\n\n    code", "- [ ] one\n- [x] two",
    "Notes.\n\n- [ ] one\n  - [x] nested\n  more\n- [x] two", "- [ ] one\n\n- [ ] two\n\nNotes after.", "Step A\n- [ ] a\nStep B\n- [ ] b"
  ],
  checklist: ["", "  - [ ] one\n  - [x] two\n    - [ ] deep", "  A note.\n\n  - [ ] one", "  - [x] one\n\n  After."]
};

test("bodies survive being split and put back together", () => {
  for (const [kind, list] of Object.entries(bodies)) {
    for (const raw of list) {
      const once = composeBody(parseBody(raw, kind), kind);
      assert.equal(composeBody(parseBody(once, kind), kind), once);
      assert.deepEqual(once.split("\n").filter(Boolean), raw.split("\n").filter(Boolean));
    }
  }
});

test("notes and entries can be changed separately", () => {
  const body = parseBody("Notes.\n\n- [ ] one\n  - [x] nested\n- [x] two", "dated");
  assert.equal(body.notes, "Notes.");
  body.notes = "New\n\nnotes";
  body.entries.splice(1, 1);
  body.entries.push({ done: false, text: " three " }, { done: false, text: "  " });
  assert.equal(composeBody(body, "dated"), "New\n\nnotes\n\n- [ ] one\n  - [x] nested\n- [ ] three");

  const item = parseBody("", "checklist");
  item.notes = "Why";
  item.entries.push({ done: true, text: "sub" });
  assert.equal(composeBody(item, "checklist"), "  Why\n\n  - [x] sub");
});

test("notes on both sides of entries are edited as one text", () => {
  const body = parseBody(bodies.dated.at(-1), "dated");
  assert.equal(body.mixed, true);
  assert.equal(body.notes, bodies.dated.at(-1));
});

const sample = "# P\n\n---\n2026-08-20: TODO: First.\n\nOld.\n\n---\n2026-08-21: TODO: Second.\n\n---\n2026-08-19 CHECKLIST: G\n- [x] Parent.\n  - [x] sub\n- [ ] Plain.\n";
const records = (content) => parseStatusFile(content, "", [], { locate: true }).records;

test("setBody replaces only the body of one record", () => {
  assert.equal(setBody(sample, 3, "New.\n\n- [ ] a").content, sample.replace("Old.", "New.\n\n- [ ] a"));
  assert.equal(setBody(sample, 3, "").content, sample.replace("\nOld.\n", ""));
  assert.equal(setBody(sample, 8, "Added.").content, sample.replace("Second.\n", "Second.\n\nAdded.\n"));
  assert.equal(setBody(sample, 12, "  - [x] sub\n  - [ ] more").content, sample.replace("- [x] Parent.\n  - [x] sub", "- [x] Parent.\n  - [x] sub\n  - [ ] more"));
  assert.equal(setBody(sample, 14, "  Last.").content, `${sample.trimEnd()}\n  Last.\n`);
  for (const [index, record] of records(sample).entries()) {
    const next = setBody(sample, record.location.line, "  x", {}).content;
    assert.equal(recordBody(next, records(next)[index]), "  x");
  }
});

test("setBody refuses text that would become other items, and stale changes", () => {
  assert.match(bodyProblem("a\n--- \nb"), /starts a new part/);
  assert.equal(bodyProblem("a\n  ---\n\t---\n----\nb"), "");
  assert.throws(() => setBody(sample, 3, "a\n---\nb"), /starts a new part/);
  assert.throws(() => setBody(sample, 14, "- [ ] another item"), /separate items/);
  assert.throws(() => setBody(sample, 3, "x", { expected: "other" }), /changed in the file/);
});

test("new items can have a body, also in files with Windows line endings", () => {
  const { content } = addRecord("# P\r\n", "Item", { date: "2026-12-15", body: "Notes\r\n\r\n- [ ] a\u0007" });
  assert.equal(content, "# P\r\n\r\n---\r\n2026-12-15 TODO: Item\r\n\r\nNotes\r\n\r\n- [ ] a\r\n");
});
