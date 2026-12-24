import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import { compileTest } from "../src/query/dtl.js";
import { searchFields, termsExpression } from "../src/query/terms.js";

const records = [
  { status: "TODO", title: "Write article", body: "About revocation", date: "2026-08-20", identifiers: ["A1", "web/1"], metadata: { type: "write", tag: ["blog", "security"], "task-group": "a/b" }, checklist: [{ text: "Draft outline", done: false }], derived: { etaMinutes: 90 } },
  { status: "WIP", title: "Old work", body: "", date: "2026-08-10", identifiers: ["A2", "web/2"], metadata: {}, checklist: [], derived: {} }
];

/** The titles of the records that match these search words, as the command line runs them. */
function search(...terms) {
  const matches = compileTest("search", termsExpression(terms));
  return records.filter((record) => matches({ ...record, project: "Vouchsafe", ...searchFields(record, "Vouchsafe") })).map((record) => record.title);
}

test("search words become one DTL expression", () => {
  assert.equal(termsExpression([]), null);
  assert.equal(termsExpression(["signup"]), "$item.text =~ /signup/im");
  assert.equal(termsExpression(["type:test", "eta:1h"]), '($item.tags["type"] =~ /test/im) && ($item.derived.etaMinutes <= 60)');
  assert.equal(termsExpression(["eta:=90m"]), "$item.derived.etaMinutes == 90");
  assert.equal(termsExpression(["a/b"]), "$item.text =~ /a\\/b/im");
});

test("search words match text and tags, all of them", () => {
  assert.deepEqual(search("vouch", "type:write"), ["Write article"]);
  assert.deepEqual(search("tag:security"), ["Write article"]);
  assert.deepEqual(search("tag:^blog$"), ["Write article"]);
  assert.deepEqual(search("outline"), ["Write article"]);
  assert.deepEqual(search("eta:2h"), ["Write article"]);
  assert.deepEqual(search("eta:1h"), []);
  assert.deepEqual(search("eta:=1.5h"), ["Write article"]);
  assert.deepEqual(search("revocation", "type:code"), []);
  assert.deepEqual(search("status:wip"), ["Old work"]);
  assert.deepEqual(search("id:web/2"), ["Old work"]);
  assert.deepEqual(search("task-group:a/b"), ["Write article"]);
  assert.deepEqual(search("project:vouch"), ["Write article", "Old work"]);
});

test("rejects invalid regular expressions", () => {
  assert.throws(() => search("["), /Invalid regular expression/);
});
