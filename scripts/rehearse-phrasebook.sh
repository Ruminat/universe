#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../apps/api"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
export UNIVERSE_PHRASEBOOK_REHEARSAL_DIR="$scratch"
gate=../../deploy/production/schema-010-phase.sh
old=0000000000000000000000000000000000000001
prepare=0000000000000000000000000000000000000002
feature=0000000000000000000000000000000000000003
checksum=$(shasum -a 256 internal/storage/migrations/universe/010.sql | cut -d' ' -f1)
phase=$("$gate" "$old" "$prepare" "$checksum" <<< "X-Universe-API-Release: $old")
[[ "$phase" == prepare ]]
go test -c -tags phrasebook_prepare -ldflags "-X universe-api.releaseRevision=$prepare" -o "$scratch/prepare" .
UNIVERSE_PHRASEBOOK_REHEARSAL_STAGE=prepare "$scratch/prepare" -test.v -test.run '^TestPhrasebookReleaseStage$'
rollback=$("$gate" "$prepare" "$feature" "$checksum" < "$scratch/prepare.headers")
[[ "$rollback" == "$prepare" ]]
go test -c -ldflags "-X universe-api.releaseRevision=$feature -X universe-api.schema010RollbackRevision=$rollback" -o "$scratch/feature" .
for stage in upgrade rollback restore; do
  binary=feature
  if [[ "$stage" == rollback ]]; then binary=prepare; fi
  UNIVERSE_PHRASEBOOK_REHEARSAL_STAGE="$stage" "$scratch/$binary" -test.v -test.run '^TestPhrasebookReleaseStage$'
done
if [[ ${UNIVERSE_PHRASEBOOK_REHEARSAL_TURSO:-0} == 1 ]]; then exit 0; fi
# Start the same API on a restored full database including the preference.
mkdir "$scratch/restored"
sqlite3 "$scratch/universe.sqlite" .dump | sqlite3 "$scratch/restored/universe.sqlite"
UNIVERSE_PHRASEBOOK_REHEARSAL_STAGE=restore UNIVERSE_PHRASEBOOK_REHEARSAL_DIR="$scratch/restored" \
  "$scratch/feature" -test.run '^TestPhrasebookReleaseStage$'

sqlite3 "$scratch/restored/universe.sqlite" "UPDATE schema_migrations SET checksum='unexpected' WHERE version=10"
if UNIVERSE_PHRASEBOOK_REHEARSAL_STAGE=rollback UNIVERSE_PHRASEBOOK_REHEARSAL_DIR="$scratch/restored" \
  "$scratch/prepare" -test.run '^TestPhrasebookReleaseStage$' >"$scratch/refusal.log" 2>&1; then
  echo "Preparation accepted an unknown checksum" >&2
  exit 1
fi
grep -q 'applied migration checksum differs' "$scratch/refusal.log"
