# Plugins

Plugins are loaded from `winnow.config.js` at the root of the repository being reviewed. They run in Node, provide data only, and are tried before the built-ins.

```js
// winnow.config.js
import { jira } from './tools/winnow-jira.js'

export default { plugins: [jira()] }
```

Types are in `winnow-review/plugin` (`src/plugin.ts`).

## Diff source

Claims a command-line argument and returns the change set to review. `repo` runs git in the clone; diffs and file contents for any sub-range come from it, so a source only has to find base and head.

```js
// Review the change linked to a ticket key, such as `winnow-review SHOP-42`.
export const jira = () => ({
  name: 'jira',
  sources: [
    {
      name: 'jira',
      accepts: (arg) => /^SHOP-\d+$/.test(arg),
      async load(arg, repo) {
        const branch = `feature/${arg}`
        const head = await repo.revParse(branch)
        const base = await repo.mergeBase('origin/main', head)
        const commits = await repo.commits(base, head)
        return { key: `jira-${arg}`, title: arg, base, head, commits, generated: [] }
      },
    },
  ],
})
```

`key` names the change set's stored review marks, so keep it stable for the same change. A source may also provide `watch(repo, onChange)`; the built-in working-tree source uses it to refresh the view.

## Language

Says which files are tests and what they test, for the Code → tests and Tests → code strategies. It is data only: matching paths and reading import specifiers.

```js
// Go: foo_test.go tests foo.go in the same package.
export const golang = () => ({
  name: 'go',
  languages: [
    {
      id: 'go',
      matches: (path) => path.endsWith('.go'),
      isTest: (path) => path.endsWith('_test.go'),
      isSupport: (path) => path.includes('/testdata/'),          // optional: helpers whose imports count as the test's own
      sourceCandidates: (test) => [test.replace(/_test\.go$/, '.go')],
      imports: (text) => [...text.matchAll(/^\s*"([^"]+)"/gm)].map((m) => m[1]),
      resolve: (spec, from, files) => undefined,                // module paths to repository files, if you map them
    },
  ],
})
```

`sourceCandidates` names files a test may be named after; only those in the repository pair. `resolve` turns an import into a repository path, or `undefined` for anything outside it.

## Review host

Serves a pull request's threads and conversation, and receives the review. A diff source links its change set to a host by setting `pullRequest: { host, repo, number, url? }` (`url` makes the header title a link to it); the built-in `github` source and host do this through `gh`.

```js
export const forge = () => ({
  name: 'forge',
  hosts: [
    {
      name: 'forge',
      threads: async (pr, repo) => [],      // { id, path, side, start, end, posts, outdated }, lines counted at the PR head
      conversation: async (pr, repo) => [], // { id, author, date, html, url, label? }; html must already be sanitised
      async submit(pr, repo, { commit, body, verdict, comments }) {
        // comments: { path, side, start, end, body }, already placed on the PR's own diff
        return { url: 'https://forge.example/review/1' }
      },
      render: async (text, pr, repo) => '<p>…</p>',          // optional: drafts preview as sanitised HTML, as the host will show them
      emoji: async (repo) => ({ '+1': 'https://forge.example/1f44d.png' }), // optional: shortcode → image, offered after a colon
    },
  ],
})
```

## Strategy

A strategy is plain data: the navigators to chain, with their placement, and the viewers to offer. It can only use pieces that exist in this build; a strategy naming an unknown piece is left out.

```js
export const commitsInPanel = () => ({
  name: 'commits-in-panel',
  strategies: [
    {
      id: 'commits-panel',
      title: 'Commits (panel)',
      navigation: [{ navigator: 'commits', placement: 'panel' }, { navigator: 'files' }],
      review: ['diff'],
    },
  ],
})
```

Navigators and viewers are UI and live in the repository (`src/client/navigators/`, `src/client/viewers/`): add one there and register it in `NAVIGATORS` or `VIEWERS`.
