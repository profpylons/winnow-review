# winnow-review

Review a pull request, a branch or any commit range locally, with the parts that don't need reading set aside.

## Requirements

- Node 24+ and git.
- For pull requests: `gh` logged in (`gh auth status`), and a clone with a remote pointing at the PR's repository.

## Install

```sh
npm install
npm run build
```

## Run

From inside the clone you are reviewing:

```sh
node /path/to/winnow-review/dist/cli.js              # this branch, including uncommitted and untracked files, against its merge base with the default branch
node /path/to/winnow-review/dist/cli.js 1234         # pull request #1234
node /path/to/winnow-review/dist/cli.js main...HEAD  # any range: a..b from a, a...b from the merge base
```

Options: `--port n`, `--no-open`.

Pull requests are fetched into the clone's `.git` (`pull/<n>/head` and the base branch); the working tree is never written. Review marks are kept in `.git/winnow/reviewed.json`.

## Use

- **Strategies**: Files reviews the whole change; Commits steps through commits on the timeline (shift-click or shift + arrow keys to select a range), with each commit's message under Details.
- **Reviewed**: tick a file, or use a folder's menu (right-click or `…`), to mark it reviewed. Lockfiles and generated files (`.gitattributes` `linguist-generated` and common patterns) start reviewed; untick to read them. A mark lapses when the file changes. The header counts lines still to review.
- **Showing only**: the filter box (text or a glob such as `**/*.test.ts`) or a folder's "Show only this folder" narrows what is shown without changing the counts.
- The navigator panel collapses from the header button and resizes by dragging its edge or with arrow keys on it.

## Configure

An optional `winnow.config.js` at the repository root adds plugins; see [docs/plugins.md](docs/plugins.md).

## Troubleshooting

- `No git remote points at owner/repo`: add a remote for the PR's repository.
- `No default branch found`: run with an explicit range, such as `main...HEAD`.

## Develop

```sh
cd /path/to/repo-to-review && npx tsx /path/to/winnow-review/src/cli.ts [arg] --port 5174 --no-open
npm run dev        # in winnow-review: client with hot reload, proxying /api to :5174
npm test
npm run typecheck
```

How it fits together: [docs/architecture.md](docs/architecture.md).
