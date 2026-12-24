#!/usr/bin/env bash
# Look in all commits for secrets that still work: TruffleHog signs in with each one it finds.
# The step output `verified` has their count, and LOCATIONS_FILE gets one line for each one with its
# detector, file, line and commit. That file is for Slack only, because the log becomes public.
# Exit codes: 0 none, 1 a working secret, 2 the scan did not complete.
set -euo pipefail

incomplete() {
  echo "::error::The scan for working secrets did not complete: $1" >&2
  exit 2
}

if [[ $(git rev-parse --is-shallow-repository) != false ]]; then
  incomplete "it requires a full checkout."
fi
: >"${LOCATIONS_FILE:?}"
results="$RUNNER_TEMP/trufflehog.json"
log="$RUNNER_TEMP/trufflehog.log"
status=0
"$RUNNER_TEMP/trufflehog" git "file://$PWD" --results=verified --json --no-update \
  --fail --fail-on-scan-errors >"$results" 2>"$log" || status=$?

verified=$(jq -es length "$results" 2>/dev/null) || incomplete "its results are not JSON lines."
echo "verified=$verified" >>"$GITHUB_OUTPUT"
jq -r '
  def line: tostring | gsub("[\r\n]"; " ");
  (.SourceMetadata.Data.Git // {}) as $git
  | "\(.DetectorName | line)"
    + (if (.Redacted // "") == "" then "" else " (\(.Redacted | line))" end)
    + ": \($git.file // "unknown file" | line), line \($git.line // 0 | line),"
    + " commit \(($git.commit // "unknown")[0:12] | line)"
' "$results" >"$LOCATIONS_FILE"

if ((verified > 0)); then
  echo "::error::$verified secrets in the history still work. Slack has their places."
  exit 1
fi
if ((status != 0)); then
  incomplete "TruffleHog ended with exit code $status."
fi
if ! jq -eRs 'split("\n") | any(.[]; fromjson? | .msg == "finished scanning" and .chunks > 0)' \
  "$log" >/dev/null; then
  incomplete "TruffleHog did not say that it read the history."
fi
echo "No secret in the history still works."
