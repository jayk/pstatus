/**
 * tag, untag, title and rm: the actions that change the words of an item, or remove it.
 */
import { removeItem, removeTag, setTag, setTitle } from "../core/item.js";
import { cleanText, formatTag, printable } from "../core/tags.js";
import { shownPath } from "../core/paths.js";
import { changeResult, checkClaims } from "./status.js";

const TAG_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** Read "name value..." or "name:value" after tag or untag. The value may contain spaces. */
function tagArguments(action, words) {
  let [name = "", ...rest] = words;
  if (name.includes(":")) {
    rest = [name.slice(name.indexOf(":") + 1), ...rest].filter((word, index) => index > 0 || word !== "");
    name = name.slice(0, name.indexOf(":"));
  }
  const value = rest.join(" ").trim();
  if (!TAG_NAME.test(name)) {
    throw new Error(name ? `"${name}" cannot be a tag name. Use letters, digits, - and _, starting with a letter.` : `Say which tag, for example: pstatus A2 ${action} owner${action === "tag" ? ' "Jay Kuri"' : ""}`);
  }
  const lower = name.toLowerCase();
  if (lower === "claimed") throw new Error("Use claim and unclaim to change who has claimed an item.");
  if (lower === "done") throw new Error("The done tag follows the status. Use done or todo instead.");
  if (action === "tag" && !value) throw new Error(`Give the tag a value, for example: pstatus A2 tag ${name} "some value"`);
  return { name, value: value || null };
}

async function checked(context, action) {
  checkClaims(context.items, { action, user: await context.user(), config: context.config, options: context.options });
}

const tag = {
  name: "tag", takes: "items", changes: true, text: true,
  usage: "tag NAME VALUE...", summary: "Set a tag, replacing any with that name. The value may have spaces",
  check: ({ args }) => tagArguments("tag", args),
  async run(context) {
    const { name, value } = tagArguments("tag", context.args);
    await checked(context, "tag");
    const shown = printable(formatTag(name, value));
    return changeResult("tag", context.items.map((item) => {
      const changed = setTag(item, name, value);
      return { name: item.identifiers[0], changed, line: `${item.identifiers[0]} ${changed ? "tagged" : "already has"} ${shown}: ${printable(item.title)}` };
    }), context.options);
  }
};

const untag = {
  name: "untag", takes: "items", changes: true, text: true,
  usage: "untag NAME [VALUE]", summary: "Remove a tag, or only the one with that value",
  check: ({ args }) => tagArguments("untag", args),
  async run(context) {
    const { name, value } = tagArguments("untag", context.args);
    await checked(context, "untag");
    const shown = printable(formatTag(name, value));
    return changeResult("untag", context.items.map((item) => {
      const changed = removeTag(item, name, value);
      return { name: item.identifiers[0], changed, line: `${item.identifiers[0]} ${changed ? "untagged" : "has no"} ${shown}: ${printable(item.title)}` };
    }), context.options);
  }
};

const title = {
  name: "title", takes: "one", changes: true, text: true,
  usage: "title TEXT...", summary: "Change the title. Its tags stay",
  check: ({ args }) => {
    if (!cleanText(args.join(" "))) throw new Error('Give the new title, for example: pstatus A2 title "New title"');
  },
  async run(context) {
    await checked(context, "title");
    const [item] = context.items;
    const before = printable(item.title);
    const changed = setTitle(item, context.args.join(" "));
    const line = `${changed ? "Changed" : "Unchanged"} ${item.identifiers[0]}: ${before}\n     to: ${printable(item.title)}`;
    return changeResult("title", [{ name: item.identifiers[0], changed, line }], context.options);
  }
};

const rm = {
  name: "rm", takes: "one", changes: true,
  summary: "Remove the item and its notes",
  async run(context) {
    await checked(context, "rm");
    const [item] = context.items;
    const first = printable(item.doc.working.split("\n")[item.location.line].trim());
    const last = item === item.doc.items.at(-1);
    removeItem(item);
    const result = changeResult("rm", [{ name: item.identifiers[0], changed: true, line: `Removed ${item.identifiers[0]}: ${first}` }], context.options);
    if (!last && !context.options.dryRun) result.notes = [`Items after it in ${shownPath(item.doc.path, context.options.cwd)} have new numbers now.`];
    return result;
  }
};

export default [tag, untag, title, rm];
