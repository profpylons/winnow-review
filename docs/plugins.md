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
