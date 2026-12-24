/**
 * Which items a command is about: by name, or the items in the scope that match the search words,
 * --where, next and --query. A name means the item that was listed under it, so it is checked against
 * the snapshot from before the command.
 */
import { reportDetail, reportWarning } from "../core/diagnostics.js";
import { itemsOf } from "../core/load.js";
import { locateItem, parseRef } from "../core/names.js";
import { recordOf } from "../core/snapshot.js";
import { claimantOf, needsOf } from "../core/tags.js";
import { compileTest, itemsIn, runQuery } from "./dtl.js";
import { searchFields, termsExpression } from "./terms.js";

/** An item as DTL sees it: its data, its project, and the fields that search words look in. */
export function viewOf(item) {
  const record = recordOf(item);
  return { ...record, project: item.doc.project, ...searchFields(record, item.doc.project) };
}

/** The same item once, also when its file belongs to two projects. */
function unique(items) {
  return [...new Map(items.map((item) => [`${item.doc?.path ?? item.source.letter}:${item.source.line}`, item])).values()];
}

function namedIn(records, term) {
  const wanted = term.toLowerCase();
  return records.filter((record) => record.identifiers.some((name) => name.toLowerCase() === wanted));
}

function ambiguous(term, records, all) {
  const lines = records.map((record) => {
    const others = record.identifiers.filter((name) => namedIn(all, name).length === 1);
    return `  ${others.join(" or ") || "(no other name)"}: ${record.title}`;
  });
  return new Error(`"${term}" is ambiguous: it names ${records.length} items. Nothing was changed. Use another name:\n${lines.join("\n")}`);
}

/** The item a name means: the one listed under it before, found in its file as it is now. Null if none. */
function resolveName(term, { docs, previous, all }) {
  const listedRecords = previous ? unique(previous.projects.flatMap((project) => project.records)) : [];
  const listed = namedIn(listedRecords, term);
  if (listed.length > 1) throw ambiguous(term, listed, listedRecords);
  if (listed.length === 1) {
    const [record] = listed;
    const key = previous.files.find((file) => file.letter === record.source.letter)?.key;
    const doc = docs.find((candidate) => candidate.key === key && !candidate.error);
    if (!doc) throw new Error(`The configuration changed since "${term}" was listed. Nothing was changed. Run pstatus to see the items.`);
    const siblings = listedRecords.filter((sibling) => sibling.source.letter === record.source.letter);
    const found = locateItem(record, siblings, doc.items);
    if (!found) throw new Error(`"${term}" (${record.title}) was changed or removed since it was listed. Nothing was changed. Run pstatus to see the items.`);
    return found;
  }
  const current = unique(namedIn(all, term));
  if (current.length > 1) throw ambiguous(term, current, all);
  return current[0] ?? null;
}

function unknownName(term, scope, all) {
  const ref = parseRef(term);
  if (ref && !ref.letter && !ref.name) {
    const candidates = [...new Set(scope.files.map((file) => `${file.letter}${ref.number}`))].filter((name) => namedIn(all, name).length);
    const advice = candidates.length ? `Did you mean ${candidates.join(" or ")}?` : "Names are like A2 or web/2. Run pstatus to see the items.";
    return new Error(`"${term}" does not say which file the item is in. ${advice} To search for this text, use: pstatus -q ${term}`);
  }
  return new Error(`There is no item named "${term}". Run pstatus or pstatus all to see the items. To search for this text, use: pstatus -q ${term}`);
}

/** The first item that is ready: TODO, claimed by nobody, and everything it needs is DONE. */
function nextOf(candidates, all) {
  const problems = new Set();
  // Every item is checked, so that a mistake in any needs tag is reported.
  const [ready] = candidates.filter((item) => item.status === "TODO" && !claimantOf(item) && needsOf(item).every((name) => {
    const found = namedIn(all, name);
    // A name that means nothing may be a typing mistake, so the item waits and that is reported.
    if (!found.length) problems.add(`${item.identifiers[0]} needs ${name}, but no item has that name, so it is never next.`);
    return found.length > 0 && found.every((other) => other.status === "DONE");
  }));
  for (const problem of problems) reportWarning(problem);
  return ready ? [ready] : [];
}

/**
 * Select items. `query` has the words of the query, the -q terms, where, query, next and done.
 * Returns the items, how they were selected (name, search, next, query or scope), and for --query its result.
 */
export function selectItems({ docs, previous, scope, query, projects }) {
  const all = itemsOf(docs);
  let named = null;
  if (query.words.length && !query.terms.length) {
    const found = query.words.map((term) => resolveName(term, { docs, previous, all }));
    const missing = query.words.find((term, index) => !found[index]);
    if (!missing) named = unique(found);
    else if (parseRef(missing)) throw unknownName(missing, scope, all);
  }
  const words = named ? [] : [...query.words, ...query.terms];
  let items = named ?? unique(all.filter((item) => scope.has(item.doc.project, item.doc.letter)));
  if (!named && !query.done && !query.next) items = items.filter((item) => item.status !== "DONE");

  const search = termsExpression(words);
  if (search) reportDetail(`Search: --where '${search}'`);
  const tests = [search && compileTest("search", search), query.where && compileTest("--where", query.where)].filter(Boolean);
  if (tests.length) items = items.filter((item) => {
    const view = viewOf(item);
    return tests.every((test) => test(view));
  });
  if (query.next) items = nextOf(items, all);
  if (query.query !== null && query.query !== undefined) {
    const views = items.map(viewOf);
    const result = runQuery(query.query, views, projects);
    return { items: itemsIn(result, items), by: "query", result };
  }
  return { items, by: named ? "name" : query.next ? "next" : words.length ? "search" : query.where ? "where" : "scope" };
}
