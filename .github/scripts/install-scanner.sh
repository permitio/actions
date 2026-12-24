#!/usr/bin/env bash
# Install gitleaks or trufflehog. Dependabot does not update these pins: take a new version and its
# checksum from the release page.
set -euo pipefail

tool=${1:?name gitleaks or trufflehog}
case $tool in
gitleaks)
  digest=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
  url=gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz
  ;;
trufflehog)
  digest=b2460688116f29ce33f1afe16d14fef3fa3db928e74ba55a6c9fed392c60ad69
  url=trufflesecurity/trufflehog/releases/download/v3.100.1/trufflehog_3.100.1_linux_amd64.tar.gz
  ;;
*)
  echo "::error::No scanner has the name $tool." >&2
  exit 2
  ;;
esac
archive="$RUNNER_TEMP/$tool.tar.gz"

curl --fail --silent --show-error --location --proto '=https' --retry 3 --max-time 60 \
  --output "$archive" "https://github.com/$url"
actual=$(sha256sum "$archive" | cut -d ' ' -f 1)
if [[ $actual != "$digest" ]]; then
  echo "::error::The checksum of $tool does not match. Verify the release archive." >&2
  exit 2
fi
tar -xzf "$archive" -C "$RUNNER_TEMP" "$tool"
