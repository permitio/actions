#!/usr/bin/env bash
# Count the possible secrets in all commits, for the weekly message: the step output `findings`.
# The count does not fail the scan. A scan that did not read the history does.
set -euo pipefail

if [[ $(git rev-parse --is-shallow-repository) != false ]]; then
  echo "::error::The secret scan requires a full checkout." >&2
  exit 2
fi
report="$RUNNER_TEMP/gitleaks.json"
log="$RUNNER_TEMP/gitleaks.log"
if ! "$RUNNER_TEMP/gitleaks" git --no-banner --redact --config .gitleaks.toml \
  --log-opts="--pretty=medium --all" --exit-code 0 --report-format json \
  --report-path "$report" >"$log" 2>&1; then
  echo "::error::Gitleaks failed. Check the scanner and its configuration." >&2
  exit 2
fi
# Gitleaks can return success after its git subprocess fails. Require positive scan evidence.
if grep -q 'stderr is not empty' "$log" || ! grep -Eq '[1-9][0-9]* commits? scanned' "$log"; then
  echo "::error::Gitleaks did not scan the commits. Check the checkout and scanner." >&2
  exit 2
fi
if ! findings=$(jq -es 'if length == 1 and (.[0] | type) == "array" then .[0] | length
  else empty end' "$report"); then
  echo "::error::The report of gitleaks is missing or incomplete." >&2
  exit 2
fi
echo "findings=$findings" >>"$GITHUB_OUTPUT"
echo "Gitleaks found $findings possible secrets in the history."
