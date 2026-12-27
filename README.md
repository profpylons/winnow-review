# winnow-review

**Review large GitHub pull requests, stacked PRs and local branches in your browser. Lockfiles and generated code set aside so you only review what's necessary.**

AI agents have massively changed what lands on your desk: more pull requests, larger ones, and more tests in each. The bar for quality hasn't moved, so you need to review more code with the same confidence.

Winnow is built for the human in the slop. It sets aside what doesn't need your eyes, shows how much is left, and lets you read the same change from several directions until you trust it.

```sh
cd your-clone
npx winnow-review 1234     # review pull request #1234
npx winnow-review          # review your own branch before you push it
```

You need Node 24+ and git, and for pull requests the [GitHub CLI](https://cli.github.com), logged in.

![A 53-file pull request in winnow-review with 9 files left to review: the change map is mostly green and reviewed files are ticked off in the tree](https://raw.githubusercontent.com/profpylons/winnow-review/main/docs/images/review.webp)

## Always know what's left to review

- Lockfiles and generated files start reviewed, so the line counts show only what needs reading.
- Winnow counts down the lines and files still to read, and shows you where the changes still need review.
- A file you review stays ticked in every view until its contents change. After a push, only the files that changed again come back.

## Read the change the way that suits your workflow

Every view updates the same progress, so mix methods freely:

| To find out | Use |
|---|---|
| What changed in this file? | **Files**: the familiar file-by-file view is, of course, at the heart. |
| Is this change tested? | **Code → tests**: each changed file beside its tests, including tests the pull request didn't touch. Files without tests are flagged. |
| Do the tests check the right thing? | **Tests → code**: each changed test beside the code it exercises. |
| Does it reuse what's already there? | **Call graph** (prototype, Python): what each changed function calls, and which tests could reach it. |
| What does this one step do? | **Commits**: pick one commit, or a range, and every view narrows to it. |

![A changed TypeScript file beside the tests that import it](https://raw.githubusercontent.com/profpylons/winnow-review/main/docs/images/code-to-tests.webp)

In Python, the call graph follows a change through the code to the tests that could reach it:

![Call graph from a changed Python function, through a helper, to a test](https://raw.githubusercontent.com/profpylons/winnow-review/main/docs/images/call-graph.webp)

Tests are paired for TypeScript, JavaScript and Python; [plugins](docs/plugins.md) add other languages and views.

## Review stacked pull requests together

Pull requests built on each other are shown together, whichever stacking tool made them.

Pick one to review it alone, or a range to read it as a single diff. Commits for each pull request are shown and linked. You choose how to review them.

Any comments go to the pull request that added its line.

![Two of three stacked pull requests picked as a range, with the commits row and the diff narrowed to them](https://raw.githubusercontent.com/profpylons/winnow-review/main/docs/images/stack.webp)

## Give feedback once

Draft comments as you read, or edit the code in place to suggest a change, then submit everything as one GitHub review. Notes for your coding agent are never posted: copy them as a prompt, with file and line references. Both work on a local branch too, before there is a pull request.

![A suggested change ready to submit to GitHub, and an agent instruction that stays local](https://raw.githubusercontent.com/profpylons/winnow-review/main/docs/images/feedback.webp)

## Install & Use

Use without installing directly:

```sh
npx winnow-review [changeset] # See below for changeset examples.
```

Or install with npm for use anywhere.

```sh
npm install -g winnow-review    # run the same again to update
```

Then run it inside the clone you are reviewing:

```sh
winnow-review              # this branch, uncommitted and untracked files included, against the default branch
winnow-review 1234         # pull request #1234
winnow-review main...HEAD  # any range: a..b from a, a...b from the merge base
```

It opens `http://localhost:9797`. Your working tree is never written. The [guide](docs/guide.md) covers every feature and option.

## Troubleshooting

- `port 9797 is in use`: another Winnow is probably running; stop it, or pass `--port <n>`.
- `No git remote points at owner/repo`: add a remote for the pull request's repository.
- `No default branch found`: run with an explicit range, such as `main...HEAD`.
- `This server reviews owner/a, not owner/b`: each server reviews the clone it runs in; start one in a clone of the other repository.
- An old version starts: `npx` runs a global install if there is one; update it with the install command above.
- Submitting fails with `on your own pull request`: GitHub only lets you comment on your own pull requests, not approve or request changes. Choose Comment.

## More

- [Guide](docs/guide.md): every feature
- [Plugins](docs/plugins.md): add languages, views, strategies and sources
- [Architecture](docs/architecture.md): how it fits together
- [Contributing](CONTRIBUTING.md): run it from source, and how it's made

Screenshots show pull requests from this repository and [exo](https://github.com/exo-explore/exo) (Apache-2.0).
