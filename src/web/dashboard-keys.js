/* Browser code for keyboard use of the board. It is included in every dashboard. */

const HINT_LETTERS = "asdfghjklqwertyuiopzxcvbnm";
const STATUS_KEYS = { t: "TODO", w: "WIP", b: "BLOCKED", d: "DONE" };

/**
 * What the help screen lists, and where: on the board, in an open card, or while adding an item.
 * `edit` marks entries that only exist in an editable dashboard.
 */
const SHORTCUTS = [
  { title: "Board", where: ["board"], keys: [
    [["h", "j", "k", "l"], "Move left, down, up, right. Arrow keys work too"],
    [["Home", "End"], "Go to the top or bottom of the column"],
    [["Enter"], "Open the selected card"],
    [["Ctrl+/"], "Label everything you can click. Type a label to click it"],
    [["Ctrl+Space", "/"], "Search. Enter or \u2193 goes to the results"],
    [["r"], "Refresh"],
    [["Ctrl+=", "a"], "Add an item to the project under the cursor or mouse", "edit"],
    [["u"], "Undo the last status change made on the board", "edit"]
  ] },
  { title: "Selected or open card", where: ["board", "card"], edit: true, keys: [
    [["t", "w", "b", "d"], "Change to TODO, WIP, BLOCKED or DONE"],
    [["e"], "Edit all fields"],
    [["Ctrl+Backspace"], "Delete. Press it twice to confirm"]
  ] },
  { title: "Open card", where: ["board", "card"], edit: true, keys: [
    [["s"], "Choose a status"],
    [["n"], "Edit the notes"],
    [["c"], "Add a checklist entry"]
  ] },
  { title: "While editing or adding", where: ["board", "card", "add"], edit: true, keys: [
    [["Ctrl+Enter"], "Save"]
  ] },
  { title: "Anywhere", where: ["board", "card", "add"], keys: [
    [["F1"], "Show or close this help"],
    [["?"], "The same, when you are not typing"],
    [["Esc"], "Leave or close what you are in"]
  ] }
];

/** One letter each when that is enough for all of them, and otherwise two letters each. */
function hintLabels(count) {
  const letters = [...HINT_LETTERS];
  const labels = count <= letters.length ? letters : letters.flatMap((first) => letters.map((second) => first + second));
  return labels.slice(0, count);
}

/** The letter on a key, also on keyboards that type another alphabet. */
function letterOf(event) {
  if (/^[a-z]$/i.test(event.key)) return event.key.toLowerCase();
  return /^Key[A-Z]$/.test(event.code) && event.key.length === 1 ? event.code.slice(3).toLowerCase() : "";
}

function isTextField(element) {
  if (!element) return false;
  if (element.matches("textarea, select, [contenteditable='true']")) return true;
  return element.matches("input") && !["checkbox", "radio", "button", "submit"].includes(element.type);
}

function hasModifier(event) {
  return event.ctrlKey || event.metaKey || event.altKey;
}

/** Call `onOutside` for a click that both starts and ends outside the dialog's box. */
function onClickOutside(dialog, onOutside) {
  const isOutside = (event) => {
    const box = dialog.getBoundingClientRect();
    return event.target === dialog
      && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
  };
  let startedOutside = false;
  dialog.addEventListener("pointerdown", (event) => {
    // A click beside an open menu only closes the menu.
    startedOutside = isOutside(event) && !dialog.querySelector(":popover-open");
  });
  dialog.addEventListener("click", (event) => {
    if (startedOutside && isOutside(event)) onOutside();
    startedOutside = false;
  });
}

function createHelp(dialog, { editable, getConfigName }) {
  const list = dialog.querySelector(".help-groups");
  const tabs = [...dialog.querySelectorAll("[role='tab']")];
  dialog.querySelectorAll(editable ? ".help-read" : ".help-edit").forEach((item) => item.remove());

  function showTab(tab) {
    for (const item of tabs) {
      const isCurrent = item === tab;
      item.setAttribute("aria-selected", String(isCurrent));
      item.tabIndex = isCurrent ? 0 : -1;
      const panel = dialog.querySelector(`#${item.getAttribute("aria-controls")}`);
      panel.hidden = !isCurrent;
      if (isCurrent) panel.scrollTop = 0;
    }
  }

  tabs.forEach((tab, index) => {
    tab.onclick = () => showTab(tab);
    tab.onkeydown = (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const next = tabs[(index + 1) % tabs.length];
      showTab(next);
      next.focus();
    };
  });

  function describeConfig() {
    const name = getConfigName();
    const target = dialog.querySelector(".help-config");
    target.textContent = name ? "This board uses the configuration " : "This board uses no configuration file.";
    if (!name) return;
    const code = document.createElement("code");
    code.textContent = name;
    target.append(code, ".");
  }

  /** List only what works where the reader is now. */
  function fill(place) {
    list.replaceChildren();
    for (const group of SHORTCUTS) {
      if (!group.where.includes(place) || (group.edit && !editable)) continue;
      const section = document.createElement("section");
      const title = document.createElement("h3");
      title.textContent = group.title;
      const rows = document.createElement("dl");
      for (const [keys, description, only] of group.keys) {
        if (only === "edit" && !editable) continue;
        const term = document.createElement("dt");
        keys.forEach((key) => {
          const node = document.createElement("kbd");
          node.textContent = key;
          term.append(node, " ");
        });
        const detail = document.createElement("dd");
        detail.textContent = description;
        rows.append(term, detail);
      }
      section.append(title, rows);
      list.append(section);
    }
  }

  const toggle = () => {
    if (dialog.open) {
      dialog.close();
      return;
    }
    const isOpen = (selector) => document.querySelector(selector).open;
    fill(isOpen("#modal") ? "card" : isOpen("#add-dialog") ? "add" : "board");
    describeConfig();
    showTab(tabs[0]);
    dialog.showModal();
    tabs[0].focus();
  };
  dialog.querySelector(".help-close").onclick = () => dialog.close();
  onClickOutside(dialog, () => dialog.close());
  document.addEventListener("keydown", (event) => {
    const isQuestionMark = event.key === "?" && !hasModifier(event) && !isTextField(event.target);
    if (event.key !== "F1" && !isQuestionMark) return;
    event.preventDefault();
    toggle();
  });
  return { toggle };
}

/** Labels on everything that can be clicked. While they show, all typing goes to them. */
function createHints(layer) {
  let hints = [];
  let typed = "";

  function isReachable(element, box) {
    const points = [[box.left + box.width / 2, box.top + box.height / 2], [box.left + 6, box.top + 6], [box.right - 6, box.bottom - 6]];
    return points.some(([x, y]) => {
      const found = document.elementFromPoint(x, y);
      return found && element.contains(found);
    });
  }

  function close() {
    hints = [];
    typed = "";
    layer.replaceChildren();
    layer.hidden = true;
  }

  function open() {
    const targets = [...document.querySelectorAll("main button, main input, main select, main a[href]")]
      .filter((element) => !element.disabled)
      .map((element) => ({ element, box: element.getBoundingClientRect() }))
      .filter(({ element, box }) => box.width && box.height && isReachable(element, box));
    const labels = hintLabels(targets.length);
    hints = targets.slice(0, labels.length).map(({ element, box }, index) => {
      const node = document.createElement("span");
      node.className = "hint";
      node.textContent = labels[index];
      node.style.left = `${Math.max(2, box.left - 4)}px`;
      node.style.top = `${Math.max(2, box.top - 6)}px`;
      return { element, node, label: labels[index] };
    });
    layer.replaceChildren(...hints.map((hint) => hint.node));
    layer.hidden = hints.length === 0;
  }

  function filter(next) {
    if (!hints.some((hint) => hint.label.startsWith(next))) return;
    typed = next;
    const match = hints.find((hint) => hint.label === typed);
    if (match) {
      close();
      match.element.focus();
      if (isTextField(match.element)) match.element.select?.();
      else match.element.click();
      return;
    }
    for (const hint of hints) hint.node.hidden = !hint.label.startsWith(typed);
  }

  // The labels are drawn at fixed places, so they cannot outlive a change of view.
  for (const name of ["scroll", "resize", "blur", "pointerdown"]) {
    window.addEventListener(name, () => { if (hints.length) close(); }, { capture: true, passive: true });
  }

  return {
    open,
    close,
    isOpen: () => hints.length > 0,
    press(event) {
      if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const letter = hasModifier(event) ? "" : letterOf(event);
      if (letter) filter(typed + letter);
      else if (event.key === "Backspace" && typed) filter(typed.slice(0, -1));
      else close();
    }
  };
}

/**
 * Keyboard control of the board. The cursor is the browser's own focus; it is also
 * remembered by item, so that it survives when the board is drawn again.
 */
function createKeyboard({ board, search, editable, getConfigName, actions }) {
  const hints = createHints(document.querySelector("#hints"));
  const help = createHelp(document.querySelector("#help-dialog"), { editable, getConfigName });
  let cursor = null;
  let pointer = null;
  let isPointerLatest = false;
  let redraw = null;

  const visibleColumns = () => [...board.querySelectorAll(".column")].filter((column) => column.offsetParent);

  /** Where the cursor can stop in a column: its cards, then the button that adds one. */
  /** The part of a column that scrolls, below its heading. */
  const bodyOf = (column) => column.querySelector(".column-body");

  function stopsIn(column) {
    const cards = [...column.querySelectorAll(".card")];
    const buttons = [...column.querySelectorAll(".column-add")];
    return cards.length ? [...cards, ...buttons.slice(-1)] : buttons.slice(0, 1);
  }

  function focusStop(element) {
    if (!element) return;
    element.focus({ preventScroll: true });
    // A card that is sliding to a new place is drawn away from where it belongs, and scrollIntoView goes by
    // where it is drawn. So put the cards in their own places while it measures. This is not visible,
    // because the browser does not draw anything until the script is done.
    board.classList.add("cards-in-place");
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    board.classList.remove("cards-in-place");
  }

  function underPointer(selector) {
    const found = pointer && document.elementFromPoint(pointer.x, pointer.y);
    const match = found?.closest(selector);
    return match && board.contains(match) ? match : null;
  }

  const focusedIn = (selector) => {
    const match = document.activeElement?.closest(selector);
    return match && board.contains(match) ? match : null;
  };

  function findCursor() {
    if (!cursor) return null;
    const byRef = cursor.ref && [...board.querySelectorAll(".card")].find((card) => card.dataset.ref === cursor.ref && card.offsetParent);
    if (byRef) return byRef;
    const column = visibleColumns().find((item) => item.dataset.project === cursor.project);
    const stops = column ? stopsIn(column) : [];
    return stops[Math.min(cursor.index, stops.length - 1)] ?? null;
  }

  function remember(element) {
    const column = element.closest(".column");
    cursor = {
      project: column.dataset.project,
      ref: element.dataset.ref ?? null,
      index: Math.max(0, stopsIn(column).indexOf(element))
    };
  }

  function move(dx, dy) {
    const columns = visibleColumns().filter((column) => stopsIn(column).length);
    if (!columns.length) return;
    isPointerLatest = false;
    const column = focusedIn(".column");
    if (!column) {
      const firstCard = columns.flatMap((item) => [...item.querySelectorAll(".card")])[0];
      focusStop(underPointer(".card") ?? findCursor() ?? firstCard ?? stopsIn(columns[0])[0]);
      return;
    }
    const stops = stopsIn(column);
    const index = stops.indexOf(document.activeElement);
    if (dy) {
      focusStop(stops[Math.min(Math.max(index + dy, 0), stops.length - 1)]);
      return;
    }
    const next = columns[columns.indexOf(column) + dx];
    if (!next) return;
    const middle = (element) => {
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    const height = middle(document.activeElement);
    const cards = [...next.querySelectorAll(".card")];
    const candidates = cards.length ? cards : stopsIn(next);
    focusStop(candidates.reduce((best, item) => Math.abs(middle(item) - height) < Math.abs(middle(best) - height) ? item : best));
  }

  function moveToEnd(isLast) {
    const column = focusedIn(".column") ?? underPointer(".column") ?? visibleColumns()[0];
    if (!column) return;
    const cards = [...column.querySelectorAll(".card")];
    focusStop(isLast ? cards.at(-1) : cards[0]);
  }

  /** The project someone most likely means: where the cursor or the mouse was used last. */
  function currentProject() {
    const hovered = underPointer(".column");
    const focused = focusedIn(".column");
    const column = isPointerLatest ? hovered ?? focused : focused ?? hovered;
    return column?.dataset.project ?? null;
  }

  function leaveSearch() {
    const target = findCursor();
    if (target) focusStop(target);
    else search.blur();
  }

  function pressInSearch(event) {
    if (event.key === "Escape") leaveSearch();
    else if (event.key === "Enter" || event.key === "ArrowDown") focusStop(board.querySelector(".column:not(.is-empty) .card"));
    else return;
    event.preventDefault();
  }

  function pressOnBoard(event) {
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], h: [-1, 0], l: [1, 0], k: [0, -1], j: [0, 1] };
    const letter = letterOf(event);
    const direction = directions[event.key] ?? directions[letter];
    const card = focusedIn(".card");

    if (direction) move(...direction);
    else if (event.key === "Home" || event.key === "End") moveToEnd(event.key === "End");
    else if (event.key === "/") search.select();
    else if (letter === "r") actions.refresh();
    else if (event.key === "Escape") {
      if (focusedIn(".column")) document.activeElement.blur();
      else if (search.value) actions.clearSearch();
    } else if (editable && letter === "a") actions.add(currentProject());
    else if (editable && letter === "u") actions.undo();
    else if (editable && card && STATUS_KEYS[letter]) actions.changeStatus(card, STATUS_KEYS[letter]);
    else if (editable && card && letter === "e") actions.edit(card);
    else return;
    event.preventDefault();
  }

  document.addEventListener("keydown", (event) => {
    if (hints.isOpen()) {
      hints.press(event);
      return;
    }
    if (event.defaultPrevented || event.isComposing) return;
    if (document.querySelector("dialog[open]")) {
      // Board shortcuts rest here. Browsers would take this one as a press of the focused button, such as Close.
      if (event.ctrlKey && event.key === " " && !isTextField(event.target)) event.preventDefault();
      return;
    }

    if (event.ctrlKey && !event.metaKey && !event.altKey) {
      const card = focusedIn(".card");
      if (event.key === "/") {
        hints.open();
      } else if (event.key === " ") {
        search.select();
      } else if (editable && event.key === "=") {
        actions.add(currentProject());
      } else if (editable && card && event.key === "Backspace") {
        actions.remove(card);
      } else return;
      event.preventDefault();
      return;
    }
    if (hasModifier(event)) return;
    if (document.activeElement === search) pressInSearch(event);
    else if (!isTextField(document.activeElement)) pressOnBoard(event);
  }, { capture: true });

  document.addEventListener("pointermove", (event) => {
    // Browsers also report a move when the page scrolls under a resting mouse.
    if (pointer?.x === event.clientX && pointer?.y === event.clientY) return;
    pointer = { x: event.clientX, y: event.clientY };
    isPointerLatest = true;
  }, { passive: true });

  board.addEventListener("focusin", (event) => {
    if (event.target.matches(".card, .column-add")) remember(event.target);
  });

  return {
    toggleHelp: help.toggle,
    isBusy: hints.isOpen,
    select: (project, ref) => { cursor = { project, ref, index: 0 }; },
    /** Keep the cursor on an item whose ref changed because it was saved. */
    follow(previousRef, ref) {
      if (cursor && cursor.ref === previousRef) cursor.ref = ref;
    },
    restore: () => focusStop(findCursor()),
    beforeRedraw() {
      redraw = {
        hadFocus: Boolean(focusedIn(".column")),
        left: board.scrollLeft,
        tops: new Map([...board.querySelectorAll(".column")].map((column) => [column.dataset.project, bodyOf(column).scrollTop]))
      };
    },
    afterRedraw() {
      board.scrollLeft = redraw.left;
      for (const column of board.querySelectorAll(".column")) bodyOf(column).scrollTop = redraw.tops.get(column.dataset.project) ?? 0;
      if (redraw.hadFocus) focusStop(findCursor());
    }
  };
}
