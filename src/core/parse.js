import { metadataValue, parseEta, parseMetadata } from "./tags.js";

export const STATUSES = ["TODO", "WIP", "BLOCKED", "DONE"];
const STATUS_VALUES = new Set(STATUSES);

// Only real HTML elements are stripped, so placeholders such as <stream> survive.
const HTML_TAGS = [
  "a", "abbr", "address", "area", "article", "aside", "audio", "b", "base", "bdi", "bdo", "big", "blockquote", "body", "br",
  "button", "canvas", "caption", "center", "cite", "code", "col", "colgroup", "data", "datalist", "dd", "del", "details", "dfn",
  "dialog", "div", "dl", "dt", "em", "embed", "fieldset", "figcaption", "figure", "font", "footer", "form", "frame", "frameset",
  "h[1-6]", "head", "header", "hgroup", "hr", "html", "i", "iframe", "img", "input", "ins", "kbd", "label", "legend", "li", "link",
  "main", "map", "mark", "marquee", "math", "menu", "meta", "meter", "nav", "noscript", "object", "ol", "optgroup", "option",
  "output", "p", "param", "picture", "pre", "progress", "q", "rp", "rt", "ruby", "s", "samp", "script", "section", "select",
  "slot", "small", "source", "span", "strike", "strong", "style", "sub", "summary", "sup", "svg", "table", "tbody", "td",
  "template", "textarea", "tfoot", "th", "thead", "time", "title", "tr", "track", "tt", "u", "ul", "var", "video", "wbr"
].join("|");
const HTML_TAG = new RegExp(`</?(?:${HTML_TAGS})(?:\\s[^>]*)?/?>`, "gi");

export function stripHtml(text) {
  let result = text;
  let previous;
  // Repeat so that removing one tag cannot assemble another.
  do {
    previous = result;
    result = result.replace(/<!--[^]*?-->/g, "").replace(HTML_TAG, "");
  } while (result !== previous);
  return result.trim();
}

function checklistSummary(checklist) {
  const checklistTotal = checklist.length;
  const checklistCompleted = checklist.filter((item) => item.done).length;
  const checklistHasBlockedItem = checklist.some((item) => /\bBLOCKED\b/i.test(item.text));
  return {
    checklistTotal,
    checklistCompleted,
    checklistPercent: checklistTotal ? Math.round((checklistCompleted / checklistTotal) * 100) : 0,
    checklistHasBlockedItem
  };
}

function extractChecklist(text) {
  const checklist = [];
  for (const line of text.split("\n")) {
    if (/^\s+- \[[ xX]\] /.test(line)) continue;
    const match = /^- \[([ xX])\] (.+)$/.exec(line.replace(/\r$/, ""));
    if (match) checklist.push({ done: /x/i.test(match[1]), text: stripHtml(match[2]) });
  }
  return checklist;
}

/** The status of a checklist item, from its mark: [ ] TODO, [W] WIP, [B] BLOCKED, [X] DONE. */
export const CHECKLIST_MARKS = { " ": "TODO", W: "WIP", B: "BLOCKED", X: "DONE" };
export const STATUS_MARKS = { TODO: " ", WIP: "W", BLOCKED: "B", DONE: "x" };
const CHECKLIST_ITEM = /^- \[([ xXwWbB])\] (.+)$/;
const SUB_ITEM = /^ {1,3}- \[([ xX])\] (.+)$/;
// Tags that name one item only, so a checklist line does not pass them to its items.
const OWN_TAGS = new Set(["id"]);

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Read one part of the file, between --- lines. A part belongs to pstatus only when its first line starts
 * with a date: then it is one item, or with CHECKLIST a list of items. Any other part is the user's own.
 */
function parseSection(section, lineOffset, sourceFile, warnings) {
  const lines = section.split("\n");
  const statusIndex = lines.findIndex((line) => line.trim().length > 0);
  if (statusIndex === -1) return null;
  const line = lines[statusIndex].replace(/\r$/, "");
  if (!/^\d{4}-\d{2}-\d{2}(?=[\s:]|$)/.test(line)) return null;
  const lineNumber = lineOffset + statusIndex + 1;
  const match = /^(\d{4}-\d{2}-\d{2}):?\s+([A-Za-z]+):\s*(.*)$/.exec(line);
  if (!match) {
    warnings.push(`${sourceFile}:${lineNumber}: a line that starts with a date needs a status, as in "2026-12-22 TODO: Title". This part is ignored.`);
    return null;
  }
  const [, date, rawStatus, remainder] = match;
  const status = rawStatus.toUpperCase();
  if (!isDate(date) || !(STATUS_VALUES.has(status) || status === "CHECKLIST")) {
    warnings.push(`${sourceFile}:${lineNumber}: invalid date or status ignored.`);
    return null;
  }
  const { title, metadata } = parseMetadata(remainder);
  const cleanTitle = stripHtml(title);
  if (status === "CHECKLIST") {
    return { kind: "checklist", records: parseChecklist(lines.slice(statusIndex + 1), lineNumber, sourceFile, warnings, { date, title: cleanTitle, metadata }) };
  }
  if (!cleanTitle) {
    warnings.push(`${sourceFile}:${lineNumber}: empty title ignored.`);
    return null;
  }
  const body = stripHtml(trimBlankLines(lines.slice(statusIndex + 1)).join("\n"));
  return { kind: "dated", records: [makeRecord({ date, status, title: cleanTitle, body, metadata, checklist: extractChecklist(body), sourceFile, line: lineNumber })] };
}

/** Remove the indentation that all non-blank lines share, as the lines below a checklist item have. */
function dedent(lines) {
  const indents = lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)[0].length);
  const common = indents.length ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(Math.min(common, /^[ \t]*/.exec(line)[0].length)));
}

function trimBlankLines(lines) {
  const kept = [...lines];
  while (kept[0]?.trim() === "") kept.shift();
  while (kept.at(-1)?.trim() === "") kept.pop();
  return kept;
}

function makeRecord({ date, status, title, body, metadata, checklist, sourceFile, line }) {
  const eta = metadataValue(metadata, "eta");
  const etaMinutes = eta ? parseEta(eta) : undefined;
  return {
    date, status, title, body, metadata, checklist,
    derived: { ...(etaMinutes === undefined ? {} : { etaMinutes }), ...checklistSummary(checklist) },
    source: { file: sourceFile, line }
  };
}

/**
 * The items of a CHECKLIST part: each top-level line is one, with the lines indented below it as its
 * notes and sub-items. Each gets the date and tags of the CHECKLIST line, and its title as task_group.
 * Its own tags win over the ones it gets.
 */
function parseChecklist(lines, headerLine, sourceFile, warnings, header) {
  const shared = Object.fromEntries(Object.entries(header.metadata).filter(([key]) => !OWN_TAGS.has(key)));
  if (header.title) shared.task_group = header.title;
  const items = [];
  lines.forEach((raw, index) => {
    const line = raw.replace(/\r$/, "");
    const top = CHECKLIST_ITEM.exec(line);
    if (top) items.push({ mark: top[1].toUpperCase(), text: top[2], line: headerLine + index + 1, lines: [] });
    else items.at(-1)?.lines.push(line);
  });
  const records = [];
  for (const item of items) {
    const { title, metadata } = parseMetadata(item.text);
    const cleanTitle = stripHtml(title);
    if (!cleanTitle) {
      warnings.push(`${sourceFile}:${item.line}: empty title ignored.`);
      continue;
    }
    const checklist = item.lines.map((line) => SUB_ITEM.exec(line)).filter(Boolean)
      .map((sub) => ({ done: /x/i.test(sub[1]), text: stripHtml(sub[2]) }));
    records.push(makeRecord({
      date: header.date, status: CHECKLIST_MARKS[item.mark], title: cleanTitle,
      body: stripHtml(dedent(trimBlankLines(item.lines)).join("\n")), metadata: { ...shared, ...metadata }, checklist, sourceFile, line: item.line
    }));
  }
  return records;
}

/**
 * Parse one status file, recording recoverable record defects as warnings.
 * With `locate`, each record also gets a `location` for editing: its kind and its zero-based line range.
 */
export function parseStatusFile(content, sourceFile, warnings = [], { projectName = null, locate = true } = {}) {
  const lines = content.split("\n");
  const separators = lines.reduce((all, line, index) => {
    if (/^---[ \t]*\r?$/.test(line)) all.push(index);
    return all;
  }, []);
  const records = [];
  for (let index = 0; index < separators.length; index += 1) {
    const start = separators[index] + 1;
    const end = separators[index + 1] ?? lines.length;
    const section = lines.slice(start, end).join("\n");
    const part = parseSection(section, separators[index] + 1, sourceFile, warnings);
    if (!part) continue;
    if (part.kind === "dated") {
      const [record] = part.records;
      if (locate) record.location = { kind: "dated", start: separators[index], line: record.source.line - 1, end };
      records.push(record);
      continue;
    }
    const checklistRecords = part.records;
    if (locate) {
      checklistRecords.forEach((item, position) => {
        const line = item.source.line - 1;
        const next = checklistRecords[position + 1];
        item.location = { kind: "checklist", start: line, line, end: next ? next.source.line - 1 : end };
      });
    }
    records.push(...checklistRecords);
  }
  return { name: projectName || /^#\s+(.+?)\s*$/m.exec(content)?.[1] || sourceFile, statusFile: sourceFile, records };
}
