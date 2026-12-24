#!/usr/bin/env bash
# Count the open pull requests of Dependabot and the days since the oldest one was opened: the step
# outputs `open` and `oldest-days`, which is empty when none is open.
set -euo pipefail

prs=$(gh pr list --repo "$GITHUB_REPOSITORY" --app dependabot --state open --limit 200 \
  --json createdAt)
jq -er '
  "open=\(length)",
  "oldest-days=\(if length == 0 then "" else
    (now - (map(.createdAt | fromdateiso8601) | min)) / 86400 | floor end)"
' <<<"$prs" | tee -a "$GITHUB_OUTPUT"
