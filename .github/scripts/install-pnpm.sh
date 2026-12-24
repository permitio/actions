#!/usr/bin/env bash
# Install the pnpm that package.json names. Only actions of GitHub can run here, so not with one.
set -euo pipefail

version=12.30.0
digest=b94dadf5b03e734cf77340d2b30fdfeca787ecd3f98aa9841582d76c57d00cf5
archive="$RUNNER_TEMP/pnpm.tar.gz"
folder="$RUNNER_TEMP/pnpm"

if [[ $(jq -r .packageManager package.json) != "pnpm@$version" ]]; then
  echo "::error::package.json names another pnpm. Update the version and checksum here too." >&2
  exit 2
fi
curl --fail --silent --show-error --location --proto '=https' --retry 3 --max-time 60 \
  --output "$archive" \
  "https://github.com/pnpm/pnpm/releases/download/v$version/pnpm-linux-x64.tar.gz"
actual=$(sha256sum "$archive" | cut -d ' ' -f 1)
if [[ $actual != "$digest" ]]; then
  echo "::error::pnpm checksum mismatch. Verify the release archive." >&2
  exit 2
fi
mkdir "$folder"
tar -xzf "$archive" -C "$folder"
echo "$folder" >>"$GITHUB_PATH"
