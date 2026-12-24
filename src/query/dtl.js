/**
 * Running DTL: --where and the search words are a test of one item, $item; --query is an expression
 * over $.items and $.projects.
 */
import DTL from "dtl-js";

/** A DTL expression, with the (: :) around it that may be left out. */
function wrap(expression) {
  return /^\s*\(:[^]*:\)\s*$/.test(expression) ? expression : `(: ${expression} :)`;
}

function evaluate(option, expression, input) {
  try {
    return DTL.apply(input, expression);
  } catch (error) {
    throw new Error(`${option} expression failed: ${String(error.message).trim()}`);
  }
}

/**
 * Turn an expression into a test of one item, which sees it as $item. It is tried once at once, so a
 * mistake stops the command even when there are no items.
 */
export function compileTest(option, expression) {
  if (typeof expression !== "string" || !expression.trim()) throw new Error(`${option} requires an expression, for example: --where '$item.status == "WIP"'`);
  const wrapped = wrap(expression);
  evaluate(option, wrapped, { item: {} });
  return (view) => Boolean(evaluate(option, wrapped, { item: view }));
}

/** Run a --query expression on the items and their projects, as $.items and $.projects. */
export function runQuery(expression, views, projects) {
  if (typeof expression !== "string" || !expression.trim()) throw new Error("--query requires an expression, for example: --query 'length($.items)'");
  return evaluate("--query", wrap(expression), { items: views, projects });
}

const keyOf = (record) => `${record?.source?.letter}:${record?.source?.line}`;

/** The items that a --query result consists of, or null when it is something else. */
export function itemsIn(result, items) {
  if (!Array.isArray(result)) return null;
  const known = new Map(items.map((item) => [keyOf(item), item]));
  const found = result.map((entry) => entry && typeof entry === "object" && Array.isArray(entry.identifiers) ? known.get(keyOf(entry)) : undefined);
  return found.every(Boolean) ? [...new Set(found)] : null;
}
