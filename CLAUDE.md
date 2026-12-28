# winnow-review

## Code comments

These rules cover comments in code. File headers for attribution, licence, copyright and authorship are allowed in any file.

- Terse: the essentials and no more.
- Reviewers are experienced: never explain the expected operation of the code.
- Describe only what a developer would otherwise have to trace to discover: strange methods, workarounds, library quirks.
- Describe the current code only. History and change descriptions belong in commit messages and pull requests.
- No commented-out code.

## Unit tests

- Tests validate outcomes and edge cases.
- Every test must justify its existence: something would fail to be caught without it.
- A bug fix includes a test that fails without the fix.
- Test names state the outcome being checked.
- Do not test code structure, such as values we or a library set.
- Do not assert call parameters or call order of our own code. Reserve that for external calls we cannot reach without credentials.
- Mock only external systems, never internal or library code. Prefer real local tools (git, files in a temp directory) on fixtures; mock only what needs credentials or the network.
- Do not test external libraries (calling X with a value returns Y).
- Prefer not to test private functions or intermediate values.
- Tests are deterministic: no real network, clock or randomness.

## Docs

- `README.md` is for people deciding whether to use it: what it is for, install, troubleshooting. Keep it short.
- `docs/guide.md` is for users: every feature and option.
- Body text calls the product Winnow; `winnow-review` is the package, command and repository.
- `CONTRIBUTING.md` is for developers: run from source, release.
- `docs/plugins.md` is for integrators: how to write and load a plugin, with one worked example per plugin interface.
- A change to the CLI, config or plugin interfaces updates the matching doc in the same change.

## UI

- Text that can be cut off shows its full text on hover, and keeps it in the page for screen readers. Use `Truncate` (`src/client/parts/Truncate.tsx`); never shorten text in code.
