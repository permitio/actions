# Reports of scanners

A part of the type [`report`](parts.md#report) reads what a scanner wrote. This page has the command for each `format`, what the part needs next to the report, and what the report cannot tell.

- [Write a report in a workflow](#write-a-report-in-a-workflow)
- [Is a clean report really clean?](#is-a-clean-report-really-clean)
- [Formats](#formats)

## Write a report in a workflow

Many scanners fail when they find something. Keep the exit code, so that the job still uploads the report, and pass the code on. This is the job of a scanner that ends with 1 when it found something:

```yaml
audit:
  runs-on: ubuntu-24.04
  permissions:
    contents: read
  outputs:
    exit-code: ${{ steps.audit.outputs.exit-code }}
  steps:
    - uses: actions/checkout@<commit> # v7.0.1
      with:
        persist-credentials: false
    - id: audit
      run: |
        code=0
        pnpm audit --json >audit.json || code=$?
        echo "exit-code=$code" >>"$GITHUB_OUTPUT"
    - uses: actions/upload-artifact@<commit> # v7.0.2
      with:
        name: audit
        path: audit.json
        if-no-files-found: error
        retention-days: 1
```

The job that posts downloads the artifact with `continue-on-error: true`, as the [example of `security-scan`](../README.md#security-scan) does. An artifact of a public repository can be read by everybody who has an account on GitHub.

## Is a clean report really clean?

A scan that broke can leave a report without findings. The part refuses each report that shows it. Some reports do not, so say what you know:

- `job` or `step`: the job that scanned, or the step that downloaded the report. Set one of them always.
- `exit-code`: how the scanner ended, for the formats that have this option. 1 is for findings and 0 for none. Any other code, a blank one, or one that contradicts the report is a scan that did not complete. It is for each report of the part, so do not use it with several reports.
- `targets`, `packages`, `projects`, `lockfile`, `ecosystem` and `checks`: what the report has to have in it.

An empty list is a clean report for `zizmor`, `dependabot-alerts` and `code-scanning-alerts`. So with the wrong one of these formats, the part shows no error until there is a finding.

A finding counts by its severity. `pip-audit` and `govulncheck` do not know it, so their findings are notices unless `level` makes them alerts.

## Formats

| `format`                                        | What it reads                                             | Its own options                      |
| ----------------------------------------------- | --------------------------------------------------------- | ------------------------------------ |
| [`pnpm-audit`](#pnpm-audit)                     | npm packages, from a lockfile of pnpm                     | `exit-code`                          |
| [`bun-audit`](#bun-audit)                       | npm packages, from a lockfile of Bun                      | `exit-code`                          |
| [`pip-audit`](#pip-audit)                       | Python packages                                           | `exit-code`                          |
| [`composer-audit`](#composer-audit)             | PHP packages                                              | `exit-code`                          |
| [`bundler-audit`](#bundler-audit)               | Ruby gems                                                 | `exit-code`                          |
| [`cargo-audit`](#cargo-audit)                   | Rust crates                                               |                                      |
| [`cargo-deny`](#cargo-deny)                     | Rust crates: advisories, bans, licenses and sources       | `checks`                             |
| [`govulncheck`](#govulncheck)                   | Go modules, and whether the code calls what is vulnerable |                                      |
| [`nuget-audit`](#nuget-audit)                   | .NET packages                                             | `projects`                           |
| [`osv-scanner`](#osv-scanner)                   | The lockfiles of most languages                           | `exit-code`, `lockfile`, `ecosystem` |
| [`trivy`](#trivy)                               | Images, and the lockfiles of a repository                 | `targets`, `packages`                |
| [`docker-scout`](#docker-scout)                 | Images                                                    |                                      |
| [`zizmor`](#zizmor)                             | Workflows of GitHub Actions                               |                                      |
| [`dependabot-alerts`](#dependabot-alerts)       | The open Dependabot alerts of the repository              |                                      |
| [`code-scanning-alerts`](#code-scanning-alerts) | The open code scanning alerts of the repository           | `covered-tools`                      |
| [`findings`](#findings)                         | A report of your own script                               |                                      |

### `pnpm-audit`

```sh
pnpm audit --json >audit.json
```

```json
{
  "type": "report",
  "format": "pnpm-audit",
  "title": "Dependencies",
  "job": "audit",
  "file": "audit.json",
  "exit-code": "{needs.audit.outputs.exit-code}"
}
```

- Do not use `--ignore-registry-errors`: without an answer of the registry it writes a clean report.
- With an `--audit-level` or a setting that leaves out some levels, the report is incomplete when there are findings of these levels.
- The report does not say which lockfile or package of the workspace has a finding.

### `bun-audit`

```sh
bun pm ls --all >audit.json
bun audit --json >>audit.json
```

```json
{
  "type": "report",
  "format": "bun-audit",
  "title": "Dependencies",
  "job": "audit",
  "file": "audit.json",
  "exit-code": "{needs.audit.outputs.exit-code}"
}
```

- The report of `bun audit` has no installed versions and no number of packages. The list that the first command writes in front of it has both. Without it, the message shows the vulnerable versions.

### `pip-audit`

```sh
pip-audit --disable-pip --requirement requirements.txt --format json --output audit.json --progress-spinner off
```

```json
{
  "type": "report",
  "format": "pip-audit",
  "title": "Python packages",
  "job": "audit",
  "file": "audit.json",
  "exit-code": "{needs.audit.outputs.exit-code}",
  "level": "alert"
}
```

- `--disable-pip` needs a file with every package and its hashes, such as the one of `uv export` or `pip-compile --generate-hashes`.
- The report has no severities, so each finding is a notice without `level`.
- A package that pip-audit skipped makes the result incomplete.

### `composer-audit`

```sh
composer audit --locked --abandoned=fail --format=json --no-plugins --no-scripts --no-interaction >audit.json
```

```json
{
  "type": "report",
  "format": "composer-audit",
  "title": "PHP packages",
  "job": "audit",
  "file": "audit.json",
  "exit-code": "{needs.audit.outputs.exit-code}"
}
```

- With `--abandoned=report`, Composer ends with 0 although the report has an abandoned package, which contradicts `exit-code`.
- Ignored advisories, packages in their cooldown and a repository that did not answer make the result incomplete.
- The report has no installed versions and no number of packages.

### `bundler-audit`

```sh
bundle-audit check --update --quiet --format json >audit.json
```

```json
{
  "type": "report",
  "format": "bundler-audit",
  "title": "Ruby gems",
  "job": "audit",
  "file": "audit.json",
  "exit-code": "{needs.audit.outputs.exit-code}"
}
```

- Without `--quiet`, the text of the update is in front of the JSON, and the report is refused.
- A source of gems without https is a finding with the severity `HIGH`.
- The report has no number of gems.

### `cargo-audit`

```sh
cargo audit --json >audit.json
```

```json
{
  "type": "report",
  "format": "cargo-audit",
  "title": "Rust crates",
  "job": "audit",
  "file": "audit.json"
}
```

- It ends with 1 for a vulnerability, but also when it could not scan, so there is no `exit-code` option. Let the step go on with `|| true`: a scan that failed leaves an empty report, which is refused.
- Use `--json`: the SARIF of cargo-audit is refused.
- A crate that is unmaintained, unsound or yanked is a finding too. Without the index of crates.io, cargo-audit does not look for yanked crates, and says so only in its log.

### `cargo-deny`

It writes the report to its error output:

```sh
cargo deny --format json --locked check 2>deny.json
```

```json
{
  "type": "report",
  "format": "cargo-deny",
  "title": "Rust crates",
  "job": "audit",
  "file": "deny.json",
  "checks": ["advisories", "bans", "licenses", "sources"]
}
```

- `checks` has the checks that must have run. One that is not in the report makes the result incomplete.
- An error of cargo-deny is an alert, and a warning is a notice. Its `deny.toml` decides which one it is.
- Its exit code is another one for each mix of checks that failed, so there is no `exit-code` option. Let the step go on with `|| true`: a report without its summary at the end is refused.

### `govulncheck`

```sh
govulncheck -format json ./... >govulncheck.json
```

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

- With `-format json` it ends with 0 also when it finds something. A clean report needs `job` or `step`, because one that was cut off looks the same.
- The report has no severities, so each finding is a notice without `level`. The keys of `level` are modules, and `stdlib` is the standard library.
- The message says for each finding whether the code calls it, only imports it, or only requires its module. `level` cannot tell these apart.

### `nuget-audit`

```sh
dotnet restore demo.slnx
dotnet package list --project demo.slnx --vulnerable --include-transitive --format json --no-restore >nuget.json
```

```json
{
  "type": "report",
  "format": "nuget-audit",
  "title": "NuGet packages",
  "job": "scan",
  "file": "nuget.json",
  "projects": "Demo.csproj, Demo.Tests.csproj"
}
```

- `projects` has the project files that must be in the report, by name or path, with spaces or commas between. One that is missing, or another one, is an unreadable report.
- It ends with 0 also when it finds something.
- Keep `https://api.nuget.org/v3/index.json` as a source. A source without data about vulnerabilities gives a clean report.
- The report has no fixed version and no title.

### `osv-scanner`

```sh
osv-scanner scan source --lockfile gradle.lockfile --all-packages --format json >osv.json
```

```json
{
  "type": "report",
  "format": "osv-scanner",
  "title": "Gradle packages",
  "job": "scan",
  "file": "osv.json",
  "exit-code": "{needs.scan.outputs.exit-code}",
  "lockfile": "gradle.lockfile",
  "ecosystem": "Maven"
}
```

- `lockfile` is the only file that the report may be about, and `ecosystem` the only one that its packages may be of, as osv-scanner writes it.
- Without `--all-packages` a clean report is empty, and is refused.
- Without an answer of osv.dev it writes a clean report and ends with 127. So a clean one needs `exit-code`, `job` or `step`.

### `trivy`

```sh
trivy fs --scanners vuln --list-all-pkgs --format json --output trivy.json .
trivy image --scanners vuln --list-all-pkgs --format json --output trivy.json "$IMAGE"
```

```json
{
  "type": "report",
  "format": "trivy",
  "title": "Lockfiles",
  "job": "scan",
  "file": "trivy.json",
  "targets": { "uv.lock": "uv", "web/pnpm-lock.yaml": "pnpm" },
  "packages": { "pnpm": ["typescript"] }
}
```

- `targets` has the lockfiles that must be in the report, and no other, each with its type as Trivy names it. Trivy leaves out a lockfile that it cannot read and still ends with 0, so set it for a repository.
- `packages` has packages that must be in a target, which is named by its file, its type or its class. For an image, `{"os-pkgs": []}` says that the packages of the system were read.
- It ends with 0 also when it finds something, unless you use `--exit-code`.
- Keep `--list-all-pkgs`: a target with neither packages nor findings looks like one that was not read, so the result is incomplete.
- Secrets and misconfigurations are not shown, and make the result incomplete.
- An image with a system that is no longer supported is a notice, because it gets no new advisories.

### `docker-scout`

```sh
docker scout cves --format sarif --output scout.sarif "$IMAGE"
```

The action `docker/scout-action` writes the same file with `command: cves` and `sarif-file: scout.sarif`.

```json
{
  "type": "report",
  "format": "docker-scout",
  "title": "Image",
  "step": "scout",
  "file": "scout.sarif"
}
```

- Docker Scout needs a login to Docker Hub, such as the one of `docker/login-action`. It ends with 0 also when it finds something, unless you use `--exit-code`.
- Always name the `step` or the `job`: the report does not say how many packages were read, so a clean one shows nothing about the scan.

### `zizmor`

```sh
zizmor --format json --persona regular --strict-collection --no-exit-codes .github/workflows >zizmor.json
```

```json
{
  "type": "report",
  "format": "zizmor",
  "title": "Workflows",
  "job": "scan",
  "file": "zizmor.json"
}
```

- With `--no-exit-codes` it fails only when it could not scan. Always name the `job` or the `step`: a clean report is an empty list, and does not say which files were read.
- Without `--strict-collection` it skips a workflow that it cannot read.
- Without `GH_TOKEN` it skips the audits that ask GitHub, such as whether a pinned commit is of its version.

### `dependabot-alerts`

```sh
gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/dependabot/alerts?state=open&per_page=100" >dependabot.json
```

```json
{
  "type": "report",
  "format": "dependabot-alerts",
  "title": "Dependabot alerts",
  "step": "alerts",
  "file": "dependabot.json"
}
```

- The command needs `GH_TOKEN` and the permission `vulnerability-alerts: read`.
- Always name the `step` or the `job`: a repository without an alert gives an empty list. An error of GitHub, such as for a repository without Dependabot, is refused.
- GitHub does not say which version is installed. The message shows the vulnerable versions.

### `code-scanning-alerts`

```sh
gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/code-scanning/alerts?state=open&per_page=100" >code-scanning.json
```

```json
{
  "type": "report",
  "format": "code-scanning-alerts",
  "title": "Code scanning alerts",
  "step": "alerts",
  "file": "code-scanning.json",
  "covered-tools": ["Trivy"]
}
```

- `covered-tools` has the tools whose findings another part of the message has. Their alerts are only counted, in one notice.
- The command needs `GH_TOKEN` and the permission `security-events: read`.
- Always name the `step` or the `job`: a repository without an alert gives an empty list. An error of GitHub, such as for a repository without an analysis, is refused.
- An alert without a severity for security counts by its level: `error` is an alert, and any other one is a notice.

### `findings`

A report of your own script, for a repository that merges or judges the results of its scanners itself. Use the other formats where you can, because they read what the scanner wrote.

```json
{
  "type": "report",
  "format": "findings",
  "title": "Dependencies",
  "job": "scan",
  "file": "findings.json"
}
```

The file is one JSON object:

```json
{
  "scanned": "1862 packages in 4 lockfiles",
  "incomplete": [],
  "findings": [
    {
      "severity": "HIGH",
      "score": 7.5,
      "ids": ["GHSA-aaaa-bbbb-cccc", "CVE-2099-0001"],
      "url": "https://github.com/advisories/GHSA-aaaa-bbbb-cccc",
      "title": "Denial of service in the parser",
      "package": "demo-parser",
      "installed": ["1.2.0"],
      "fix": "1.2.4",
      "advice": "raise its lowest version in package.json",
      "where": ["web/pnpm-lock.yaml"]
    }
  ],
  "notes": ["2 packages are no longer maintained"]
}
```

| Key          | Default  |                                                                                                                             |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `scanned`    | required | What the scanners read, so that a clean result says of what                                                                 |
| `incomplete` | required | A list with a text for each scan that did not finish. Any text makes the message an alert, and the findings are still shown |
| `findings`   | required | A list with an entry for each advisory and package                                                                          |
| `notes`      |          | A list with other things to know. Each one is a notice                                                                      |

Each entry of `findings` has these keys:

| Key         | Default         |                                                                                                     |
| ----------- | --------------- | --------------------------------------------------------------------------------------------------- |
| `severity`  | required        | `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, or `UNKNOWN` when nobody rated it                              |
| `level`     | by the severity | `alert` or `notice`, when your script decides                                                       |
| `score`     |                 | The CVSS score, from 0 to 10                                                                        |
| `ids`       | this or `title` | A list with the ID and its aliases, for merging it with the findings of other parts                 |
| `title`     | this or `ids`   | What is wrong                                                                                       |
| `url`       |                 | Where to read about it                                                                              |
| `package`   |                 | The package, when it is about one                                                                   |
| `installed` |                 | A list with the installed versions                                                                  |
| `fix`       |                 | The version that fixes it, or `null` when there is none yet. Leave it out when a fix does not apply |
| `advice`    |                 | What to do, when it is more than the update                                                         |
| `where`     |                 | A list with the lockfiles, images or files that have it                                             |

- An unknown key, a missing one or a file that is not JSON is an unreadable report. Write the file at the end of the script, so that a script that stops leaves none.
- For several sources write a file for each, and name them in `files` or `names`. Each one is then complete or not by itself.
- Leave the accepted findings in the report, and list them in the option [`accept`](accepted-findings.md).
- The texts are shown as they are: formatting, links and mentions in them do nothing.
