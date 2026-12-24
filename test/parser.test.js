import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { parseStatusFile } from "../src/core/parse.js";
import { parseEta } from "../src/core/tags.js";

test("parses records, trailing metadata, body, and duplicate metadata", () => {
  const warnings = [];
  const project = parseStatusFile(`# Example Project

---
2026-08-20: todo: Investigate title: punctuation. ETA:2h30m type:research tag:one tag:two

Body with **Markdown** and <script>unsafe</script>.

---
2026-08-21: DONE: Finished it. completed:2026-08-22
`, "/tmp/STATUS.md", warnings);
  assert.deepEqual(warnings, []);
  assert.equal(project.name, "Example Project");
  assert.equal(project.records[0].status, "TODO");
  assert.equal(project.records[0].title, "Investigate title: punctuation.");
  assert.deepEqual(project.records[0].metadata, { eta: "2h30m", type: "research", tag: ["one", "two"] });
  assert.equal(project.records[0].derived.etaMinutes, 150);
  assert.equal(project.records[0].source.line, 4);
  assert.equal(project.records[0].body, "Body with **Markdown** and unsafe.");
});

test("accepts dated records with or without a colon after the date", () => {
  const withColon = parseStatusFile(`---
2026-08-22: TODO: With colon eta:1h
`, "/tmp/with-colon.md", [], { projectName: "Example" });
  const withoutColon = parseStatusFile(`---
2026-08-22 TODO: Without colon eta:2h
`, "/tmp/without-colon.md", [], { projectName: "Example" });

  assert.equal(withColon.records[0].title, "With colon");
  assert.equal(withColon.records[0].derived.etaMinutes, 60);
  assert.equal(withoutColon.records[0].title, "Without colon");
  assert.equal(withoutColon.records[0].derived.etaMinutes, 120);
});

test("strips html from titles, bodies, and checklist items before storing records", () => {
  const project = parseStatusFile(`---
2026-08-20: TODO: Fix <b>markup</b> ETA:1h

<div>Body</div> text.
- [ ] Review <em>output</em>.
`, "/tmp/STATUS.md", [], { projectName: "Example" });
  assert.equal(project.records[0].title, "Fix markup");
  assert.equal(project.records[0].body, "Body text.\n- [ ] Review output.");
  assert.deepEqual(project.records[0].checklist, [{ done: false, text: "Review output." }]);
});

test("extracts checklist progress from the body of a dated record", () => {
  const project = parseStatusFile(`# Example Project

---
2026-08-20: TODO: Ship parser update. ETA:1h

- [x] Write tests.
- [ ] Update docs.
  - [x] Nested detail should be ignored.
`, "/tmp/STATUS.md", []);
  assert.deepEqual(project.records[0].checklist, [
    { done: true, text: "Write tests." },
    { done: false, text: "Update docs." }
  ]);
  assert.deepEqual(project.records[0].derived, {
    etaMinutes: 60,
    checklistTotal: 2,
    checklistCompleted: 1,
    checklistPercent: 50,
    checklistHasBlockedItem: false
  });
});

test("a CHECKLIST part makes each top-level line an item, with the date and tags of the CHECKLIST line", () => {
  const warnings = [];
  const project = parseStatusFile(`# Example Project

---
2026-08-21 CHECKLIST: Node network type:code priority:low id:NET

Notes about the list are not an item.

- [x] Align node server configuration.
  - [x] Decide whether to use identity_file.
  - [x] Update shipped examples.

- [w] Implement the network abstractions. priority:high
  - [ ] Add peerLink.js.
  Why it matters.

- [B] Waiting on the API decision. task_group:Other claimed:?Jay%20Kuri
- [ ] Plain one id:P1
- [X] Upper done
- [?] Not an item mark
`, "/tmp/STATUS.md", warnings);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project.records.map((record) => [record.status, record.title, record.date]), [
    ["DONE", "Align node server configuration.", "2026-08-21"],
    ["WIP", "Implement the network abstractions.", "2026-08-21"],
    ["BLOCKED", "Waiting on the API decision.", "2026-08-21"],
    ["TODO", "Plain one", "2026-08-21"],
    ["DONE", "Upper done", "2026-08-21"]
  ]);
  assert.deepEqual(project.records.map((record) => record.metadata), [
    { type: "code", priority: "low", task_group: "Node network" },
    { type: "code", priority: "high", task_group: "Node network" },
    { type: "code", priority: "low", task_group: "Other", claimed: "Jay Kuri" },
    { type: "code", priority: "low", task_group: "Node network", id: "P1" },
    { type: "code", priority: "low", task_group: "Node network" }
  ]);
  assert.deepEqual(project.records[0].checklist, [
    { done: true, text: "Decide whether to use identity_file." },
    { done: true, text: "Update shipped examples." }
  ]);
  assert.match(project.records[1].body, /Why it matters/);
  assert.match(project.records[4].body, /Not an item mark/);
});

test("only a --- at the start of a line starts a new part", () => {
  const { records } = parseStatusFile("---\n2026-08-21 TODO: A\n\n```yaml\n  ---\n\t---\nkey: value\n```\n---   \n2026-08-21 TODO: B\n\n```\n---\n```\n", "/tmp/a.md", [], { locate: true });
  assert.deepEqual(records.map((record) => record.title), ["A", "B"]);
  assert.match(records[0].body, /  ---\n\t---\nkey: value/);
  assert.equal(records[1].body, "```");
});

test("only a part that starts with a date is read, with or without a colon after the date", () => {
  const warnings = [];
  const { records } = parseStatusFile("---\n2026-08-21 TODO: A\n---\n\n2026-08-21: wip: B\n---\n- [ ] mine\n---\nText 2026-08-21 TODO: no\n---\n  2026-08-21 TODO: indented\n---\n2026-08-21 Notes from the meeting\n", "/tmp/a.md", warnings);
  assert.deepEqual(records.map((record) => [record.status, record.title]), [["TODO", "A"], ["WIP", "B"]]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /a\.md:13: a line that starts with a date needs a status/);
});

test("ignores malformed records and no longer requires a heading for project naming", () => {
  const warnings = [];
  const fallbackProject = parseStatusFile("---\nnot a record", "/tmp/a.md", warnings);
  assert.equal(fallbackProject.name, "/tmp/a.md");
  assert.equal(fallbackProject.records.length, 0);
  const project = parseStatusFile("# Project\n---\n2026-02-30: TODO: impossible", "/tmp/b.md", warnings);
  assert.equal(project.records.length, 0);
  assert.match(warnings.at(-1), /invalid date or status/);
});

test("parses supported duration forms and leaves invalid forms unknown", () => {
  assert.equal(parseEta("30m"), 30);
  assert.equal(parseEta("1.5h"), 90);
  assert.equal(parseEta("2h30m"), 150);
  assert.equal(parseEta("soon"), undefined);
});

test("keeps links, local addresses and placeholders in titles", () => {
  const titles = [
    ["check signup on localhost:8080", {}],
    ["read https://example.com/docs", {}],
    ["handle <stream> names", {}],
    ["check signup on localhost:8080 ETA:1h", { eta: "1h" }]
  ];
  for (const [text, metadata] of titles) {
    const [record] = parseStatusFile(`---\n2026-08-20: TODO: ${text}\n`, "/tmp/a.md").records;
    assert.equal(record.title, text.replace(" ETA:1h", ""));
    assert.deepEqual(record.metadata, metadata);
  }
});

test("a checklist item's status comes from its mark alone", () => {
  const { records } = parseStatusFile("---\n2026-01-01 CHECKLIST:\n- [ ] BLOCKED: Webhooks.\n  - [x] Get secret.\n- [x] Open sub-items\n  - [ ] one\n", "/tmp/a.md");
  assert.deepEqual(records.map((record) => record.status), ["TODO", "DONE"]);
  assert.deepEqual(records[0].metadata, {});
});

test("the notes of a checklist item keep their indentation relative to each other", () => {
  const [record] = parseStatusFile("---\n2026-01-01 CHECKLIST: G\n- [ ] Item\n  - [x] one\n    detail\n  - [ ] two\n", "S.md").records;
  assert.equal(record.body, "- [x] one\n  detail\n- [ ] two");
  assert.equal(record.checklist.length, 2);
});
