# Contributing

## Develop

```sh
git clone https://github.com/profpylons/winnow-review && cd winnow-review && npm install   # installing also builds
cd /path/to/repo-to-review && npx tsx /path/to/winnow-review/src/cli.ts [arg] --port 5174 --no-open
npm run dev        # in winnow-review: client with hot reload, proxying /api and /plugins to :5174 (plugin views come from npm run build)
npm test
npm run typecheck
```

How it fits together: [docs/architecture.md](docs/architecture.md).

## Release

Bump the version in a pull request (`npm version minor --no-git-tag-version`); merging it publishes to npm and tags a GitHub release.

## How it's made

winnow-review is written mostly by Claude (Anthropic's AI) through Claude Code, directed, reviewed and tested by its maintainer, who answers for it like any other code here. Commits record this with a `Co-Authored-By: Claude` line. [AGENTS.md](AGENTS.md) (also `CLAUDE.md`) holds the rules any coding agent follows in this repository; contributions written with AI are welcome on the same terms as any other: they follow those rules and are reviewed before merging.
