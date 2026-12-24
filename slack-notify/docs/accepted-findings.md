# Accepted findings

A repository can accept a finding that it cannot fix yet, until a day. The message then shows it as accepted, and says when somebody has to look at it again. There are two ways, and one message can have both:

- The option [`accept`](#the-option-accept) of a `security-scan`. The reports have every finding, and the action applies the list. Use this one where you can: the action also sees which entry matches no finding any more.
- A part of the type [`waivers`](#the-file-of-a-waivers-part). The scanner has an ignore file of its own and leaves the finding out of its report, so the action only shows the list.

## An entry

Both take the same entries:

```json
[
  {
    "id": "CVE-2099-0001",
    "package": "demo-parser",
    "until": "2027-06-30",
    "reason": "Only the build uses it, and the image does not have it.",
    "owner": "Mona",
    "slack": "U0123ABCD"
  }
]
```

| Key       | Default       |                                                                                                                                     |
| --------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | required      | The advisory, by its ID or an alias                                                                                                 |
| `until`   | required      | The last day on which the entry counts, in UTC, such as `2027-06-30`                                                                |
| `reason`  | required      | Why it is accepted. The message shows up to 400 characters                                                                          |
| `package` | every package | The only package that it is about                                                                                                   |
| `version` | every version | The only installed version that it is about                                                                                         |
| `report`  | every report  | The only report that it is about, by its name in `names` or `files`                                                                 |
| `file`    |               | The file that has the entry, for the reader                                                                                         |
| `owner`   |               | Who renews it                                                                                                                       |
| `slack`   |               | The Slack ID of the owner. It pings them when the entry ends within 30 days (or `warn-days`), has ended or matches nothing any more |

An unknown key is an error. So is an entry without a last day: nothing is accepted for ever, and until it has one, the finding counts as an open one.

## The option `accept`

`accept` has the entries, or the path of a JSON file with them:

```yaml
- uses: permitio/actions/slack-notify@<commit> # v1.1.0
  with:
    webhook-url: ${{ secrets.SECURITY_SLACK_WEBHOOK_URL }}
    message: security-scan
    needs: ${{ toJSON(needs) }}
    config: |
      {
        "title": "Image scan",
        "accept": "accepted.json",
        "parts": [
          {
            "type": "report",
            "format": "trivy",
            "title": "Images",
            "job": "scan",
            "names": "web api",
            "file": "trivy-{name}.json"
          }
        ]
      }
```

What the message makes of an entry:

- It matches a finding: a notice. With `"accepted": "count"` the accepted findings are only counted, and are no reason to post.
- It ends within 30 days: a notice.
- It has ended: an alert, and the finding counts again.
- It matches no finding, although every scan has a full result: an alert, because somebody has to remove it. This is not said with `"accepted": "count"`.

An entry for a CVE accepts only this one, also when an advisory joins it with others. A finding of two packages stays open for the package that no entry has.

A file that is missing or has a mistake is an alert, and nothing is accepted. A mistake in entries that are in `config` is an error of the configuration, so the action posts that there is no result.

## The file of a `waivers` part

A step writes the file from the ignore files of the repository. The [part](parts.md#waivers) reads it with `file`:

```json
{
  "entries": [
    {
      "id": "CVE-2099-0001",
      "package": "demo-parser",
      "file": ".trivyignore.yaml",
      "until": "2027-06-30",
      "reason": "Only the build uses it, and the image does not have it.",
      "owner": "Mona"
    }
  ],
  "problems": [{ "text": "CVE-2099-0002 is in one of the two ignore files only.", "owner": "Mona" }]
}
```

| Key          | Default  |                                                                                                                                                       |
| ------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`    | required | A list of [entries](#an-entry), which can be empty                                                                                                    |
| `problems`   |          | A list of what only the repository can check, such as an entry that matches no finding. Each has a `text`, and can have an `owner` and a `slack`      |
| `incomplete` |          | A list of texts that say what the step could not read, such as `.trivyignore.yaml is not YAML`. Leave it out, or empty, when the file has every entry |

What the message makes of it:

- A problem, an entry that has ended and an entry with a mistake: an alert. The other entries still count.
- An entry that ends within `warn-days` days: a notice.
- An accepted entry: as the option `accepted` of the part says.
- A text in `incomplete`: an alert, and the output `complete` is `false`. The entries still count.
- A file that is missing or cannot be read, or a `job` or a `step` that did not pass: the same, without any entry.
