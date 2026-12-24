/*
 * The part of an item below its first line: notes and checklist entries.
 * These functions also run in the browser, so they must not use anything outside this file.
 */

/**
 * Split a body into notes and checklist entries. Entries keep the lines nested below them.
 * Lines are also kept as they were written, so that composeBody can return unchanged ones exactly.
 */
export function parseBody(raw, kind) {
  // In a checklist section the entries of an item are indented one level below it.
  const entryPattern = kind === "checklist" ? /^( {1,3}- )\[([ xX])\] (.+)$/ : /^(- )\[([ xX])\] (.+)$/;
  const nestedPattern = kind === "checklist" ? /^(?: {4,}|\t)\s*\S/ : /^\s+\S/;
  const parts = [];
  let blanks = [];
  // The blank lines between the notes and the checklist.
  let gap = [""];
  for (const line of raw ? raw.split("\n") : []) {
    if (!line.trim()) {
      blanks.push(line);
      continue;
    }
    const last = parts.at(-1);
    const entry = entryPattern.exec(line);
    if (entry) {
      if (last?.type === "notes") gap = blanks;
      else if (last) last.lines.push(...blanks);
      const done = entry[2] !== " ";
      parts.push({ type: "entry", prefix: entry[1], done, text: entry[3], lines: [], original: { line, mark: entry[2], done, text: entry[3] } });
    } else if (last && (last.type === "notes" || nestedPattern.test(line))) {
      last.lines.push(...blanks, line);
    } else {
      if (last) gap = blanks;
      parts.push({ type: "notes", lines: [line] });
    }
    blanks = [];
  }

  const notes = parts.filter((part) => part.type === "notes");
  if (notes.length > 1) return { mixed: true, notes: raw, entries: [], notesFirst: true };
  const noteLines = (notes[0]?.lines ?? []).map((line) => ({ line, shown: kind === "checklist" ? line.replace(/^ {1,2}/, "") : line }));
  return {
    mixed: false,
    notes: noteLines.map(({ shown }) => shown).join("\n"),
    noteLines,
    entries: parts.filter((part) => part.type === "entry"),
    notesFirst: !notes.length || parts[0].type === "notes",
    gap
  };
}

/**
 * Put a body back together. Entries without text are left out. Whatever was not changed
 * comes back exactly as it was, so that a version control diff shows only the real change.
 */
export function composeBody({ mixed, notes, noteLines = [], entries, notesFirst, gap = [""] }, kind) {
  const trimmedNotes = notes.replace(/^(?:[ \t]*\n)+/, "").replace(/(?:\n[ \t]*)+$/, "");
  if (mixed) return trimmedNotes;
  const indent = kind === "checklist" ? "  " : "";
  const unused = [...noteLines];
  const notesBlock = !trimmedNotes.trim() ? [] : trimmedNotes.split("\n").map((shown) => {
    const index = unused.findIndex((item) => item.shown === shown);
    if (index !== -1) return unused.splice(index, 1)[0].line;
    // Two spaces at the end are a line break in Markdown. A single one is only a leftover from typing.
    return shown.trim() ? indent + shown.replace(/(\S) $/, "$1") : "";
  });
  const checklistBlock = entries.filter((entry) => entry.text.trim()).flatMap((entry) => {
    const { original } = entry;
    const isSame = original && original.done === entry.done && original.text === entry.text;
    const mark = original?.done === entry.done ? original.mark : entry.done ? "x" : " ";
    return [isSame ? original.line : `${entry.prefix ?? `${indent}- `}[${mark}] ${entry.text.trim()}`, ...(entry.lines ?? [])];
  });
  while (checklistBlock.length && !checklistBlock.at(-1).trim()) checklistBlock.pop();
  if (!notesBlock.length || !checklistBlock.length) return [...notesBlock, ...checklistBlock].join("\n");
  return (notesFirst ? [...notesBlock, ...gap, ...checklistBlock] : [...checklistBlock, ...gap, ...notesBlock]).join("\n");
}

/** Explain why a body cannot be saved, or return an empty string. */
export function bodyProblem(raw) {
  return /^---[ \t]*$/m.test(raw) ? 'A line that is "---" starts a new part of the file. Indent it, or use "***" for a divider.' : "";
}
