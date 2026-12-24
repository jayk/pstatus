/**
 * Changes to the text of a status file, one item at a time. Each takes the file's content and the
 * zero-based line of the item, changes only that item's lines, and checks the result by parsing it again.
 */
import { bodyProblem } from "./body.js";
import { parseStatusFile, STATUS_MARKS } from "./parse.js";
import { cleanText, decodeTagValue, encodeTagValue, splitMetadata } from "./tags.js";

const DATED_LINE = /^(\d{4}-\d{2}-\d{2}:?\s+)([A-Za-z]+)(:\s*)(.*)$/;
const CHECKLIST_LINE = /^(- \[)([ xXwWbB])(\] )(.+)$/;
const DONE_TOKEN = /^done:\d{4}-\d{2}-\d{2}$/i;

/** Today as YYYY-MM-DD in local time. */
export function localDate(now = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function parse(content) {
  return parseStatusFile(content, "", [], { locate: true }).records;
}

function splitLine(line) {
  return line.endsWith("\r") ? [line.slice(0, -1), "\r"] : [line, ""];
}

function replaceLine(lines, index, replacer) {
  const [text, ending] = splitLine(lines[index]);
  lines[index] = replacer(text) + ending;
}

function recordAt(records, line) {
  const record = records.find((item) => item.location.line === line);
  if (!record) throw new Error("That item is no longer where it was. Nothing was changed.");
  return record;
}

/** The editable text of a record: its title plus metadata, as written in the file. */
export function recordText(content, record) {
  const [line] = splitLine(content.split("\n")[record.location.line]);
  return record.location.kind === "dated" ? DATED_LINE.exec(line)[4].trim() : CHECKLIST_LINE.exec(line)[4].trim();
}

function cleanBody(body) {
  return String(body)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/^(?:[ \t]*\n)+/, "")
    .replace(/(?:(?:^|\n)[ \t]*)+$/, "");
}

/** The lines below a record's first line, without the blank lines around them. */
export function recordBody(content, record) {
  return cleanBody(content.split("\n").slice(record.location.line + 1, record.location.end).join("\n"));
}

/** Append a new record, with optional notes and checklist entries, to the end of the file. */
export function addRecord(content, text, { date = localDate(), status = "TODO", body = "" } = {}) {
  const clean = cleanText(text);
  if (!clean) throw new Error("The item needs some text.");

  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  // Only add what is missing for one blank line, and leave the end of the file as it was.
  const isEmpty = !content.trim();
  const endsLine = isEmpty || content.endsWith("\n");
  const endsBlank = isEmpty || /\n[ \t]*\r?\n$/.test(content);
  const next = `${content}${endsLine ? "" : eol}${endsBlank ? "" : eol}---${eol}${date} ${status}: ${clean}${eol}`;

  const records = parse(next);
  const added = records.at(-1);
  if (records.length !== parse(content).length + 1 || added.status !== status) {
    throw new Error("The item needs a title, not only tags or HTML.");
  }
  const { line } = added.location;
  return body ? setBody(next, line, body) : { content: next, line };
}

/** Replace a record's notes and checklist. `expected` is the body the change was based on. */
export function setBody(content, line, body, { expected = null } = {}) {
  const before = parse(content);
  const record = recordAt(before, line);
  const current = recordBody(content, record);
  if (expected !== null && cleanBody(expected) !== current) {
    throw new Error("The notes or checklist changed in the file since you opened this item, so nothing was saved. Copy your text, then open the item again.");
  }
  const clean = cleanBody(body);
  if (clean === current) return { content, line };
  const problem = bodyProblem(clean);
  if (problem) throw new Error(problem);

  const { kind, end } = record.location;
  const lines = content.split("\n");
  const ending = lines[line].endsWith("\r") ? "\r" : "";
  const old = lines.slice(line + 1, end);
  const isBlank = (value) => !value.trim();
  const firstText = old.findIndex((value) => !isBlank(value));
  const lastText = old.findLastIndex((value) => !isBlank(value));
  // Keep the blank lines around the body as they were.
  const leading = firstText > 0 ? old.slice(0, firstText) : firstText === -1 && kind === "dated" ? [ending] : [];
  const trailing = old.slice(lastText + 1);
  const replacement = clean ? [...leading, ...clean.split("\n").map((value) => value + ending)] : [];
  if (!trailing.length && end === lines.length) trailing.push("");
  lines.splice(line + 1, end - line - 1, ...replacement, ...trailing);

  const next = lines.join("\n");
  const after = parse(next);
  const isSame = after.length === before.length
    && after.every((item, index) => item.title === before[index].title)
    && recordBody(next, recordAt(after, line)) === clean;
  if (!isSame) throw new Error("These notes would be read as separate items. Nothing was saved.");
  return { content: next, line };
}

/**
 * Write a status into a record's first line: the word after the date, or the mark of a checklist line.
 * DONE adds a done: tag with the date, and any other status removes it.
 */
function writeStatus(lines, record, status, date) {
  const dated = record.location.kind === "dated";
  replaceLine(lines, record.location.line, (line) => {
    const [, open, , close, rest] = (dated ? DATED_LINE : CHECKLIST_LINE).exec(line);
    const prefix = open + (dated ? status : STATUS_MARKS[status]) + close;
    const { title, tokens } = splitMetadata(rest);
    // A date that is already there says when the item was really done.
    if (status === "DONE" && tokens.some((token) => DONE_TOKEN.test(token))) return prefix + rest;
    const kept = tokens.filter((token) => !DONE_TOKEN.test(token));
    let text = kept.length === tokens.length ? rest.trimEnd() : [title, ...kept].join(" ");
    if (status === "DONE") text += ` done:${date}`;
    return prefix + text;
  });
}

/** Change the status of the record on the given zero-based line. */
export function setStatus(content, line, status, { date = localDate() } = {}) {
  const record = recordAt(parse(content), line);
  if (record.status === status) return { content, line };

  const lines = content.split("\n");
  writeStatus(lines, record, status, date);

  const next = lines.join("\n");
  const actual = recordAt(parse(next), line).status;
  if (actual !== status) throw new Error(`The item's own text keeps it ${actual}. Edit the file to change it.`);
  return { content: next, line };
}

/** Replace a record's title and metadata. With `keepTags`, existing tags stay unless the new text sets them. */
export function editRecord(content, line, text, { keepTags = false } = {}) {
  let clean = cleanText(text);
  if (!clean) throw new Error("The item needs some text.");

  const before = parse(content);
  const record = recordAt(before, line);
  const dated = record.location.kind === "dated";
  if (keepTags) {
    const keyOf = (token) => token.slice(0, token.indexOf(":")).toLowerCase();
    const replaced = new Set(splitMetadata(clean).tokens.map(keyOf));
    const kept = splitMetadata(recordText(content, record)).tokens.filter((token) => !replaced.has(keyOf(token)));
    clean = [clean, ...kept].join(" ");
  }

  const lines = content.split("\n");
  replaceLine(lines, line, (current) => {
    const match = (dated ? DATED_LINE : CHECKLIST_LINE).exec(current);
    return match[1] + match[2] + match[3] + clean;
  });

  const next = lines.join("\n");
  const after = parse(next);
  if (after.length !== before.length || !after.find((item) => item.location.line === line)?.title) {
    throw new Error("The item needs a title, not only tags or HTML.");
  }
  return { content: next, line };
}

/** Delete a record together with its body or sub-items. */
export function removeRecord(content, line) {
  const before = parse(content);
  const record = recordAt(before, line);
  const lines = content.split("\n");
  let { start, end } = record.location;

  const isLastInFile = end === lines.length;
  const isFollowedByItem = before.some((item) => item.location.kind === "checklist" && item.location.start === end);
  // Keep the blank lines that separate a checklist from the next section.
  if (record.location.kind === "checklist" && !isFollowedByItem) {
    while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
  }
  lines.splice(start, end - start);

  let next = lines.join("\n");
  if (isLastInFile) next = next.trimEnd() ? next.trimEnd() + (content.includes("\r\n") ? "\r\n" : "\n") : "";
  if (parse(next).length !== before.length - 1) throw new Error("The item could not be removed cleanly. Nothing was changed.");
  return { content: next, line: null };
}

/** Tick or untick one checklist entry inside a record. */
export function setCheck(content, line, index, done) {
  const record = recordAt(parse(content), line);
  const pattern = record.location.kind === "dated" ? /^(- \[)[ xX](\] .+)$/ : /^( {1,3}- \[)[ xX](\] .+)$/;
  const lines = content.split("\n");
  const matches = [];
  for (let position = line + 1; position < record.location.end; position += 1) {
    if (pattern.test(splitLine(lines[position])[0])) matches.push(position);
  }
  if (matches.length !== record.checklist.length || !Number.isInteger(index) || !(index in matches)) {
    throw new Error("That checklist entry could not be found. Nothing was changed.");
  }
  replaceLine(lines, matches[index], (text) => text.replace(pattern, `$1${done ? "x" : " "}$2`));
  return { content: lines.join("\n"), line };
}

/** Set one tag on an item, replacing any with that name, or remove it with null. */
export function setTag(content, line, name, value) {
  const record = recordAt(parse(content), line);
  const { title, tokens } = splitMetadata(recordText(content, record));
  const others = tokens.filter((token) => token.slice(0, token.indexOf(":")).toLowerCase() !== name.toLowerCase());
  const tag = value === null ? [] : [`${name}:${encodeTagValue(value)}`];
  return editRecord(content, line, [title, ...others, ...tag].join(" "));
}

/** Remove a tag, or with `value` only the tags of that name that have that value. */
export function removeTag(content, line, name, value = null) {
  const record = recordAt(parse(content), line);
  const { title, tokens } = splitMetadata(recordText(content, record));
  const matches = (token) => {
    const separator = token.indexOf(":");
    return token.slice(0, separator).toLowerCase() === name.toLowerCase() && (value === null || decodeTagValue(token.slice(separator + 1)) === value);
  };
  // A checklist item also has the tags of its CHECKLIST line, which only that line can lose.
  if (record.location.kind === "checklist" && !tokens.some(matches) && record.metadata[name.toLowerCase()] !== undefined) {
    throw new Error(`The ${name} tag comes from the CHECKLIST line above this item. Change it there, or give this item its own ${name} tag.`);
  }
  return editRecord(content, line, [title, ...tokens.filter((token) => !matches(token))].join(" "));
}
