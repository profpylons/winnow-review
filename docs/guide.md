# Guide

## Open a review

```sh
winnow-review              # this branch, including uncommitted and untracked files, against its merge base with the default branch
winnow-review 1234         # pull request #1234
winnow-review main...HEAD  # any range: a..b from a, a...b from the merge base
```

| Option | |
|---|---|
| `--port <n>` | port to serve on, 9797 by default; it stops if the port is taken |
| `--no-open` | print the address without opening a browser |
| `--help` | show the options |

Pull requests need `gh` logged in (`gh auth status`) and a clone with a remote pointing at the pull request's repository. They are fetched into the clone's `.git` (`pull/<n>/head` and the base branch); the working tree is never written.

### Addresses

Addresses are shaped like GitHub's. Edit or paste one to open another review of the same repository from the same server:

| Address | Review |
|---|---|
| `/` | the working tree |
| `/<owner>/<repo>/pull/1234` | pull request #1234 (GitHub's `/files` and `/commits` suffixes are ignored); in a stack, the one in view, with `?to=` for the last of a range |
| `/<owner>/<repo>/compare/main...feature` | a range |

The rest of the address keeps your place: the strategy (`s`), the commits picked (`c`), the selection (`r`), the file in view (`f`) and the filter (`only`, `q`).

### Staying current

Reload the page to fetch the pull request again; new comments and pushes appear a moment after the page does. A working-tree review refreshes as you edit.

## Track progress

### Reviewed files

- Tick a file, or use a folder's menu (right-click or `…`), to mark it reviewed. It closes in the diff.
- The arrow before a file's name opens or closes it without changing the mark, to check a reviewed file against a call site or test.
- Lockfiles and generated files (`.gitattributes` `linguist-generated` and common patterns) start reviewed; untick to read them.
- A mark lapses when the file's contents change.

Marks and drafts are kept in the clone's `.git/winnow/state/`. They carry across strategies, across a pull request and its stack, and across the stack after a pull request below merges.

### Counts and the change map

The header counts what is picked: lines to read (added and removed), files to review, and comments. The change map under it has a segment per file, green once reviewed; click one to jump to it. Each pull request and commit in the rows shows its own lines still to read, or ✓ when done.

On opening, a note says what was set aside for you and, after changes, how much needs reading again. Confetti marks a count reaching zero, unless the system asks for reduced motion.

### Showing only some files

The filter box (text, or a glob such as `**/*.test.ts`) and a folder's "Show only this folder" narrow what is shown. The counts stay the same.

## Choose what to read

### Stack and commits rows

Two rows sit above every strategy: the stack's pull requests, when there is a stack, and the commits of those picked. A stack is any chain of open pull requests where each one's base branch is another's head.

- Click an item to review it alone, shift-click or shift + arrow keys for a range, and All for the whole row.
- A pick narrows everything below it: files, paired tests, counts and pull request comments.
- Each pull request has a colour, which its commits share.
- A picked item shows its description under Details; click it again to hide or show it.
- The header's second button collapses the rows.

### Files

What the rows pick, as one diff, inline or side by side.

### Code → tests and Tests → code

Pick a changed source file to see it beside its tests, or a changed test beside the code it exercises. Partners come from the whole repository, so existing tests appear even when the change doesn't touch them: changed partners as diffs, the rest in full. Sources with no tests are flagged.

Tests pair by name (`rules.test.ts`, `__tests__/rules.ts`, `test_rules.py`, a parallel `test/` tree) and by direct imports, including through helpers in a test folder. TypeScript, JavaScript and Python are built in; [plugins](plugins.md) add others.

Columns resize by dragging. When they don't fit, they scroll sideways, with tabs above to jump between them.

### Call graph (prototype, Python)

On a changed Python file in either pairing strategy, switch the view from Paired to Call graph. Each changed function is drawn as cards of code:

- **Code → tests** opens on the change, with the tests that could reach it to the right and what it calls to the left, down to the libraries.
- **Tests → code** starts from the picked file's tests on the left, then the change, then what it calls.

Pick a test to light its route; "Paths, test by test" lists the routes as text. Drag a column's edge to widen it.

It reads the code with pyright, which comes with Winnow, and runs nothing, so a test shown could reach the function on some branch, not necessarily the one it takes. A dashed step goes through a base class method, which only some objects take. Installed libraries resolve when the repository has a `.venv`; its packages are read, not run. The first graph takes a few seconds.

### The file in view

Every strategy shares the file in view, so switching strategy opens on it.

## Give feedback

### Drafts

The + beside a line number (drag for a range) starts a draft:

| Kind | On a pull request | Without one |
|---|---|---|
| Comment | posted with your review | a note, for you or your agent |
| Suggestion | a GitHub suggestion the author commits with a click | part of a patch |
| Agent instruction | never posted | a note, for you or your agent |

For a suggestion, edit the code where it is. The edit becomes a draft and the diff returns to how it was.

Drafts are kept until you act on them, and show in every review that holds their commit: notes on a branch's committed lines reappear when you review its pull request. Comments on a pull request show as GitHub will show them, and `:` with two letters offers its emoji.

### The conversation panel

Open it with Conversation in the header, or the Comments tile.

- **PR comments**: the description, review messages and comments made on GitHub. Comments on lines also show in the diff.
- **Your review**: your drafts, a message and your verdict. Without a pull request it is called Notes.

Submit sends everything as one GitHub review:

- In a stack, each comment goes to the pull request that added or removed its line. The message and verdict go to the one in the address, or the first of a range.
- On your own pull request the only verdict is Comment, as on GitHub.
- A comment made on one commit moves to its line at the pull request's head. One whose line is gone is flagged until you post it as a general comment or discard it.
- A suggestion whose lines have changed since is flagged too.

### For your coding agent

"Copy AI prompt to clipboard" copies agent instructions with file and line references, to paste into your coding session. Without a pull request it copies every note, and "Copy patch" copies your suggestions for `git apply`.

## Configure

An optional `winnow.config.js` at the repository root adds plugins: languages, views, strategies and sources. See [plugins](plugins.md).
