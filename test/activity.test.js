import "./env.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { dashboardHtml } from "../src/web/dashboard.js";

const source = await readFile(new URL("../src/web/dashboard-activity.js", import.meta.url), "utf8");
const context = vm.createContext({});
vm.runInContext(source, context);

/** An item as the snapshot has it. `place` is its number in the file. */
function item(place, title, status = "TODO", metadata = {}, body = "") {
  return { identifiers: [`A${place}`], source: { letter: "A" }, date: "2026-12-30", title, status, metadata, body };
}

const snapshotOf = (records) => ({ projects: [{ name: "web", records }] });

/** What the board says about each difference between two lists of items: its kind and its message. */
function changesBetween(before, after) {
  context.before = snapshotOf(before);
  context.after = snapshotOf(after);
  return JSON.parse(vm.runInContext(`{
    const old = keyItems(before);
    JSON.stringify(compareItems(old, matchRenamed(old, keyItems(after))).map((change) => [change.kind, describeChange(change)]));
  }`, context));
}

test("nothing is announced when nothing changed", () => {
  assert.deepEqual(changesBetween([], []), []);
  assert.deepEqual(changesBetween([item(1, "Login")], [item(1, "Login")]), []);
});

test("each change of one item is one event, with who did it", () => {
  const mine = { claimed: "agent-1" };
  const cases = [
    [["TODO"], ["WIP", mine], "claimed", "@agent-1 claimed 'Login'"],
    [["WIP", mine], ["DONE", { ...mine, done: "2026-12-30" }], "completed", "@agent-1 completed 'Login'"],
    [["WIP"], ["DONE"], "completed", "'Login' is done"],
    [["WIP", mine], ["BLOCKED", mine], "blocked", "@agent-1 is blocked on 'Login'"],
    [["TODO"], ["BLOCKED"], "blocked", "'Login' is blocked"],
    [["BLOCKED"], ["TODO"], "unblocked", "'Login' is no longer blocked"],
    [["TODO"], ["WIP"], "started", "'Login' is in progress"],
    [["TODO", mine], ["WIP", mine], "started", "@agent-1 started 'Login'"],
    [["WIP"], ["TODO"], "stopped", "'Login' is back to TODO"],
    [["DONE", mine], ["WIP", mine], "reopened", "'Login' was reopened"],
    [["WIP", mine], ["WIP"], "released", "@agent-1 released 'Login'"],
    [["WIP", mine], ["WIP", { claimed: "agent-2" }], "claimed", "@agent-2 claimed 'Login'"]
  ];
  for (const [before, after, kind, text] of cases) {
    assert.deepEqual(changesBetween([item(1, "Login", ...before)], [item(1, "Login", ...after)]), [[kind, text]]);
  }
});

test("notes and checklists light up the card without an announcement", () => {
  assert.deepEqual(changesBetween([item(1, "Login", "WIP", {}, "- [ ] a")], [item(1, "Login", "WIP", {}, "- [x] a")]), [["edited", null]]);
});

test("an item is still the same one when the items above it are removed or added", () => {
  const before = [item(1, "Old"), item(2, "Login"), item(3, "Logout")];
  assert.deepEqual(changesBetween(before, [item(1, "Login"), item(2, "Logout")]), [["removed", "'Old' was removed"]]);
  assert.deepEqual(changesBetween([item(1, "Login")], [item(1, "New"), item(2, "Login")]), [["added", "'New' was added"]]);
});

test("a new title is an edit, with or without an id", () => {
  assert.deepEqual(changesBetween([item(1, "Login")], [item(1, "Sign in")]), [["edited", null]]);
  const id = { id: "AUTH-1" };
  assert.deepEqual(changesBetween([item(1, "Login", "TODO", id)], [item(4, "Sign in", "TODO", id)]), [["edited", null]]);
});

test("items that are exactly alike are kept apart", () => {
  const twins = [item(1, "Test"), item(2, "Test")];
  assert.deepEqual(changesBetween(twins, twins), []);
  assert.deepEqual(changesBetween(twins, [item(1, "Test"), item(2, "Test", "DONE")]), [["completed", "'Test' is done"]]);
});

test("both kinds of dashboard have the activity code and its places on the page", async () => {
  for (const editable of [false, true]) {
    const html = await dashboardHtml(null, {}, { editable });
    assert.match(html, /function createActivity/);
    for (const id of ["activity-completed", "activity-log", "show-activity"]) assert.match(html, new RegExp(`id="${id}"`));
  }
});
