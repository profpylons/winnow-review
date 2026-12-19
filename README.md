# winnow-review

Filterable review of a GitHub PR, run locally against a clone.

## Requirements

Node 24+, and `gh` logged in (`gh auth status`).

## Install

```sh
npm install
npm run build
```

## Run

From inside the clone of the repo the PR belongs to:

```sh
node /path/to/winnow-review/dist/cli.js <pr-number> [--port n] [--no-open]
```

Right-click a folder or file in the tree (or use its `…` button) to hide it or show only that folder. Lockfiles are hidden by default.

## Develop

```sh
GH_REPO=owner/repo npm run serve -- <pr-number>   # API on :5174
npm run dev                                       # client with hot reload, proxies /api
npm test
npm run typecheck
```

## Known limits

- PR diffs over 20,000 lines are refused by GitHub (`HTTP 406 ... too_large`).
