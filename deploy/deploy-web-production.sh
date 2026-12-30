#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=production/release-state.sh
source "$(dirname -- "$0")/production/release-state.sh"

config=deploy/wrangler.production.jsonc
origin=https://universe.shrek-labs.dev
repository=$(git rev-parse --absolute-git-dir)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

wrangler() {
  npm exec -- wrangler "$@" --config "$config"
}

public_get() {
  curl --silent --show-error --max-time 10 \
    --user-agent 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' \
    --header 'Accept: text/html,*/*' "$@"
}

api_current() {
  local headers
  headers=$(public_get --fail --dump-header - --output /dev/null "$origin/api/health?candidate=$RELEASE_SHA") || return 1
  backend_approved "$repository" "$RELEASE_SHA" "$headers"
}

healthy() {
  api_current &&
    [[ "$(public_get --output /dev/null --write-out '%{http_code}' "$origin/login")" == 200 ]] &&
    [[ "$(public_get --output /dev/null --write-out '%{http_code}' "$origin/api/v1/content/document")" == 401 ]] &&
    [[ "$(public_get --output /dev/null --write-out '%{http_code}' "$origin/mcp")" == 401 ]] &&
    [[ "$(public_get --header 'Authorization: Bearer universe-smoke-invalid' --output "$work/mcp" --write-out '%{http_code}' "$origin/mcp")" == 401 ]] &&
    grep -Fxq 'MCP bearer required' "$work/mcp"
}

# Wait for the tested backend or the VPS approval to reuse the running one.
deadline=$((SECONDS + 1200))
until api_current; do
  if (( SECONDS >= deadline )); then
    echo 'Timed out waiting for the production API. Check universe-release.service.' >&2
    exit 1
  fi
  sleep 10
done

# The current immutable version is the recovery copy for the web part of this release.
wrangler deployments status --json > "$work/current.json"
previous=$(jq -er '.versions | select(length == 1) | .[0] | select(.percentage == 100) | .version_id' "$work/current.json")
wrangler versions view "$previous" --json >/dev/null
printf 'Previous Worker version: `%s`\n\n' "$previous" >> "$GITHUB_STEP_SUMMARY"

export WRANGLER_OUTPUT_FILE_PATH="$work/upload.jsonl"
wrangler versions upload --no-upload-source-maps --message "main $RELEASE_SHA"
version=$(jq -ser 'map(select(.type == "version-upload")) | last | .version_id' "$WRANGLER_OUTPUT_FILE_PATH")
unset WRANGLER_OUTPUT_FILE_PATH
if wrangler versions deploy "$version@100%" --yes --message "main $RELEASE_SHA"; then
  for attempt in {1..8}; do
    if public_get --fail --dump-header "$work/headers" --output /dev/null "$origin/" &&
      grep -Eiq "^x-universe-release: $RELEASE_SHA[[:space:]]*$" "$work/headers" && healthy; then
      printf 'Live Worker version: `%s`\n' "$version" >> "$GITHUB_STEP_SUMMARY"
      exit 0
    fi
    sleep 5
  done
fi

printf 'Production smoke check failed; restoring %s.\n' "$previous" >&2
wrangler versions deploy "$previous@100%" --yes --message "Rollback of $RELEASE_SHA"
printf 'Restored Worker version: `%s`\n' "$previous" >> "$GITHUB_STEP_SUMMARY"
exit 1
