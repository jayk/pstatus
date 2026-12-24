/**
 * Tags: the name:value words at the end of an item's first line, and the text around them.
 * The browser board uses these same functions, so both always agree on what is a tag.
 */

/** Links and local addresses look like name:value but belong to the title. */
export function isMetadataToken(name, value) {
  return !value.startsWith("//") && !(name.toLowerCase() === "localhost" && /^\d+(?:\/|$)/.test(value));
}

/**
 * Write a tag value. Plain text stays as it is. Anything with spaces, colons, other characters
 * or a leading ? is URL-encoded after a ?, as in claimed:?Jay%20Kuri.
 */
export function encodeTagValue(value) {
  const text = String(value);
  const isPlain = /^[!-~]+$/.test(text) && !text.includes(":") && !text.startsWith("?") && !text.startsWith("//");
  return isPlain ? text : `?${encodeURIComponent(text)}`;
}

/** Read a tag value. Only one that starts with ? is decoded, so values like 50% stay as written. */
export function decodeTagValue(raw) {
  if (!raw.startsWith("?")) return raw;
  try {
    return decodeURIComponent(raw.slice(1));
  } catch {
    return raw;
  }
}

/** Split an item's text into its title and the raw name:value tokens at its end. */
export function splitMetadata(text) {
  const tokens = [];
  let title = text.trim();
  // Only consume valid metadata from the end so colons in the title stay literal.
  while (true) {
    const match = /(?:^|\s)([A-Za-z][A-Za-z0-9_-]*):([^\s:]+)$/.exec(title);
    if (!match || !isMetadataToken(match[1], match[2])) break;
    tokens.unshift(`${match[1]}:${match[2]}`);
    title = title.slice(0, match.index).trimEnd();
  }
  return { title, tokens };
}

/** The title and the tags of an item's text. A tag given more than once has a list of values. */
export function parseMetadata(text) {
  const { title, tokens } = splitMetadata(text);
  const metadata = {};
  for (const token of tokens) {
    const separator = token.indexOf(":");
    const key = token.slice(0, separator).toLowerCase();
    const value = decodeTagValue(token.slice(separator + 1));
    const current = metadata[key];
    metadata[key] = current === undefined ? value : Array.isArray(current) ? [...current, value] : [current, value];
  }
  return { title, metadata };
}

/** The last value of a tag, or undefined. */
export function metadataValue(metadata, name) {
  const value = metadata[name];
  return Array.isArray(value) ? value.at(-1) : value;
}

/** Every value of a tag, as a list. */
export function tagValues(metadata, name) {
  return [metadata[name.toLowerCase()] ?? []].flat();
}

/** Minutes in an ETA such as 30m, 1h, 1.5h or 2h30m, or undefined. */
export function parseEta(value) {
  const match = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+)m)?$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return undefined;
  return Math.round((Number(match[1] || 0) * 60) + Number(match[2] || 0));
}

/** Reduce any input to one safe line of text. */
export function cleanText(text) {
  return String(text).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
}

/** Status files can come from other people, so never pass control characters to the terminal. */
export function printable(text) {
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ");
}

/** A tag as it is shown: a value with spaces is quoted, so it does not read as a tag and a word. */
export function formatTag(name, value) {
  return value === null || value === undefined ? name : `${name}:${/[\s:"]/.test(value) ? JSON.stringify(value) : value}`;
}

/** Who has claimed an item, or null. */
export function claimantOf(item) {
  return tagValues(item.metadata ?? {}, "claimed")[0] || null;
}

export function sameClaimant(left, right) {
  return String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
}

/** The names that an item needs to be DONE first: its needs tags, each of which may list several, separated by commas. */
export function needsOf(item) {
  return tagValues(item.metadata, "needs").flatMap((value) => String(value).split(",")).map((name) => name.trim()).filter(Boolean);
}
