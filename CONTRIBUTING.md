# Contributing

Each action has its own directory with its `action.yml`, its code, its tests and a README.

## Setup

Install Node.js and pnpm in the versions that [package.json](package.json) names, and [Go](https://go.dev/dl/) for two of the hooks. Then run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec prek install
```

## Checks

The tests of the scripts need `git`, `jq` and [yq](https://github.com/mikefarah/yq). Run both commands before you push:

```sh
pnpm test
pnpm exec prek run --all-files
```

A change needs a test that fails without it. A change to the inputs, the outputs or the messages of an action also needs an update of its README, or of the pages in its `docs`. The tests build a message from each example there, and compare the tables with the code.

## Releasing

One version covers all actions. Raise the major version when a workflow has to change its inputs or its configuration. An organization admin publishes the release from a commit of `main` whose CI passed:

```sh
gh release create v1.2.3 --target "$(git rev-parse origin/main)" --generate-notes
```

A tag and its release cannot change after that, so a mistake needs a new version.
