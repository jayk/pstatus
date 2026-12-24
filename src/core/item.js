/**
 * Changes to items in memory. Each one changes the working text of the item's document and brings the
 * item up to date from it, so an item always says what its file will say. Nothing is written here.
 * Each returns whether anything changed.
 */
import { appendItem, refreshDoc } from "./load.js";
import { addRecord, editRecord, localDate, removeRecord, removeTag as removeTagText, setBody as setBodyText, setCheck as setCheckText, setStatus as setStatusText, setTag as setTagText } from "./text.js";
import { claimantOf, sameClaimant, tagValues } from "./tags.js";

function change(item, edit) {
  const { doc } = item;
  if (item.removed) throw new Error(`${item.identifiers[0]} was removed.`);
  const before = doc.working;
  doc.working = edit(doc.working, item.location.line).content;
  if (doc.working === before) return false;
  refreshDoc(doc);
  return true;
}

/** Set the status. DONE adds done:<date>, and any other status removes it. */
export function setStatus(item, status, { date = localDate() } = {}) {
  if (item.status === status) return false;
  return change(item, (content, line) => setStatusText(content, line, status, { date }));
}

/** Set one tag, replacing any with that name. */
export function setTag(item, name, value) {
  const values = tagValues(item.metadata, name);
  if (values.length === 1 && values[0] === value) return false;
  return change(item, (content, line) => setTagText(content, line, name, value));
}

/** Remove a tag, or only the ones with that value. */
export function removeTag(item, name, value = null) {
  const values = tagValues(item.metadata, name);
  if (value === null ? !values.length : !values.includes(value)) return false;
  return change(item, (content, line) => removeTagText(content, line, name, value));
}

/** Change the title. The tags stay, unless the new text sets them. */
export function setTitle(item, text) {
  return change(item, (content, line) => editRecord(content, line, text, { keepTags: true }));
}

/** Replace the title and the tags, as the board does. */
export function setText(item, text) {
  return change(item, (content, line) => editRecord(content, line, text));
}

/** Replace the notes and checklist. `expected` is the text the change was based on. */
export function setBody(item, body, { expected = null } = {}) {
  return change(item, (content, line) => setBodyText(content, line, body, { expected }));
}

/** Tick or untick one checklist entry. */
export function setCheck(item, index, done) {
  return change(item, (content, line) => setCheckText(content, line, index, done));
}

/**
 * Claim an item for `user`: it gets claimed:<user> and, if it was TODO or BLOCKED, becomes WIP.
 * Someone else's claim is only taken over with `force`.
 */
export function claim(item, user, { force = false } = {}) {
  const claimant = claimantOf(item);
  if (claimant && sameClaimant(claimant, user)) return false;
  if (claimant && !force) throw new Error(`${item.identifiers[0]} is claimed by ${claimant}. Use --force to take it over.`);
  setTag(item, "claimed", user);
  if (item.status === "TODO" || item.status === "BLOCKED") setStatus(item, "WIP");
  return true;
}

/** Remove the claim. Someone else's is only removed with `force`. The status stays as it is. */
export function unclaim(item, user, { force = false } = {}) {
  const claimant = claimantOf(item);
  if (!claimant) return false;
  if (!sameClaimant(claimant, user) && !force) throw new Error(`${item.identifiers[0]} is claimed by ${claimant}, not by you. Use --force to release it.`);
  return change(item, (content, line) => setTagText(content, line, "claimed", null));
}

/** Remove the item with its notes or sub-items. */
export function removeItem(item) {
  const { doc } = item;
  const before = doc.working;
  doc.working = removeRecord(doc.working, item.location.line).content;
  doc.items.splice(doc.items.indexOf(item), 1);
  item.removed = true;
  try {
    refreshDoc(doc);
  } catch (error) {
    doc.working = before;
    throw error;
  }
  return true;
}

/** Add an item at the end of a document, with optional notes. Returns the new item. */
export function addItem(doc, text, { body = "" } = {}) {
  if (doc.error) throw new Error(`${doc.displayPath} ${doc.error}, so nothing was added.`);
  doc.working = addRecord(doc.working, text, { body }).content;
  return appendItem(doc);
}

/** The documents whose text these changes changed. */
export function changedDocs(docs) {
  return docs.filter((doc) => doc.working !== doc.content);
}
