/**
 * done, wip, todo, blocked, claim and unclaim. Each gets the selected items and changes them in memory.
 */
import { claim, setStatus, unclaim } from "../core/item.js";
import { reportWarning } from "../core/diagnostics.js";
import { claimantOf, printable, sameClaimant } from "../core/tags.js";
import { failsOnClaimed } from "../core/user.js";

const STATUSES = { done: "DONE", wip: "WIP", todo: "TODO", blocked: "BLOCKED" };

function nameOf(item) {
  return item.identifiers[0];
}

/** One line about one item, and whether it changed. */
export function changeResult(action, entries, options) {
  return {
    kind: "change", action, dryRun: options.dryRun,
    lines: entries.map((entry) => entry.line),
    changed: entries.filter((entry) => entry.changed).map((entry) => entry.name),
    unchanged: entries.filter((entry) => !entry.changed).map((entry) => entry.name)
  };
}

/**
 * Changing an item that someone else has claimed: claim and unclaim refuse without --force, naming every
 * item in the way. Other actions warn, or refuse when the configuration says so.
 */
export function checkClaims(items, { action, user, config, options }) {
  const { force, environment } = options;
  const others = items.filter((item) => claimantOf(item) && !sameClaimant(claimantOf(item), user));
  if (!others.length) return;
  const list = others.map((item) => `${nameOf(item)} is claimed by ${printable(claimantOf(item))}`).join(", ");
  if (action === "claim" || action === "unclaim") {
    if (force) return;
    const advice = action === "claim" ? "Use --force to take them over." : "Use --force to release them.";
    throw new Error(`${list}${action === "unclaim" ? ", not by you" : ""}. Nothing was changed. ${others.length === 1 ? advice.replace("them", "it") : advice}`);
  }
  if (failsOnClaimed(config, environment) && !force) throw new Error(`${list}. Nothing was changed. Use --force to change it anyway.`);
  reportWarning(`${list}, not by you (${printable(user)}).`);
}

function statusAction(action) {
  const status = STATUSES[action];
  return {
    name: action, takes: "items", changes: true,
    summary: `Set the status to ${status}${status === "DONE" ? ", with a done:<date> tag" : ""}`,
    async run({ items, options, user, config }) {
      checkClaims(items, { action, user: await user(), config, options });
      const entries = items.map((item) => {
        const changed = setStatus(item, status);
        const title = printable(item.title);
        const line = changed ? `${nameOf(item)} ${status}: ${title}` : `${nameOf(item)} is already ${status}: ${title}`;
        return { name: nameOf(item), changed, line };
      });
      return changeResult(action, entries, options);
    }
  };
}

const claimAction = {
  name: "claim", takes: "items", changes: true,
  summary: "Claim items: they get claimed:<you>, and become WIP if they were TODO or BLOCKED",
  async run({ items, options, user, config }) {
    const me = await user();
    checkClaims(items, { action: "claim", user: me, config, options });
    const entries = items.map((item) => {
      const before = item.status;
      const changed = claim(item, me, { force: options.force });
      const becomes = item.status !== before ? `, now ${item.status}` : "";
      const line = changed ? `${nameOf(item)} claimed by ${printable(me)}${becomes}: ${printable(item.title)}` : `${nameOf(item)} is already claimed by you: ${printable(item.title)}`;
      return { name: nameOf(item), changed, line };
    });
    return changeResult("claim", entries, options);
  }
};

const unclaimAction = {
  name: "unclaim", takes: "items", changes: true,
  summary: "Remove the claim. The status stays as it is",
  async run({ items, options, user, config }) {
    const me = await user();
    checkClaims(items, { action: "unclaim", user: me, config, options });
    const entries = items.map((item) => {
      const claimant = claimantOf(item);
      const changed = unclaim(item, me, { force: options.force });
      const line = changed ? `${nameOf(item)} released by ${printable(claimant)}: ${printable(item.title)}` : `${nameOf(item)} was not claimed: ${printable(item.title)}`;
      return { name: nameOf(item), changed, line };
    });
    return changeResult("unclaim", entries, options);
  }
};

export default [...Object.keys(STATUSES).map(statusAction), claimAction, unclaimAction];
