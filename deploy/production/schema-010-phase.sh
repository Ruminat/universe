#!/usr/bin/env bash
# Select a build from the live API's health headers, before changing any binaries or DB.
set -euo pipefail
live=$1
candidate=$2
checksum=$3
[[ "$live" =~ ^[a-f0-9]{40}$ && "$candidate" =~ ^[a-f0-9]{40}$ && "$live" != "$candidate" ]] || exit 1
[[ "$checksum" =~ ^[a-f0-9]{64}$ ]] || exit 1
headers=$(tr -d '\r')
grep -Fixq "X-Universe-API-Release: $live" <<< "$headers" || { echo "Running API differs from the recorded live revision" >&2; exit 1; }
if grep -Fiq 'X-Universe-Schema-010:' <<< "$headers"; then
  grep -Fixq "X-Universe-Schema-010: $checksum" <<< "$headers" || { echo "Running API does not support the candidate schema 010 checksum" >&2; exit 1; }
  printf '%s\n' "$live"
else
  echo prepare
fi
