# Working on the actions

Other repositories run these actions with their secrets, so treat every change as a change to their workflows.

## Checks

Follow [Contributing](CONTRIBUTING.md) to install the tools, then run

```sh
pnpm test
pnpm exec prek run --all-files
```

## Rules

- An action uses only modules of Node.js. GitHub runs its TypeScript directly, so there is no build and no `dist`: what a commit shows is what runs.
- The runtime is the Node.js version of `runs.using` in `action.yml`, not the one in `package.json`, which runs the tools. CI tests both.
- Never print a webhook or a token. Errors name the input, not its value.
- Text from outside (package names, branches, titles, commit messages) can hold anything. Escape it before it reaches Slack, and never put it in a shell script.
- Pin every action to a commit with its version.
- Tests never call Slack.
- The tests run every example of the documentation, and compare its tables of options with the code. Change both in one commit.
- This repository will be public. Leave internal names, private repositories, customers and session links out of code, commits and pull requests.
