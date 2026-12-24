const COLORS = { TODO: 33, WIP: 32, BLOCKED: 31, DONE: 34, dim: 2, bold: 1 };

/** Colour for a terminal, and none when the output goes elsewhere or NO_COLOR is set. */
export function paint(text, color, stream = process.stdout) {
  if (!stream.isTTY || process.env.NO_COLOR) return text;
  return `\u001b[${COLORS[color]}m${text}\u001b[0m`;
}
