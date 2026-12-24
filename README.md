# Permit.io actions

GitHub Actions that the Permit.io repositories share. Each one has its own directory.

| Action                                 | What it does                                                                                         |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [slack-notify](slack-notify/README.md) | Posts the result of a workflow to Slack: a security scan, a release, a failed check or your own text |

## Use an action

Pin the full commit of a [release](https://github.com/permitio/actions/releases) and name its version, so that Dependabot can propose the next one:

```yaml
- uses: permitio/actions/slack-notify@<commit> # v1.1.0
```

The actions are TypeScript that the Node.js of the runner executes directly. They have no dependencies and no build, so the commit that you pin is the code that runs.

## Work on an action

[Contributing](CONTRIBUTING.md) has the setup and the checks. Report a vulnerability as the [security policy](SECURITY.md) says.
