# winnow-review

Review a pull request, a branch or any commit range locally, with the parts that don't need reading set aside.

## Requirements

- Node 24+ and git.
- For pull requests: `gh` logged in (`gh auth status`), and a clone with a remote pointing at the PR's repository.

## Install

```sh
npm install -g winnow-review    # run the same again to update
```

To try it without installing, use `npx winnow-review` in place of `winnow-review` below.

## Run

From inside the clone you are reviewing:

```sh
winnow-review              # this branch, including uncommitted and untracked files, against its merge base with the default branch
winnow-review 1234         # pull request #1234
winnow-review main...HEAD  # any range: a..b from a, a...b from the merge base
```

Options: `--port n` (9797 by default; it stops if the port is taken, as by another winnow-review), `--no-open`, `--help`.

The browser opens at once and shows the review when it has loaded (a pull request takes a few seconds to fetch). It opens at the review's address, shaped like GitHub's, which you can edit or paste into to open another review of the same repository from the same server:

| Address | Review |
|---|---|
| `/` | the working tree |
| `/<owner>/<repo>/pull/1234` | pull request #1234 (GitHub's `/files` and `/commits` suffixes are ignored); in a stack, the one in view, with `?to=` for the last of a range |
| `/<owner>/<repo>/compare/main...feature` | a range |

`?s=`, `?c=`, `?r=`, `?f=`, `?only=` and `?q=` after the address keep the strategy, the commits picked, the selection, the file in view and the filter.

Pull requests are fetched into the clone's `.git` (`pull/<n>/head` and the base branch); the working tree is never written. Review marks and drafts are kept in `.git/winnow/state/` for the whole repository, so they carry across reviews of the same files and commits: across strategies, a pull request and its stack, and the stack after a pull request below merges.

## Use

- **Stack and commits rows**: above every strategy, a row of the stack's pull requests, when the pull request is one of a stack (its base branch is another open pull request's head, from any stacking tool), and a row of the picked pull requests' commits. Each pull request has a colour, which its commits share, and each commit names its pull request; outside a stack, commits take the first colour. A pick in the rows narrows everything below: the files, the tests paired with them, the counts, and the PR comments. The stack row opens on the pull request in the address, and picking another changes the address to it; the commits row opens on all of the pull request's commits. Click one to review it alone, shift-click (or shift + arrow keys) for a range, and All to go back to the whole row. A picked pull request or commit shows its description under Details: click it again to show or hide it.
- **Code → tests** and **Tests → code**: pick a changed source file to see it beside its tests, or a changed test beside the code it exercises. Partners come from the whole repository, so a file's existing tests appear even when the change does not touch them; changed partners show as diffs, existing ones in full, in columns that resize by dragging. Columns that fit share the full width; more scroll sideways, with tabs above them that light up for the columns in view and jump to the others. Sources with no tests are flagged. Tests pair by name (`rules.test.ts`, `__tests__/rules.ts`, `test_rules.py`, a parallel `test/` tree) and by direct imports, including through helpers in a test folder.
- **Call graph** (prototype, Python): on a changed Python file in Code → tests or Tests → code, switch the view from Paired to Call graph. Each changed function is a Sankey of code: the function itself as a diff, the tests that could reach it on the right, as cards for each function between, folded to the call that leads on, and what it calls on the left, down to the libraries it leaves the repository for. It opens on the change. In Tests → code, a changed test file shows the changed functions its tests reach, read the other way: its tests on the left, the change, then what it calls. Pick a test to open it and light its route; "Paths, test by test" lists them as text. Drag a column's edge to widen its cards; widths are remembered. It is a built-in plugin view: `docs/plugins.md` shows how to configure it, or to add views of your own. It reads the code with pyright, which comes with winnow-review, and runs nothing: a test shown could reach the function on some branch, not necessarily the one it takes. A dashed step goes through a base class method, which only some objects take. Installed libraries resolve when the repository has a `.venv`, whose packages are read but not run. The first graph takes a few seconds while pyright reads the repository.
- **Strategies**: Files reviews what the rows pick as one diff; Code → tests and Tests → code pair it with its tests.
- **Reviewed**: tick a file, or use a folder's menu (right-click or `…`), to mark it reviewed. Lockfiles and generated files (`.gitattributes` `linguist-generated` and common patterns) start reviewed; untick to read them. A mark lapses when the file changes. A reviewed file is closed in the diff: the arrow before its name opens it without unmarking it, to check it against a call site or test elsewhere, and closes any file.
- **Progress**: the header and the change map under it count what is picked (the pull requests and commits in the rows, and in Code → tests or Tests → code the file in view with its partners): lines to read (added and removed), files to review and comments, all counting down as you mark files. Each commit or pull request on the timeline shows its own lines still to read, or ✓ when done. Confetti marks each count reaching zero; on opening, a note says what was set aside for you and, after changes, how much needs reading again. Motion is skipped when the system asks for reduced motion.
- **Showing only**: the filter box (text or a glob such as `**/*.test.ts`) or a folder's "Show only this folder" narrows what is shown without changing the counts.
- **Feedback**: the + beside a line number (drag across numbers for a range) adds a comment, an agent instruction or, on new or unchanged lines, a suggestion as a draft. Drafts are kept until you act on them, and show in every review that holds the commit they are on; notes on committed lines of a branch reappear when you review its pull request. On a pull request a draft shows as GitHub will show it (emoji, code, links, mentions), and `:` with two letters offers GitHub's emoji; agent instructions, and notes without a pull request, stay plain text and are never sent to GitHub.
- **Suggestions**: choose Suggestion and edit the code where it is; the edit (grown to every line you changed) becomes a draft and the diff returns to how it was. Submitted on a pull request it is a GitHub suggestion the author can commit with a click; one whose lines have changed since is flagged. Without a pull request, "Copy patch" in the conversation panel puts them on the clipboard for `git apply` at the review's head, and the AI prompt includes them.
- **Conversation panel** (the header Conversation button, which counts drafts waiting, or the Comments tile): on a pull request, a PR comments tab with the description, review messages and comments made on GitHub (comments on lines show under their lines in the diff), and a Your review tab with your drafts and one review message sent with your verdict at the top of your review; the button opens Your review while drafts wait. Submit sends every comment and suggestion as one GitHub review; in a stack each comment goes to the pull request that added (or removed) its line, one review per pull request, and the message and verdict go to the one in the address (the first of a range); a comment made on one commit is moved to its line at the PR head, and one whose line no longer exists is flagged until you post it as a general comment or discard it. Agent instructions are never posted: "Copy AI prompt to clipboard" puts them there as a prompt with file and line references, to paste into your AI coding session. Without a pull request the drafts are notes, and all of them can be copied.
- **On GitHub**: the title in the header links to the pull request in view (↗), a click away from approving or merging it; in a stack, each pull request's number under Details links to it too.
- **Staying current**: reloading the page fetches the pull request again: comments and pushes made on GitHub since appear a moment after the page does. A push goes through the same "changed since your review" note as any other change.
- **The file in view** is shared by every strategy: scrolling, clicking a file in the tree or on the change map, or picking one in Code → tests or Tests → code makes it current; the tree highlights it, and switching strategy opens on it. It is kept in the address as `f=`.
- The navigator panel collapses from the first header button and resizes by dragging its edge or with arrow keys on it; the button beside it collapses the stack and commits rows.

## Configure

An optional `winnow.config.js` at the repository root adds plugins; see [docs/plugins.md](docs/plugins.md).

## Troubleshooting

- `No git remote points at owner/repo`: add a remote for the PR's repository.
- `No default branch found`: run with an explicit range, such as `main...HEAD`.
- `This server reviews owner/a, not owner/b`: each server reviews the clone it runs in; start one in a clone of the other repository.
- Submitting fails with GitHub's message, for example when approving your own pull request.

## Develop

```sh
git clone https://github.com/profpylons/winnow-review && cd winnow-review && npm install   # installing also builds
cd /path/to/repo-to-review && npx tsx /path/to/winnow-review/src/cli.ts [arg] --port 5174 --no-open
npm run dev        # in winnow-review: client with hot reload, proxying /api and /plugins to :5174 (plugin views come from npm run build)
npm test
npm run typecheck
```

To release, bump the version in a pull request (`npm version minor --no-git-tag-version`); merging it publishes to npm and tags a GitHub release.

How it fits together: [docs/architecture.md](docs/architecture.md).

## How it's made

winnow-review is written mostly by Claude (Anthropic's AI) through Claude Code, directed, reviewed and tested by its maintainer, who answers for it like any other code here. Commits record this with a `Co-Authored-By: Claude` line. [AGENTS.md](AGENTS.md) (also `CLAUDE.md`) holds the rules any coding agent follows in this repository; contributions written with AI are welcome on the same terms as any other: they follow those rules and are reviewed before merging.
