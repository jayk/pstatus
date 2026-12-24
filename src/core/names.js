import path from "node:path";
import { createHash } from "node:crypto";

const LETTER_REF = /^([A-Za-z]{1,3})(\d+)$/;
const NAME_REF = /^([^:]+)\/(\d+)$/;

/** 0 is A, 25 is Z, 26 is AA, as in a spreadsheet. */
export function letterAt(index) {
  let letters = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(65 + (rest - 1) % 26) + letters;
  }
  return letters;
}

/** Recognize the shape of the names that every item has: A2, web/2, or a bare 2, which does not say enough. */
export function parseRef(term) {
  if (/^\d+$/.test(term ?? "")) return { number: Number(term) };
  const letter = LETTER_REF.exec(term ?? "");
  if (letter) return { letter: letter[1].toUpperCase(), number: Number(letter[2]) };
  const name = NAME_REF.exec(term ?? "");
  return name ? { name: name[1], number: Number(name[2]) } : null;
}

/** Identifies a file in a snapshot without revealing where it is. */
export function fileKey(config, file) {
  const base = config.configPath ? path.dirname(config.configPath) : config.output;
  return createHash("sha256").update(path.relative(base, file).split(path.sep).join("/")).digest("hex").slice(0, 16);
}

/** Every status file gets a letter: its place in the configuration, or in the order in which a scan finds it. */
export function assignLetters(config) {
  const letters = new Map();
  for (const { entries } of config.files) {
    for (const entry of entries) {
      if (!letters.has(entry.path)) letters.set(entry.path, letterAt(letters.size));
    }
  }
  return letters;
}

/** The names of the item at a position in its file. The first is the one that is shown. */
export function identifiersFor({ letter, project, position, metadata }) {
  const names = [`${letter}${position}`, `${project}/${position}`, ...[metadata.id ?? []].flat()];
  const seen = new Set();
  return names.filter((name) => !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()));
}

function titleOf(record) {
  return record.title.replace(/^BLOCKED:?\s+/i, "");
}

function describe(record) {
  return JSON.stringify([record.status, titleOf(record), record.metadata, record.body]);
}

/** What stays the same when only the status, notes or checklist of an item change. */
function describeText(record) {
  const { done, ...metadata } = record.metadata;
  return JSON.stringify([titleOf(record), metadata]);
}

/**
 * Find an item from a snapshot in its file as it is now, also when it moved. Null when it is gone or says
 * something else. `siblings` are the snapshot's items from the same file.
 */
export function locateItem(item, siblings, current) {
  const same = current.filter((record) => describe(record) === describe(item));
  if (same.length) return same.find((record) => record.source.line === item.source.line) ?? same[0];
  // An item that is exactly another one from the snapshot cannot be this one.
  const others = new Set(siblings.filter((sibling) => sibling !== item).map(describe));
  const changed = current.filter((record) => describeText(record) === describeText(item) && !others.has(describe(record)));
  return changed.length === 1 ? changed[0] : null;
}
