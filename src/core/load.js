/**
 * Reading the status files of a configuration into memory. Each file becomes a document with its text
 * and its items. Actions change the items, and through them the document's `working` text; writing that
 * text back is the job of files.js.
 */
import { stat } from "node:fs/promises";
import { reportFile } from "./diagnostics.js";
import { readText } from "./files.js";
import { assignLetters, fileKey, identifiersFor } from "./names.js";
import { parseStatusFile } from "./parse.js";

/** Why a file could not be read, without its full path, which a snapshot does not reveal. */
export function describeReadError(error) {
  if (error.code === "ENOENT") return "does not exist";
  if (error.code === "EACCES" || error.code === "EPERM") return "cannot be read (permission denied)";
  if (error.code === "EISDIR") return "is a directory";
  return error.code ? `cannot be read (${error.code})` : error.message;
}

/** The fields of a record that change when its file changes. Names and the document stay. */
function refreshFields(item, record) {
  const { date, status, title, body, metadata, checklist, derived, location } = record;
  Object.assign(item, { date, status, title, body, metadata, checklist, derived, location, kind: location.kind });
  item.source = { ...item.source, line: record.source.line };
}

/** Turn a parsed record into an item of `doc` at `position` (from 1). */
function makeItem(record, doc, position) {
  const item = {
    ...record,
    kind: record.location.kind,
    identifiers: identifiersFor({ letter: doc.letter, project: doc.project, position, metadata: record.metadata }),
    source: { ...record.source, letter: doc.letter },
    ...(doc.label ? { label: doc.label } : {})
  };
  // Not part of the item's data, so not in the snapshot or in JSON.
  Object.defineProperty(item, "doc", { value: doc, enumerable: false, writable: true });
  return item;
}

function parse(doc, text, warnings = []) {
  return parseStatusFile(text, doc.displayPath, warnings, { projectName: doc.project }).records;
}

/** Parse a document's working text again, after a change, and bring its items up to date. */
export function refreshDoc(doc) {
  const records = parse(doc, doc.working);
  if (records.length !== doc.items.length) throw new Error(`${doc.displayPath} would not read as expected after this change. Nothing was changed.`);
  records.forEach((record, index) => refreshFields(doc.items[index], record));
}

/** A new item at the end of a document, after addRecord put it in the working text. */
export function appendItem(doc) {
  const record = parse(doc, doc.working).at(-1);
  const item = makeItem(record, doc, doc.items.length + 1);
  doc.items.push(item);
  return item;
}

async function loadDoc(config, project, entry, letter, warnings) {
  const doc = {
    path: entry.path, displayPath: entry.displayPath, project: project.label, label: entry.label ?? null,
    letter, key: fileKey(config, entry.path), content: null, working: null, info: null, items: [], error: null
  };
  try {
    reportFile(entry.path);
    // In this order, a change made in between is noticed the next time.
    doc.info = await stat(entry.path);
    doc.content = doc.working = await readText(entry.path);
  } catch (error) {
    doc.error = describeReadError(error);
    return doc;
  }
  doc.items = parse(doc, doc.content, warnings).map((record, index) => makeItem(record, doc, index + 1));
  return doc;
}

/**
 * Read every status file of the configuration. A file that cannot be read is a document with an `error`
 * and no items. `warnings` are about the text of the files.
 */
export async function loadFiles(config) {
  const letters = assignLetters(config);
  const warnings = [];
  const docs = await Promise.all(config.files.flatMap((project) => project.entries
    .map((entry) => loadDoc(config, project, entry, letters.get(entry.path), warnings))));
  return { docs, warnings: warnings.sort() };
}

/** The documents of the files at these paths, for a change that only needs them. */
export async function loadDocs(config, paths) {
  const letters = assignLetters(config);
  const wanted = new Set(paths);
  return Promise.all(config.files.flatMap((project) => project.entries.filter((entry) => wanted.has(entry.path))
    .map((entry) => loadDoc(config, project, entry, letters.get(entry.path), []))));
}

/** A document made from text, for code that has no file, such as tests. */
export function docFromText(content, { path = "STATUS.md", displayPath = path, project = "test", letter = "A", label = null } = {}) {
  const doc = { path, displayPath, project, label, letter, key: null, content, working: content, info: null, items: [], error: null };
  doc.items = parse(doc, content).map((record, index) => makeItem(record, doc, index + 1));
  return doc;
}

/** Every item of these documents. */
export function itemsOf(docs) {
  return docs.flatMap((doc) => doc.items);
}
