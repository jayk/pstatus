/**
 * Search words, turned into one DTL expression about $item, so that every search runs as DTL.
 * `pstatus -v` shows the expression, which can be copied into --where and changed.
 *
 *   signup       $item.text =~ /signup/im       a word anywhere: title, notes, tags, checklist, status
 *   type:test    $item.tags["type"] =~ /test/im a tag, or id, project, status, title, date or label
 *   eta:1h       $item.derived.etaMinutes <= 60 an ETA of at most an hour; eta:=1h for exactly
 */
import { parseEta } from "../core/tags.js";

function checkPattern(pattern) {
  try {
    new RegExp(pattern, "im");
  } catch {
    throw new Error(`Invalid regular expression: ${pattern}`);
  }
}

/** A DTL regular expression literal for a pattern, with any / in it escaped. */
function regexLiteral(pattern) {
  checkPattern(pattern);
  return `/${pattern.replace(/\\.|\//g, (part) => part === "/" ? "\\/" : part)}/im`;
}

function termExpression(term) {
  const separator = term.indexOf(":");
  if (separator <= 0) return `$item.text =~ ${regexLiteral(term)}`;
  const name = term.slice(0, separator).toLowerCase();
  const value = term.slice(separator + 1);
  if (name === "eta") {
    const exact = value.startsWith("=");
    const minutes = parseEta(exact ? value.slice(1) : value);
    if (minutes !== undefined) return `$item.derived.etaMinutes ${exact ? "==" : "<="} ${minutes}`;
  }
  return `$item.tags[${JSON.stringify(name)}] =~ ${regexLiteral(value)}`;
}

/** One DTL expression that is true for items that match every term, or null for no terms. */
export function termsExpression(terms) {
  if (!terms.length) return null;
  return terms.map((term) => terms.length > 1 ? `(${termExpression(term)})` : termExpression(term)).join(" && ");
}

function values(value) {
  return value === undefined || value === null ? [] : [value].flat().map(String);
}

/**
 * The fields that search words look in, added to an item for DTL: `text` has everything that a plain
 * word matches, one value per line, and `tags` has every tag and field as text, one value per line.
 */
export function searchFields(record, project) {
  const fields = {
    ...Object.fromEntries(Object.entries(record.metadata).map(([key, value]) => [key, values(value).join("\n")])),
    id: record.identifiers.join("\n"), project, status: record.status, title: record.title, date: record.date, label: record.label ?? ""
  };
  const text = [
    project, record.label, record.status, record.title, record.body, record.date,
    ...Object.entries(record.metadata).flatMap(([key, value]) => [key, ...values(value)]),
    ...record.checklist.flatMap((entry) => [entry.text, entry.done ? "done" : "todo"])
  ].filter((value) => value !== undefined && value !== null && value !== "").join("\n");
  return { text, tags: fields };
}
