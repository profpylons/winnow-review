# Architecture

## The model

A review **strategy** combines what a reviewer needs to work through a change:

- **Navigation**: how they move to the part they want to read. Navigators are chained: each sequence navigator narrows the revision range, and the file tree navigates within what is left. Two rows come first in every strategy (`TIMELINES`, `src/client/navigators/index.ts`): the stack's pull requests, then the commits of those picked. Their picks are kept in the address (the pull request in the path, `to` and `c` in the query), so every strategy and the PR comments follow them.
- **Change review**: the viewer that shows it: the diff viewer, inline or side by side.
- **Feedback**: comments and agent instructions anchored to lines (suggested changes come later).

| Strategy | Navigation | Review |
|---|---|---|
| Files | file tree | diff |
| Code → tests | changed sources (panel) → file tree | paired |
| Tests → code | changed tests (panel) → file tree | paired |

Strategies are plain data (`Strategy` in `src/core/changeset.ts`), so a config plugin can add one that recombines existing pieces.

## Layers

| Layer | Where | Extended by |
|---|---|---|
| Data providers: diff sources, hosts, languages, plugin routes | `src/plugins/`, server | `winnow.config.js` plugins |
| Review model: classification, review marks, showing only (pure) | `src/core/` | — |
| Pieces: navigators, built-in views | `src/client/navigators/`, `src/client/viewers/` | registries in the repo (`NAVIGATORS`, `VIEWERS`) |
| Plugin views | an ES module each, loaded by the page (`src/client/viewers/Plugin.tsx`) | `views` of `winnow.config.js` plugins |
| Strategies | `src/client/strategies.ts` | built-ins, plus `strategies` from plugins |

A diff source turns the command-line argument into a `ChangeSet`: base, head, commits and generated-file globs. Diffs for any sub-range come from local git (`src/server/git.ts`), so GitHub's size limits don't apply and the working tree can be reviewed before a PR exists.

## Two kinds of narrowing

- **Reviewed** is progress. A mark is stored per path and content (blob), so it lapses when the file changes; lockfiles and generated files start reviewed. Reviewed files collapse and drop out of "lines to review".
- Counts come from `progress()` (`src/core/progress.ts`): lines and files still to read, plus what was set aside by pre-marks, reopened by changes, and kept. The header counts the selected range; each timeline item counts its own range; opening toasts count the whole change set.
- **Showing only** is a view. It hides files from the viewer and dims them in the tree, but never changes the counts.

## Feedback

- A draft's **anchor** records the path, side, line range and the revision its lines count in: the viewed item's head for added lines, its base for removed ones. A draft shows only in views of that revision.
- **Placement** (`src/server/feedback.ts`): at submit, each comment's lines are carried to the PR head (added lines) or merge base (removed lines) with `lineMap` (`src/core/anchor.ts`) over a one-file diff, then checked against the PR's own diff, the only lines GitHub accepts. A comment that cannot be placed blocks the submit.
- **Threads** from the review host are counted at the PR head and mapped the same way into any narrower view, such as one commit.
- **Suggestions** (`src/core/suggestion.ts`): editing a file in place (`@pierre/diffs` edit mode, which needs both files whole: `loadDiffFiles` reads them through `/api/file`) gives the edited file; `suggestionFrom` turns it into the replaced lines, grown to cover every change, and the edit is rejected so the diff stays as it was. A suggestion is placed like a comment and kept only where its lines still read as written (`placeDraft`).
- **Submit** sends one review: placed comments and suggestions (as ```` ```suggestion ```` blocks), general comments as its message, and the verdict. Agent instructions stay local.

## Test pairing

- `Language` plugins (`src/core/pairing.ts`; built in: `src/plugins/typescript.ts`, `python.ts`) say which files are tests or test support, which sources a test is named after, and what a file imports. `pairTests` pairs every test in the repository at head with the sources it is named after or imports; imports of support files (helpers in a test folder, `conftest.py`) count as the importing test's own.
- The server reads all test and support files through one `git cat-file --batch` and caches the result per review (`/api/pairs`). Changed sources exclude tooling such as `*.config.ts`.
- A pairing navigator's `narrow` returns a **focus**: the selected file and its partners. The paired viewer shows it as columns; the header, change map and timeline progress count the focused files in the change.
- **Call graphs** (prototype, Python): the built-in `callgraph` plugin (`src/plugins/callgraph.ts`, view in `src/views/callgraph/`) runs one pyright language server per revision (`src/plugins/pyright.ts` over `src/server/lsp.ts`), started on the first request, on the working tree in place or on the revision exported to a temporary folder. It waits for pyright to report its scan, since references search only the files found so far. For each function a changed line falls in, it follows references up, breadth first, to test functions (any use, so a method handed to a task group counts; a constructor is used through its class; an override is also reached through the base method it overrides, an edge marked `override`), and calls down two levels to the libraries they end in (the standard library left out). For a test file (Tests → code) it builds the graphs of every changed source and cuts each to the routes from that file's tests; walking up breadth first gives each test one route, so the cut is exact. `.venv`'s site-packages are passed as search paths, read but never run. Measured on exo: every test link coverage saw run was found, at about 82% precision (branches not taken).

## Stacks

- The GitHub source lists open pull requests and follows base branch → head branch both ways from the one opened (`stackOf`, `src/plugins/github.ts`); a fork in the stack stops the climb. The change set then spans the whole stack, with each member's own `base..head` in `ChangeSet.stack`.
- **Routing** (`place`, `src/server/feedback.ts`): an added line walks back through the pull requests until one's base lacks it, which is the pull request that added it; a removed line walks forward until one's diff drops it. A single pull request is a stack of one.
- Threads and conversation are gathered from every member and labelled with their pull request.
- The server loads a stack once: an address naming another of its pull requests shares that review, opened at the pull request named (`openedAt`, `src/server/api.ts`), which gets the review's message and verdict.

## The file in view

One value in the shell, `current` (the address's `f=`), says which file the reviewer is on. Writers: the diff viewer as it scrolls (the file at the top), clicks in the tree or change map, and picks in a pairing list. Readers: the tree highlights it, a pairing list selects it when it lists it, and a strategy switch scrolls the review area to it. The tree ignores selection events from its own highlighting, so following the scroll never moves the diff.

## Layout names

- **Navigator panel**: the left column, resizable and fully collapsible.
- **Timeline**: the strip under the header where a strategy can place a sequence navigator.
- **Review area**: everything right of the panel; a "Showing only" strip sits at its top when a filter is active.
- **Details**: commit or PR descriptions at the top of the review area.

## Addresses

`src/core/url.ts` maps between a page's address and a diff source argument (`/` ↔ working tree, `/<owner>/<repo>/pull/<n>` ↔ `n`, `/<owner>/<repo>/compare/<range>` ↔ the range, `/<owner>/<repo>/review/<arg>` ↔ any other argument). The client sends its address as `review=` on every API call; the server loads that review on first use and keeps it, so one server can serve several reviews of its clone. Without `review=`, the API answers for the review the server was started with. Any non-API path serves the client.

## Server API

| Route | |
|---|---|
| `GET /api/changeset` | the change set and plugin strategies; `fresh` (a page load) also reloads the review in the background |
| `GET /api/diff?base&head` | unified diff; both must be full commit shas or `WORKTREE` |
| `GET`/`PUT /api/marks` | the repository's review marks, with the head this change set was last saved against (`.git/winnow/state/marks.json`); a save merges |
| `GET`/`PUT /api/drafts` | the drafts this change set shows (`.git/winnow/state/drafts.json`, see `src/server/state.ts`); a save replaces only those |
| `GET /api/pairs` | test ↔ source pairs at head, with the changed sources and tests |
| `GET /api/file?path&rev` | a file at the review's head, or at `rev` if it is one of the review's revisions (base, head, commits); only files of the review |
| `GET /api/suggestions.patch` | open suggestions as a patch for `git apply` at the head, and the ids of those whose lines changed |
| `GET /api/events` | server-sent events after a reload: `change` when the change set moved (a push, an edit to the working tree), `threads` when only comments may have |
| `GET /api/threads?base&head` | host threads mapped into base..head |
| `GET /api/conversation` | PR description, conversation, verdicts and outdated threads |
| `GET /api/placements` | where each open comment or suggestion lands at the PR head, or `null` |
| `POST /api/render` | `{ text }` → `{ html }` as the host will show it; `{}` without a host, and nothing is sent |
| `GET /api/emoji` | the host's emoji: shortcode → image URL; `{}` without a host |
| `POST /api/submit` | `{ verdict }`; 409 `{ unplaced }` when a comment cannot be placed |
| `GET`/`POST /api/plugins/<name>/<path>` | a plugin's routes (`handle`), for the review; the call graph's is `graphs?path` or `graphs?tests` (`src/core/callgraph.ts`) |
| `GET /plugins/<view>.js` | a plugin view's module |
