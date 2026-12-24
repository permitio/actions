# slack-notify

Posts the result of a workflow to Slack. The workflow gives the facts as JSON, and the action builds the message, checks it against the limits of Slack and posts it to an incoming webhook.

```yaml
notify:
  needs: [test, build]
  if: failure()
  runs-on: ubuntu-24.04
  permissions: {}
  steps:
    - uses: permitio/actions/slack-notify@<commit> # v1.0.0
      with:
        webhook-url: ${{ secrets.SLACK_WEBHOOK_URL }}
        message: notice
        config: |
          {
            "level": "alert",
            "title": "{github.repository}: the nightly build failed",
            "text": "Read the log and start it again."
          }
```

- [Move a notification to this action](#move-a-notification-to-this-action)
- [Messages](#messages): [`notice`](#notice), [`checks`](#checks), [`release`](#release), [`sweep`](#sweep), [`security-scan`](#security-scan), [`verified-secrets`](#verified-secrets)
- [Inputs](#inputs) and [outputs](#outputs)
- [Text and placeholders](#text-and-placeholders)
- [Job summary](#job-summary)
- [Delivery](#delivery): [channels](#which-channel), [forks and a missing webhook](#without-a-webhook), [when the action does not start](#when-the-action-does-not-start)
- [Security](#security)
- More pages: [parts of a message](docs/parts.md), [reports of scanners](docs/reports.md), [accepted findings](docs/accepted-findings.md)

## Move a notification to this action

1. Pick the [message](#messages) that says what you want to report. `notice` posts a text of your own. The others decide themselves whether there is something to post, so their job or step runs with `if: always()`.
2. Make an [incoming webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) for the channel, and save its URL as a secret of the repository.
3. Copy the example of the message, and change its names. Without `if: always()` or `if: failure()`, GitHub skips a job after one in its `needs` that failed. The action itself needs no permission.
4. Set `dry-run: true`, give the step `id: post`, and start the workflow. Nothing is posted, and an error in the configuration fails the step. The output `payload` has the message as JSON, which a next step can print for you:

   ```yaml
   - env:
       PAYLOAD: ${{ steps.post.outputs.payload }}
     run: jq . <<<"$PAYLOAD"
   ```

   A dry run of `security-scan` puts all findings into `payload`. Do not print it where the log is public.

5. Remove `dry-run` and the step that prints.

## Messages

| `message`                               | What it reports                                       | Posts when                             |
| --------------------------------------- | ----------------------------------------------------- | -------------------------------------- |
| [`notice`](#notice)                     | A text of your own                                    | always                                 |
| [`checks`](#checks)                     | Checks that should be green                           | one is not                             |
| [`release`](#release)                   | A release, or how it failed                           | always                                 |
| [`sweep`](#sweep)                       | Leftovers in a test environment                       | there are some, or the sweep broke     |
| [`security-scan`](#security-scan)       | The findings of any number of scanners in one message | there is a finding, or a scanner broke |
| [`verified-secrets`](#verified-secrets) | Where secrets that still work are                     | there is one                           |

A message has one of three levels. An `alert` needs somebody to act, a `notice` is for information, and `ok` is a clean result.

A quiet run is a clean one: a missing report, a job that was canceled or a count that is not a number is an alert, never "nothing found". Only `verified-secrets` leaves that to the [message about the scan](docs/parts.md#trufflehog).

### Options of every message

| Option       |                                                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mentions`   | The IDs of the Slack users to ping, such as `U0123ABCD`, with spaces or commas between. Only an alert pings                                          |
| `branch`     | The branch to name in place of the run's own ref, for a run of a tag or of another branch                                                            |
| `commit`     | The full ID of the commit to link in the last line, when the run is about another one than its own                                                   |
| `repository` | The repository of `branch` and `commit` as `owner/name`, when it is another one than that of the run. It needs `commit`, and a blank one is an error |

With `repository`, the last line links the commit and the branch in that repository, and "View the run" still links the run. Without `branch` it names no branch, because the run's own ref is not one of that repository. A message that says which repository it is about, such as [`checks`](#checks), names this one.

### `notice`

A text of your own: a deployment, a result of a script, a failure that no other message describes. It always posts, so the `if` of its step decides when.

| Option    | Default           |                                                                                                                                                                                                    |
| --------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`    | required          | The message. It is an error when it is blank after its values are filled in                                                                                                                        |
| `title`   |                   | A header above the text. Slack shows it as plain text                                                                                                                                              |
| `level`   | `notice`          | `alert`, `notice` or `ok`, or the result of a job or a step: `success` is `ok`, and `failure`, `cancelled` and `skipped` are an `alert`. So is a blank value, such as an output that was never set |
| `emoji`   | that of the level | An emoji such as `:rocket:`                                                                                                                                                                        |
| `fields`  |                   | `[{"title": "…", "text": "…"}]`, facts with a title. One with a blank text is left out                                                                                                             |
| `lists`   |                   | `[{"title": "…", "items": ["…"], "max": 10}]`. Blank items and empty lists are left out, and `max` is how many items to show                                                                       |
| `closing` |                   | A last paragraph                                                                                                                                                                                   |

```yaml
- uses: permitio/actions/slack-notify@<commit> # v1.0.0
  if: always()
  with:
    webhook-url: ${{ secrets.SLACK_WEBHOOK_URL }}
    message: notice
    needs: ${{ toJSON(needs) }}
    config: |
      {
        "level": "{needs.deploy.result}",
        "title": "The deployment of web {needs.deploy.ended}",
        "text": "`{github.ref_name}`, started by {github.actor}",
        "fields": [
          { "title": "Image", "text": "`{needs.deploy.outputs.image}`" },
          { "title": "Page", "text": "[web.example.com](https://web.example.com)" }
        ]
      }
```

### `checks`

Something that should be green is not: the jobs of the default branch, a gate, a drift. It posts when a job did not pass, or a check found something or has no result.

| Option          | Default        |                                                                                                                           |
| --------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `title`         | required       | What was checked. The message adds how it ended, such as "did not pass"                                                   |
| `post`          | `problems`     | `problems` posts no clean result, `manual` posts that of a run that somebody started by hand, and `always` posts each one |
| `jobs`          | all in `needs` | A list with the IDs of the jobs that have to pass                                                                         |
| `allow-skipped` | `false`        | `true` when a job may be skipped                                                                                          |
| `parts`         |                | Parts of the types [`check`](docs/parts.md#check) and [`job`](docs/parts.md#job), each with a field of its own            |
| `when-found`    |                | What to do when a check found something                                                                                   |
| `when-failed`   |                | What to do when a job failed, or a check has no full result                                                               |

A part of the type `check` tells what a check found, from outputs or from a small [JSON report](docs/parts.md#the-json-report-of-a-check). The message is an alert, unless everything in it comes from checks with `"level": "notice"`.

```yaml
notify:
  needs: [lint, test, schema]
  if: always() && github.ref == 'refs/heads/main'
  runs-on: ubuntu-24.04
  permissions: {}
  steps:
    - uses: permitio/actions/slack-notify@<commit> # v1.0.0
      with:
        webhook-url: ${{ secrets.SLACK_WEBHOOK_URL }}
        message: checks
        needs: ${{ toJSON(needs) }}
        config: |
          {
            "title": "CI",
            "parts": [
              {
                "type": "check",
                "title": "Database schema",
                "job": "schema",
                "result": "{needs.schema.outputs.result}",
                "found": "The schema is not the one that the migrations make",
                "when-found": "Run `make migration` and commit the file that it writes."
              }
            ],
            "when-failed": "Do not release from `main` until this is fixed."
          }
```

### `release`

Announces a release when every job in `needs` passed, and otherwise says how far it came and which job stopped it. It always posts.

| Option          | Default                                 |                                                                                                                                                                       |
| --------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`          | required                                | What is released                                                                                                                                                      |
| `registry`      |                                         | Where it is, such as `npm`: "demo 1.2.3 is on npm". Without it the message says "is published"                                                                        |
| `jobs`          | all in `needs`                          | A list of IDs, or of [objects](#options-of-a-job-of-a-release) for more. Jobs of `needs` that are not in it are added. `[]` is for a release without a job in `needs` |
| `publish-job`   |                                         | The ID of the job that publishes, or a list of them. It tells whether a failed release can be out already                                                             |
| `tag`           | that of the release, or the pushed tag  | The tag of the release                                                                                                                                                |
| `version`       | the tag without its `v`                 | The version. It has to match the tag                                                                                                                                  |
| `tag-pattern`   |                                         | A regular expression that the whole tag has to match                                                                                                                  |
| `pre-release`   | the mark of the release, or the version | `true` or `false`. Unless you set it, the mark on GitHub has to agree with the version                                                                                |
| `latest`        |                                         | The tag that GitHub marks as Latest. The message says whether it is this one                                                                                          |
| `npm-tag`       |                                         | The npm tag that the version got. It has to be `latest` for a stable version, the stage such as `rc` for a pre-release, or `none` when a newer version has it         |
| `digest`        |                                         | The digest of what was published: `sha256:` and 64 hexadecimal digits                                                                                                 |
| `fields`        |                                         | As in [`notice`](#notice)                                                                                                                                             |
| `when-released` |                                         | A text for an announcement, or one for each kind: `{"stable": "…", "pre-release": "…", "maintenance": "…"}`                                                           |
| `when-failed`   |                                         | What to do when the release failed                                                                                                                                    |

- A text can also have the placeholders `{release.tag}` and `{release.version}`.
- `branch` is the branch that the release is from. Another one than the default branch makes it a maintenance release.
- `version`, `pre-release`, `npm-tag`, `digest` and `branch` are checked before an announcement. One that is there but blank, or that contradicts the tag, is an error.
- With `publish-job`, a failed release says whether nothing was published, whether a version may be out already, or whether it is out and its checks failed.

#### Options of a job of a release

| Option        | Default  |                                                                                                                 |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `job`         | required | The ID of the job                                                                                               |
| `title`       | the ID   | Its name in the message                                                                                         |
| `advisory`    | `false`  | `true` when the job can fail without stopping the release                                                       |
| `when-failed` |          | What to do when it stopped the release, or did not run after `publish-job` passed, in place of the general text |

```yaml
announce:
  needs: [test, publish, docs]
  if: always()
  runs-on: ubuntu-24.04
  permissions: {}
  steps:
    - uses: permitio/actions/slack-notify@<commit> # v1.0.0
      with:
        webhook-url: ${{ secrets.SLACK_WEBHOOK_URL }}
        message: release
        needs: ${{ toJSON(needs) }}
        config: |
          {
            "name": "demo",
            "registry": "[npm](https://www.npmjs.com/package/demo/v/{release.version})",
            "publish-job": "publish",
            "npm-tag": "{needs.publish.outputs.npm-tag}",
            "jobs": [{ "job": "docs", "title": "The documentation", "advisory": true }],
            "fields": [{ "title": "Install", "text": "`npm install demo@{release.version}`" }],
            "when-failed": "Start the failed jobs again."
          }
```

### `sweep`

The result of a job that deletes, or only lists, test environments that nobody cleaned up. It posts when there were leftovers or the sweep did not run to its end. A clean result is posted only in a run that somebody started by hand.

| Option                       | Default                                          |                                                                                                          |
| ---------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `job`                        | required                                         | The ID of the job that sweeps                                                                            |
| `exit-code`                  |                                                  | How the sweep ended: 0 when it is done, 1 when something could not be deleted, 2 when it could not start |
| `found`, `deleted`, `failed` |                                                  | How many leftovers there were, how many were deleted, and how many are still there. Give all three       |
| `mode`                       |                                                  | `delete`, or `list` or `dry-run` for a sweep that only lists                                             |
| `max-age-hours`              | required                                         | From how many hours an environment is a leftover                                                         |
| `guide`                      | required                                         | The https URL of the page that says what to do                                                           |
| `how-to-delete`              | to start the workflow in its delete mode         | How to delete what was only listed                                                                       |
| `why-left`                   | to read the log of the run that left it          | How to find out why something was left                                                                   |
| `why-exit-2`                 | the API key is wrong, or the list cannot be read | What exit code 2 means                                                                                   |

A sweep without its exit code, its counts or its mode is one that did not complete, which is an alert. The message names no environment. It points to the job summary, so the sweep has to list there what it found and deleted.

```yaml
- uses: permitio/actions/slack-notify@<commit> # v1.0.0
  if: always()
  with:
    webhook-url: ${{ secrets.SLACK_WEBHOOK_URL }}
    message: sweep
    needs: ${{ toJSON(needs) }}
    config: |
      {
        "job": "sweep",
        "exit-code": "{needs.sweep.outputs.exit-code}",
        "found": "{needs.sweep.outputs.found}",
        "deleted": "{needs.sweep.outputs.deleted}",
        "failed": "{needs.sweep.outputs.failed}",
        "mode": "{needs.sweep.outputs.mode}",
        "max-age-hours": 6,
        "guide": "https://github.com/octo/example/blob/main/docs/sweep.md"
      }
```

### `security-scan`

One message for any number of scanners. It merges the findings that several of them report, lists the worst first, and says which scan has no result. It posts when there is a finding, when a scan has no full result, or when an accepted finding needs somebody.

| Option                   | Default    |                                                                                                                                                        |
| ------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`                  | required   | What the scan is, such as `Weekly security scan`                                                                                                       |
| `parts`                  | required   | The scans and what else belongs to them. [Parts](docs/parts.md) has the types, and [reports](docs/reports.md) the formats and commands of the scanners |
| `post`                   | `findings` | `findings` posts no clean result, `manual` posts that of a run that somebody started by hand, and `always` posts each one                              |
| `alert-from-without-fix` | `HIGH`     | The severity from which a finding that has no fix yet is an alert: `CRITICAL`, `HIGH`, `MEDIUM` or `LOW`. One with a fix is an alert from `HIGH`       |
| `notice-from`            | `LOW`      | The severity from which a finding is a notice. One below it is only counted                                                                            |
| `max-findings`           | `10`       | How many findings a list shows                                                                                                                         |
| `list-by`                | `finding`  | `package` puts all findings of a package on one line                                                                                                   |
| `accept`                 |            | The [accepted findings](docs/accepted-findings.md): a list, or the path of a JSON file with it                                                         |
| `accepted`               | `notice`   | `count` only counts the accepted findings, so that they are no reason to post                                                                          |

- A finding without a severity is at least a notice.
- A job in `needs` that failed or was canceled is an alert too, unless a part names it with `job` or `step`, or a text has its result. So a new scan without a part is not forgotten.
- A failed job is no reason of its own when its part has a finding that is an alert, because many scanners fail when they find something.
- When no scan gave a result, the message says that the whole scan failed.
- Each part without a full result, and each failed job that no part names, is also a warning in the run on GitHub.

```yaml
notify:
  needs: [audit, history]
  if: always()
  runs-on: ubuntu-24.04
  permissions:
    pull-requests: read
  steps:
    - id: download
      continue-on-error: true
      uses: actions/download-artifact@<commit> # v8.0.2
      with:
        name: audit
    - id: queue
      continue-on-error: true
      env:
        GH_TOKEN: ${{ github.token }}
      run: |
        gh pr list --repo "$GITHUB_REPOSITORY" --app dependabot --state open --limit 200 \
          --json number,title,url,createdAt >queue.json
    - uses: permitio/actions/slack-notify@<commit> # v1.0.0
      if: always()
      with:
        webhook-url: ${{ secrets.SECURITY_SLACK_WEBHOOK_URL }}
        message: security-scan
        needs: ${{ toJSON(needs) }}
        steps: ${{ toJSON(steps) }}
        job-summary: true
        config: |
          {
            "title": "Weekly security scan",
            "post": "manual",
            "parts": [
              {
                "type": "report",
                "format": "pnpm-audit",
                "title": "Dependencies",
                "job": "audit",
                "step": "download",
                "file": "audit.json",
                "exit-code": "{needs.audit.outputs.exit-code}"
              },
              {
                "type": "gitleaks",
                "title": "Secrets in the history",
                "job": "history",
                "count": "{needs.history.outputs.count}"
              },
              {
                "type": "dependabot-queue",
                "title": "Dependabot",
                "step": "queue",
                "file": "queue.json"
              }
            ]
          }
```

[A job that scans](docs/reports.md#write-a-report-in-a-workflow) shows the `audit` job of this example.

### `verified-secrets`

Where the secrets are that a scanner signed in with, so that somebody can revoke them. Post it from the job that scans: the places must not leave that job, because its log, its outputs and its artifacts can be public. It posts when there is a place.

| Option            | Default                      |                                                                                                               |
| ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `file`            | required                     | The path of the file with the places                                                                          |
| `format`          | `lines`                      | `lines` has one place on each line. `trufflehog` has what `trufflehog git … --results=verified --json` prints |
| `count`           |                              | How many secrets the scan verified. Always set it: only a 0 says that there is none                           |
| `new-file`        |                              | A file with the places of new findings that nobody verified, such as those of gitleaks, one on each line      |
| `when-new`        | to check and revoke each one | What to do about them                                                                                         |
| `when-not-posted` |                              | A text for the log and the job summary of a run without a webhook                                             |

- A count above 0 without a place in `file` is an error, and the action posts that there is no result.
- Without a count and without a place in `file`, as after a scan that stopped, nobody knows whether a secret still works. The run gets a warning, and the output `complete` is `false`. The [`trufflehog`](docs/parts.md#trufflehog) part of a `security-scan` tells the channel of it.
- Of the JSON of TruffleHog the action reads only the detector, the file, the line and the commit. It refuses any other raw output of a scanner, because that can hold the secrets.
- The message shows the first 20 places of a file.

```yaml
- uses: actions/checkout@<commit> # v7.0.1
  with:
    fetch-depth: 0
- id: scan
  run: |
    trufflehog git "file://$PWD" --results=verified --json --no-update --fail-on-scan-errors \
      >"$RUNNER_TEMP/secrets.json"
    echo "verified=$(jq -s length "$RUNNER_TEMP/secrets.json")" >>"$GITHUB_OUTPUT"
- if: always()
  uses: permitio/actions/slack-notify@<commit> # v1.0.0
  with:
    webhook-url: ${{ secrets.SECURITY_SLACK_WEBHOOK_URL }}
    message: verified-secrets
    steps: ${{ toJSON(steps) }}
    config: |
      {
        "file": "{env.RUNNER_TEMP}/secrets.json",
        "format": "trufflehog",
        "count": "{steps.scan.outputs.verified}"
      }
```

## Inputs

| Input           | Default  |                                                                                                                                     |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `webhook-url`   |          | The incoming webhook, from a secret. It decides which channel gets the message                                                      |
| `message`       | required | One of the [messages](#messages)                                                                                                    |
| `config`        |          | The options of the message as JSON                                                                                                  |
| `config-file`   |          | A file with the same JSON, in place of `config`, for a message that a script writes                                                 |
| `needs`         |          | `${{ toJSON(needs) }}`, for a message that names jobs                                                                               |
| `steps`         |          | `${{ toJSON(steps) }}`, for a message that names steps                                                                              |
| `if-no-webhook` | `error`  | What to do without a `webhook-url`: `error` fails the step, and `warn` [only warns](#without-a-webhook)                             |
| `job-summary`   | `false`  | `true` also writes the result of a `security-scan` to the [job summary](#job-summary), with the findings of its `public` parts only |
| `dry-run`       | `false`  | `true` builds and checks the message without posting it                                                                             |

The action reads files only from the workspace, `RUNNER_TEMP` and `/tmp`, up to 100 MB each. A path is relative to the workspace.

## Outputs

| Output     |                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------ |
| `outcome`  | `posted`, `nothing` (there was nothing to report), `not-configured`, `dry-run` or `failed` |
| `level`    | `alert`, `notice` or `ok`                                                                  |
| `complete` | `false` when a scan, a check or a sweep gave no full result                                |
| `payload`  | The message as Slack gets it, with all its findings. Only a dry run has it                 |

The step fails when the message was not posted and should have been. A finding does not fail it, and neither does a scan without a result. For a job that turns red then, add a last step:

```yaml
- if: always() && steps.post.outputs.complete != 'true'
  run: exit 1
```

## Text and placeholders

A text of `config` can have `*bold*`, `_italic_`, `` `code` ``, `[links](https://example.com)` and `\n` for a new line. These placeholders become values of the run:

| Placeholder                                                                 | Value                                                                                      |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `{needs.<job>.result}`, `{needs.<job>.ended}`                               | `failure`, or in words `failed`                                                            |
| `{needs.<job>.outputs.<name>}`                                              | An output of a job                                                                         |
| `{steps.<id>.outcome}`, `{steps.<id>.ended}`, `{steps.<id>.outputs.<name>}` | The same of a step                                                                         |
| `{github.repository}`, `{github.ref_name}`, `{github.actor}`, …             | The `GITHUB_…` variables of the runner                                                     |
| `{github.event.<path>}`                                                     | A field of the event, such as `{github.event.release.tag_name}`, but not an item of a list |
| `{env.<NAME>}`                                                              | A variable of the step's `env`                                                             |
| `{run.url}`, `{run.commit}`, `{run.commit-url}`, `{run.repository-url}`     | The run and its commit                                                                     |
| `{date.today}`, `{date.plus-7-days}`                                        | A date such as 2027-01-31, today or up to 999 days later                                   |

- A value that is not set is blank. A line with only blank values is left out, a link without its URL is only its text, and an option that ends up blank counts as absent, unless its table says otherwise.
- An unknown placeholder, option or job is an error. A step that the job did not reach counts as one that did not run.
- After an error the action posts that the workflow could not report its result, and the step fails.
- `{env.…}` and `{github.…}` refuse the names that can hold a secret: those that start with `INPUT_` or `ACTIONS_`, or end in `TOKEN`, `SECRET`, `PASSWORD`, `_KEY`, `WEBHOOK` or `WEBHOOK_URL`.

### Text from outside

A branch, a tag, a title, a commit message or the name of a package can hold anything. The action escapes the values of placeholders, so they can neither ping, link nor break the JSON.

- Never paste such a text into `config` with `${{ … }}`. GitHub puts it into the JSON as it is, where it can change the message. Name it with a placeholder, or give it to the step in `env` and use `{env.<NAME>}`.
- A `config-file` is a template too. In a text that your script copies into it, braces are read as placeholders, and backticks, asterisks and brackets as formatting. Leave such a text out of the file, and name an output or a variable that has it.

### Expressions of GitHub

- An output that was never set equals both `''` and `'0'` in an expression. Test for the first one too: `if: steps.scan.outputs.count != '' && steps.scan.outputs.count != '0'`.
- GitHub prints the inputs of a step to the log, so `toJSON(needs)` and `toJSON(steps)` show every output of these jobs and steps there. Never put a secret, or the place of one, into an output.

## Job summary

With `job-summary: true`, a `security-scan` that has something to report also writes its result to the summary of the job, in a dry run too. In a public repository everybody can read it.

- It has the reasons of the message and the lines of each part: its counts, its notes, why it has no result, and your own texts.
- It has no finding, no list and nothing of the accepted findings but their number.
- A part with `"public": true` puts its whole lists there, such as the open pull requests of Dependabot. A finding is there when every part that reports it is public, up to 200 of them. The types `gitleaks` and `trufflehog` refuse this option.
- When the webhook is missing, the summary says that Slack was not told. This is so for every message.

The other messages write nothing else to the summary.

## Delivery

The action tries three times when Slack does not answer or has a problem. It waits a few seconds between, or up to 30 when Slack asks for it. When Slack answers too late, the action cannot know whether the message arrived, so a message can appear twice.

A message that is longer than Slack allows is cut, and says so. One that Slack still refuses is posted again in a shorter form, with a warning in the run.

The step fails when the message was not posted. Give it `continue-on-error: true` where a message must not fail the job.

### Which channel

A webhook belongs to one channel, so the secret that you pass decides who reads the message. Post the findings of scanners and the places of secrets to a channel for security, and builds and releases to a channel for the developers. One job can have both, in two steps.

### Without a webhook

A missing webhook fails the step, because an alert that nobody gets looks like a clean result. Set `if-no-webhook: warn` where the message is optional.

It is only a notice in the log where GitHub gives no secrets:

- in a run for a pull request. An exception is `pull_request_target`, which runs with the secrets of the repository, so a missing webhook fails there too.
- in a repository that is a fork. A scheduled run may not say that it is in a fork, so give such a job `if: github.repository == 'octo/example'`.

### When the action does not start

The action reports its own problems, but it cannot do that when it does not start, such as on a runner without its version of Node.js. For a message that somebody waits for, add a last step that needs nothing but the runner:

```yaml
- uses: permitio/actions/slack-notify@<commit> # v1.0.0
  id: post
  if: always()
  with: …
- if: always() && steps.post.outputs.outcome == ''
  shell: bash
  env:
    WEBHOOK: ${{ secrets.SLACK_WEBHOOK_URL }}
    RUN: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
  run: |
    text=":rotating_light: $GITHUB_REPOSITORY: the weekly scan has no result."
    jq -n --arg text "$text <$RUN|View the run>" '{text: $text}' |
      curl --fail --silent --show-error --proto '=https' --max-time 10 --retry 2 \
        --header 'Content-Type: application/json' --data-binary @- \
        --config <(printf 'url = "%s"\n' "$WEBHOOK") >/dev/null
```

Nothing escapes the text of this step, so do not add a tag, a branch or a title to it: `<!channel>` in the name of a branch pings the channel. When GitHub cannot download the action, no step of the job runs, this one included.

## Security

- The webhook is never printed, and the action posts only to `https://hooks.slack.com/services/`.
- The log of a public repository is public. The action writes counts and reasons to it, never a finding or the place of a secret.
- The outputs of a job are visible in its log too. Give the places of secrets to the action as a file, in the job that found them.
- The output `payload` of a dry run has all findings of the message, but not the places of `verified-secrets`.
- The action needs no token and makes no request but the one to Slack.
