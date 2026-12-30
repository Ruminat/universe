#!/usr/bin/env bash
set -euo pipefail
umask 077
revision=$1
work=$2
cd "$work/build"
tar --no-same-owner --no-same-permissions -xf "$work/source.tar"
# The bootstrap Go verifies newer pinned toolchains using the Go checksum database.
version=$(sed -n 's/^go = "\([0-9.]*\)"$/\1/p' mise.toml)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
export GOTOOLCHAIN="go$version" GOCACHE="$CACHE_DIRECTORY/objects" GOPATH="$CACHE_DIRECTORY/modules"
export CGO_ENABLED=0 GOOS=linux GOARCH=amd64 GOFLAGS='-p=1 -mod=readonly' GOMEMLIMIT=300MiB
cd apps/api
go=/opt/universe-go-1.27.2/bin/go
api_flags="-s -w -X main.releaseRevision=$revision"
phase=${3:?schema phase required}
case "$phase" in
  legacy) ;;
  prepare) export GOFLAGS="$GOFLAGS -tags=phrasebook_prepare" ;;
  *) [[ "$phase" =~ ^[a-f0-9]{40}$ && "$phase" != "$revision" ]] || exit 1
     api_flags+=" -X main.schema010RollbackRevision=$phase"
     if [[ ${4:-} == 1 ]]; then api_flags+=" -X main.backendReuseMarker=/srv/universe-cutover-c724659/reused-backend"; fi ;;
esac
"$go" build -trimpath -ldflags "$api_flags" -o ../../universe-api .
"$go" build -trimpath -ldflags '-s -w' -o ../../universe-mcp ./cmd/universe-mcp
"$go" build -trimpath -ldflags '-s -w' -o ../../migrate-storage ./cmd/migrate-storage
