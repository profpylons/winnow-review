# Plugins

Plugins are loaded from `winnow.config.js` at the root of the repository being reviewed: your checkout, never the change under review. They run in Node and provide data, routes that serve their own data, and views that show it in the review area. They come before the built-ins, so a plugin's source is tried first and its view replaces a built-in view of the same id.

```js
// winnow.config.js
import { jira } from './tools/winnow-jira.js'

export default { plugins: [jira()] }
```

Types are in `winnow-review/plugin` (`src/plugin.ts`) and, for a view's module, `winnow-review/view` (`src/view.ts`).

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

Serves a pull request's threads and conversation, and receives the review. A diff source links its change set to a host by setting `pullRequest: { host, repo, number, url?, own? }` (`url` makes the header title a link to it; `own` leaves only Comment as a verdict); the built-in `github` source and host do this through `gh`.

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

## View

A view fills the review area, beside the built-in Diff and Paired views; the review area switches between the views a strategy offers. Its code is one ES module that the page loads, with anything it imports bundled in. It talks to its own plugin's routes for data.

```js
// winnow.config.js: the TODO comments of the file in view.
export default {
  plugins: [
    {
      name: 'todos',
      views: [{ id: 'todos', title: 'TODOs', module: new URL('./tools/todos-view.js', import.meta.url), strategies: ['files'], files: '**/*.{ts,py}' }],
      async handle({ path, query, repo, changeSet }) {
        if (path !== 'list') throw Object.assign(new Error('No such route'), { status: 404 })
        const text = await repo.read(changeSet.head, query.path)
        return text.split('\n').flatMap((line, i) => (line.includes('TODO') ? [{ line: i + 1, text: line.trim() }] : []))
      },
    },
  ],
}
```

```js
// tools/todos-view.js
export function mount(element, context) {
  const show = async ({ path, fetch }) => {
    const todos = path ? await (await fetch(`list?path=${encodeURIComponent(path)}`)).json() : []
    element.replaceChildren(...todos.map(({ line, text }) => Object.assign(document.createElement('p'), { textContent: `${line}: ${text}` })))
  }
  show(context)
  return { update: show, unmount: () => element.replaceChildren() }
}
```

The view's entry in `views`:

| Field | |
|---|---|
| `id` | names the view in strategies; an earlier plugin's view replaces a later one's with the same id |
| `title` | its label on the view switcher |
| `module` | the view's ES module: a `file:` URL, or a path from the repository root |
| `strategies` | optional: ids of strategies to offer it in, after their own views |
| `files` | optional: a glob; the view is offered only while the file in view matches |
| `options` | optional: JSON handed to the view as `context.options` |

`mount(element, context)` is called when the view is shown, `update(context)` whenever the context changes, and `unmount()` when the view goes. The context:

| Field | |
|---|---|
| `path` | the file in view: the one picked in Code → tests or Tests → code, else the one at the top of the review area |
| `role`, `partners` | in Code → tests and Tests → code: whether `path` is a `source` or a `test`, and the files paired with it (`{ path, via }`) |
| `files` | the changed files in scope: `{ path, added, removed, reviewed }` |
| `options` | the view's `options` |
| `fetch(path, init?)` | a request to the plugin's routes, for this review |
| `readFile(path)` | a file of the review, at its head |
| `highlight(code, path)` | `code` coloured as the page colours `path`'s file type: a list of `{ text, color? }` tokens per line, colours following light and dark |
| `open(path)` | makes `path` the file in view |

The view renders into the page, so the page's colours apply in light and dark: `var(--bg)`, `--surface`, `--border`, `--text`, `--muted`, `--accent`. Prefix your own class names. The module runs with the page's full access, as trusted as any of your dev dependencies.

### Routes

`handle(request)` answers `GET` and `POST` requests to `/api/plugins/<name>/<path>` for the review the page shows. It returns a value sent as JSON; an error it throws is sent with the error's `status`, else 502.

| Field | |
|---|---|
| `path` | the part of the URL after `/api/plugins/<name>/` |
| `query` | the query parameters |
| `body` | a `POST`'s JSON body |
| `repo` | git in the clone, as diff sources have it |
| `changeSet` | the review's change set: `base`, `head`, `commits`, `pullRequest` and the rest |
| `version` | changes whenever the review reloads with different content (a push, an edit to the working tree), for keying caches |

### Configuring a built-in

A built-in plugin listed in `winnow.config.js` with options replaces the built-in one, with `winnow-review` installed in the repository:

```js
import { callGraph } from 'winnow-review/plugin'

export default { plugins: [callGraph({ depth: 8 })] }
```

`callGraph` options: `depth`, the steps followed up from a changed function towards tests (6), and `callDepth`, the levels of calls shown below it (2).

## Strategy

A strategy is plain data: the navigators to chain, with their placement, and the views to offer, first by default. It can only use pieces that exist in this build: unknown views are left out, and so is a strategy left with none or naming an unknown navigator. A strategy with a built-in's id replaces it.

```js
export const testsOnTimeline = () => ({
  name: 'tests-on-timeline',
  strategies: [
    {
      id: 'tests-timeline',
      title: 'Tests (timeline)',
      navigation: [{ navigator: 'changed-tests', placement: 'timeline' }, { navigator: 'files' }],
      review: ['paired'],
    },
  ],
})
```

The stack and commits rows are not navigators a strategy names: they come first in every strategy.

Navigators, and the built-in Diff and Paired views, live in the repository (`src/client/navigators/`, `src/client/viewers/`): add one there and register it in `NAVIGATORS` or `VIEWERS`.
