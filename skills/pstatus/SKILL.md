---
name: pstatus
description: Find, claim, update and finish tasks in a project that tracks its work with pstatus, in Markdown status files such as STATUS.md or TODO.md. Use it when you are asked to work on the project's tasks, pick up the next task, or report progress on one.
---

# Working on pstatus tasks

The project's tasks are items in Markdown status files, usually `STATUS.md` or `TODO.md`. The `pstatus` command reads and changes them. Other people and agents work from the same files, so claim an item before you work on it, and only change items you have claimed.

## Who you are

Every change is made as someone. Use one name for the whole session, the one you were given or a short one such as `agent-tests`, and pass it to every command:

```sh
export PSTATUS_USER=agent-tests      # or add --as agent-tests to each command
```

If you are told to work on one particular status file, also set `export PSTATUS_STATUS_FILE=<that file>`. Every command then uses only that file, wherever you run it. If you are told to work on one project of the configuration, set `export PSTATUS_PROJECT=<project>` instead, with a name from `pstatus all projects`, such as `pan` or `api:1`.

## The loop

1. **Take the next item.** This claims the first open item that nobody has claimed and whose prerequisites are done, and makes it WIP:

   ```sh
   pstatus next claim --json
   ```

   The answer names the item in `changed`, for example `["A3"]`. An empty `changed` list means nothing is ready: stop and say so. Do not pick another item yourself.

2. **Read it with its notes and checklist:**

   ```sh
   pstatus A3 --json
   ```

3. **Do the work.** Record what you find, and tick the checklist, in the item's notes: the lines below its first line, up to the next line that is only `---`. `pstatus projects` lists the status files. Never change an item's first line by hand; use the commands below for that.

4. **If you need a decision**, write the question in the notes and set it to blocked. A person answers in the notes and sets it back:

   ```sh
   pstatus A3 blocked
   ```

5. **When it is finished:**

   ```sh
   pstatus A3 done
   ```

   Then go back to step 1, unless you were asked to do only one item.

## Names of items

`A3` means file A, item 3. The number is the item's place in its file, so it changes when an item before it is removed. If an item has an `id:` tag, such as `id:DB-1`, that name lasts: use it when you refer to the item in notes or commits. Names are not case-sensitive.

## Other commands

| Command | What it does |
| --- | --- |
| `pstatus --json` | List the open items of this project |
| `pstatus all --json` | List the open items of every configured project |
| `pstatus --where '$item.metadata.type == "test"' list --json` | List items for which a DTL expression is true |
| `pstatus next --json` | Show the next item without claiming it |
| `pstatus add "Write the tests" needs:DB-1 id:DB-2` | Add an item at the end of the status file |
| `pstatus A3 unclaim` | Give an item back, for example when you cannot finish it |
| `pstatus A3 title "New title"` | Change an item's title. Its tags stay. (`edit` opens an editor for people; do not use it) |
| `pstatus A3 tag owner Jay Kuri` | Set a tag, replacing any with that name. `untag owner` removes it |

- Every command is `pstatus [query] [action [args]]`: the items first, then the action, as in `pstatus A3 done`, never `pstatus done A3`. Options such as `--json` can go anywhere, except after `add`, `title`, `tag` and `untag`, whose words are all text: put options before those.
- Tags are `name:value` at the end of an item's first line. `needs:` names items that must be DONE first. A value with spaces is written after a `?` and URL-encoded, as in `owner:?Jay%20Kuri`. Use `pstatus <id> tag` to set one, and pstatus encodes it for you.
- In JSON, each item has `identifiers` (its names, the first is the one to show), `status`, `title`, `body` (the notes), `metadata` (the tags, decoded), `checklist`, and `project`.

## Rules

- **Do not take over someone else's claim.** A claim by another name means someone is working on it. Never use `--force` unless a person tells you to.
- **Change many items at once only when asked**, and then check first: `pstatus --where '...' done --dry-run`, then repeat without `--dry-run` and with `--max N`.
- **An error means nothing was changed.** pstatus makes every change in memory before it writes, so you can read the message, fix the cause and try again. Errors and warnings go to stderr, and the exit code is 1.
- **Leave the rest of the status file alone.** Parts between `---` lines that do not start with a date are the people's own notes. pstatus ignores them, and so should you.
- **Checklist items are items too.** In a part that starts with `DATE CHECKLIST: title`, each `- [ ]` line is an item with its own name, which you can claim and change like any other. It gets the tags of the CHECKLIST line and `task_group:<title>`.
- **Leave `*.plock` files alone.** pstatus uses them while it writes a status file, and removes them itself.
- **To search for a word that is also a command or a name**, such as `done` or `A3`, use `-q`: `pstatus -q done`.
