# Parts of a message

The messages [`security-scan`](../README.md#security-scan) and [`checks`](../README.md#checks) take a list of `parts`. Each part becomes a field of the message: a title, and a few lines that say how it ended.

`security-scan` takes every type, and `checks` only `check` and `job`:

- [`report`](#report): the findings of a scanner, from its report
- [`gitleaks`](#gitleaks): how many possible secrets the git history has
- [`trufflehog`](#trufflehog): how many secrets in the git history still work
- [`dependabot-queue`](#dependabot-queue): the open pull requests of Dependabot, and how old they are
- [`last-run`](#last-run): how the newest run of another workflow ended
- [`waivers`](#waivers): the findings that the repository accepts until a day
- [`check`](#check): a check that says itself how it ended
- [`job`](#job): only how a job or a step ended

## Options of every part

| Option        | Default  |                                                                                                                                                                         |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`        | required | One of the types above                                                                                                                                                  |
| `title`       | required | The title of the field. The reasons at the top of the message use it too                                                                                                |
| `scope`       |          | What follows the title, such as a branch or a platform                                                                                                                  |
| `group`       |          | A title above the fields of all parts with the same `group`                                                                                                             |
| `job`         |          | The ID of the job that has to pass, or a list of IDs                                                                                                                    |
| `step`        |          | The ID of the step that has to pass, or a list of IDs                                                                                                                   |
| `skip`        |          | Why this run has no such part, such as a scan that runs only on Sundays. The part shows the reason and does not count. A blank text skips nothing                       |
| `note`        |          | A last line that is always there                                                                                                                                        |
| `when-found`  |          | A line for a part that found something                                                                                                                                  |
| `when-failed` |          | A line for a part without a full result                                                                                                                                 |
| `public`      | `false`  | `true` puts the findings and the whole lists of the part into the [job summary](../README.md#job-summary). `gitleaks`, `trufflehog` and the parts of `checks` refuse it |

### Which job or step

Without `job` and `step`, a part knows only what its file or its count says. Name what the part depends on, so that an old file or half a count is no result:

- `job` is a job in the `needs` of the job that posts. The step passes `needs: ${{ toJSON(needs) }}` to the action.
- `step` is a step of the job that posts, such as the download of an artifact. The step passes `steps: ${{ toJSON(steps) }}`. A step with `continue-on-error: true` counts as failed when it failed.
- A step of another job is `needs.<job>.outputs.<name>`, an output of that job with the outcome of the step:

  ```yaml
  scan:
    outputs:
      upload: ${{ steps.upload.outcome }}
  ```

  Its part has `"step": "needs.scan.outputs.upload"`.

A `report` is read also when its job or step did not pass, and the message says both. The files of `dependabot-queue`, `last-run` and `waivers` are not read then.

## `report`

The findings of a scanner. The page [reports](reports.md) has the formats, with the command and the options of each.

| Option   | Default         |                                                                                                                                                                                 |
| -------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format` | required        | One of the [formats](reports.md#formats)                                                                                                                                        |
| `file`   | required        | The path of the report. With `names`, it has `{name}` in it                                                                                                                     |
| `names`  |                 | Names for `{name}`, for one report of each: a JSON list, or words with spaces or commas between, such as the output of a job. A name has letters, digits, `_`, `.`, `+` and `-` |
| `files`  |                 | `[{"name": "web", "file": "web.json"}]`, in place of `file` and `names`                                                                                                         |
| `level`  | by the severity | `alert` or `notice` for every finding, or an object with a level for each package, in which `*` is for all others                                                               |

A missing file, a file that is not the report of this format, and a report that says it is not complete are alerts. The findings that could be read are shown all the same.

One report for each image, with a job that scans them:

```json
{
  "type": "report",
  "format": "trivy",
  "title": "Images",
  "job": "images",
  "names": "web, api",
  "file": "trivy-{name}.json"
}
```

Severities that the scanner does not know:

```json
{
  "type": "report",
  "format": "govulncheck",
  "title": "Go modules",
  "job": "scan",
  "file": "govulncheck.json",
  "level": { "*": "alert", "stdlib": "notice" }
}
```

## `gitleaks`

How many possible secrets gitleaks found in the git history. It takes counts and no report, because a report has the places.

| Option        | Default                              |                                                                                                                      |
| ------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `count`       | required                             | How many findings there are. A blank one, or one that is not a number, is a scan that did not complete               |
| `new`         |                                      | How many of them nobody accepted yet, when the repository keeps a list. The accepted ones are then no reason to post |
| `level`       | `notice`                             | `alert` or `notice` for a finding                                                                                    |
| `after-count` | that an upload may not have finished | What it means when the job counted and failed after that                                                             |

```json
{
  "type": "gitleaks",
  "title": "Secrets in the history",
  "job": "history",
  "count": "{needs.history.outputs.count}",
  "when-found": "[How to review them](https://github.com/octo/example/blob/main/docs/secrets.md)"
}
```

A step that counts, in a checkout with `fetch-depth: 0`. gitleaks can end well although git failed under it, so also check that its log says how many commits it scanned:

```sh
gitleaks git --no-banner --redact --exit-code 0 --report-format json --report-path "$RUNNER_TEMP/gitleaks.json"
echo "count=$(jq length "$RUNNER_TEMP/gitleaks.json")" >>"$GITHUB_OUTPUT"
```

## `trufflehog`

How many secrets of the git history still work, because TruffleHog could sign in with them. One is always an alert. The message [`verified-secrets`](../README.md#verified-secrets) tells where they are.

| Option             | Default                   |                                                                                                                                    |
| ------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `count`            | required                  | How many secrets it verified. A blank one, or one that is not a number, is a scan that did not complete                            |
| `complete`         |                           | `true` when the scan read the whole history. Any other value, also a blank one, is a scan that did not complete                    |
| `unverified`       |                           | How many candidates TruffleHog could not check, because a service did not answer                                                   |
| `unverified-level` | `alert`                   | `alert` or `notice` for such a candidate                                                                                           |
| `when-unverified`  | to run the workflow again | What to do about them                                                                                                              |
| `locations`        |                           | The outcome of the step that posted `verified-secrets`, from an output of the job. A secret whose place was not posted is an alert |
| `when-not-posted`  |                           | What to do when the places were not posted                                                                                         |

A job that fails because of a verified secret still has a full result. When there is none, the job has to pass.

```json
{
  "type": "trufflehog",
  "title": "Secrets that still work",
  "job": "history",
  "count": "{needs.history.outputs.verified}",
  "locations": "{needs.history.outputs.locations}",
  "when-not-posted": "Read the log of the job, and scan the history on your own computer."
}
```

## `dependabot-queue`

The open pull requests of Dependabot. Give either the two counts or the file. With the file, the message lists the pull requests from the oldest.

| Option          | Default                 |                                                                                          |
| --------------- | ----------------------- | ---------------------------------------------------------------------------------------- |
| `open`          | required without `file` | How many are open                                                                        |
| `oldest-days`   | required without `file` | The age of the oldest one in days, blank when none is open                               |
| `file`          |                         | The path of the file with the list                                                       |
| `overdue-after` | `7`                     | A pull request is overdue when it is open for more days than this                        |
| `overdue`       | `ok`                    | `alert` or `notice` makes an overdue one a reason to post. With `ok` it only gets a mark |

```sh
gh pr list --repo "$GITHUB_REPOSITORY" --app dependabot --state open --limit 200 \
  --json number,title,url,createdAt >queue.json
```

The command needs `GH_TOKEN` and the permission `pull-requests: read`.

```json
{
  "type": "dependabot-queue",
  "title": "Dependabot",
  "step": "queue",
  "file": "queue.json",
  "overdue": "notice"
}
```

## `last-run`

How the newest run of another workflow ended. Any end but a success is a notice, and so are a run that goes on, a workflow without a run and a run that is too old.

| Option         | Default  |                                                     |
| -------------- | -------- | --------------------------------------------------- |
| `file`         | required | The path of the file with the run                   |
| `max-age-days` | no limit | A run is too old when it is more days old than this |

```sh
gh run list --repo "$GITHUB_REPOSITORY" --workflow nightly.yml --limit 1 \
  --json conclusion,status,url,createdAt >last-run.json
```

The command needs `GH_TOKEN` and the permission `actions: read`.

```json
{
  "type": "last-run",
  "title": "Nightly tests",
  "step": "last-run",
  "file": "last-run.json",
  "max-age-days": 2
}
```

## `waivers`

What the repository accepts until a day, from a file that a step writes. Use it when a scanner leaves the accepted findings out of its report. When the report has them, use the option `accept`. [Accepted findings](accepted-findings.md) describes both, and [the file](accepted-findings.md#the-file-of-a-waivers-part) of this part.

| Option      | Default  |                                                                                                           |
| ----------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `file`      | required | The path of the file                                                                                      |
| `warn-days` | `30`     | An entry that ends within this many days is a notice                                                      |
| `accepted`  | `notice` | What an accepted entry is: `notice` is a reason to post, `list` only lists it, and `count` only counts it |

```json
{
  "type": "waivers",
  "title": "Accepted vulnerabilities",
  "step": "waivers",
  "file": "waivers.json",
  "accepted": "list"
}
```

## `check`

A check that says itself how it ended, in outputs or in a small [report](#the-json-report-of-a-check): whether a schema drifted, how many findings a gate has, which tags nobody released.

| Option   | Default                         |                                                                           |
| -------- | ------------------------------- | ------------------------------------------------------------------------- |
| `result` |                                 | How the check ended, such as its exit code. The words are below           |
| `reason` |                                 | Why the result is not a full one. A blank text is no reason               |
| `report` |                                 | The report as a text, such as an output                                   |
| `file`   |                                 | The path of the report, in place of `report`                              |
| `counts` |                                 | What the check counted, a list of the [options below](#counts-of-a-check) |
| `passed` | `Passed`                        | The line for a check that found nothing                                   |
| `found`  | the title and "found a problem" | What a check without counts found                                         |
| `level`  | `alert`                         | `alert` or `notice`, for a problem that it finds and for a missing result |

A check needs one of `result`, `report`, `file` and `counts`. The `result` is one of these words, and any other one, also a blank one, is no result:

- `0`, `pass`, `passed`, `success`: it found nothing.
- `1`, `fail`, `failure`, `found`: it found something.
- `true`: it ran to its end, and its counts say whether it found something.

A check that contradicts itself has no result: one that passed with a count above 0, or one that found something and counted nothing, unless `found` words it.

### Counts of a check

| Option          | Default         |                                                                  |
| --------------- | --------------- | ---------------------------------------------------------------- |
| `count`         | this or `key`   | The number, such as an output. A blank one is no result, not a 0 |
| `key`           | this or `count` | The key in the report that has the number, or a list to count    |
| `one`           | required        | What one of them is: `tag without a release`                     |
| `many`          | required        | What more of them are: `tags without a release`                  |
| `informational` | `false`         | `true` for a number that is shown and is no problem              |

```json
{
  "type": "check",
  "title": "Release tags",
  "job": "tags",
  "result": "{needs.tags.outputs.exit-code}",
  "counts": [
    {
      "count": "{needs.tags.outputs.unreleased}",
      "one": "tag without a release",
      "many": "tags without a release"
    },
    {
      "count": "{needs.tags.outputs.checked}",
      "one": "tag checked",
      "many": "tags checked",
      "informational": true
    }
  ]
}
```

### The JSON report of a check

A script writes it, and the part reads it with `file` or `report`:

```json
{
  "result": "found",
  "exit_code": 1,
  "reason": "",
  "missing": 2,
  "lines": ["`web` has no owner", "`api` has no owner"]
}
```

| Key         | Default  |                                                                                                       |
| ----------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `result`    | required | One of the words of the option `result`. When the part has that option too, both have to say the same |
| `exit_code` |          | The exit code as a number. It has to say the same as `result`                                         |
| `reason`    |          | Why the check is not complete. Its first line is shown                                                |
| `lines`     |          | What it found, one text for each. The message shows the first ten. Only `` `code` `` is formatted     |

Any other key can be a number, or a list, for a `key` in `counts`. A key that `counts` names and the report does not have makes the report unusable.

```json
{
  "type": "check",
  "title": "Owners",
  "step": "owners",
  "file": "owners.json",
  "counts": [
    { "key": "missing", "one": "package without an owner", "many": "packages without an owner" }
  ],
  "level": "notice"
}
```

## `job`

Only how a job or a step ended, for one that says nothing else: a linter, an upload, the start of another workflow. It needs one of `job`, `step` and `result`, and anything but a success is an alert.

| Option   | Default   |                                                                                                                               |
| -------- | --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `result` |           | The outcome of a step of another job, from an output: `success`, `failure`, `cancelled` or `skipped`. A blank one did not run |
| `passed` | `Passed.` | The line for one that passed                                                                                                  |

```json
{
  "type": "job",
  "title": "Workflow linter",
  "job": "lint",
  "when-failed": "Run `actionlint` on your computer to see the errors."
}
```
