#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 3 && $# != 4 ]]; then
  printf 'Usage: %s <git-ref> <private-server-directory> <new-private-snapshot-directory> [private-data-directory]\n' "$0" >&2
  exit 2
fi
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
ref=$(git -C "$root" rev-parse --verify "$1^{commit}")
server=$(cd "$2" && pwd -P)
parent=$(cd "$(dirname "$3")" && pwd -P)
output="$parent/$(basename "$3")"

for dir in "$server" "$parent"; do
  if git -C "$dir" rev-parse --show-toplevel >/dev/null 2>&1 ||
    [[ -n $(find "$dir" -prune \( -perm -0040 -o -perm -0004 -o -perm -0010 -o -perm -0001 -o -perm -0020 -o -perm -0002 \) -print) ]]; then
    printf 'Snapshot and server directories must be private and outside Git.\n' >&2
    exit 2
  fi
done

private_data=
if [[ $# == 4 ]]; then
  private_data=$(cd "$4" && pwd -P)
  if [[ -n $(find "$private_data" -prune -perm /077 -print) ]]; then
    printf 'Import data directory must be private.\n' >&2
    exit 2
  fi
fi

data=apps/web/src/data
data_files=(billing.json catalog.json docs-links.json docs-meta.json docs.json medicine.json naming.json politics.json travel.json)
for file in "${data_files[@]}"; do
  if [[ -n "$private_data" ]]; then
    if [[ ! -f "$private_data/$file" || -L "$private_data/$file" ]]; then
      printf 'Required private import file missing or invalid.\n' >&2
      exit 2
    fi
  elif ! git -C "$root" cat-file -e "$ref:$data/$file"; then
    printf 'The Git revision has no complete import data. Pass a private data directory.\n' >&2
    exit 2
  fi
done

mkdir "$output"
mkdir "$output/data" "$output/inline" "$output/server"
for file in "${data_files[@]}"; do
  if [[ -n "$private_data" ]]; then
    cat "$private_data/$file" >"$output/data/$file"
  else
    git -C "$root" show "$ref:$data/$file" >"$output/data/$file"
  fi
done

android=apps/android/app/src/main/java/ru/shreklabs/universe
while IFS= read -r -d '' path; do
  case "$path" in
  apps/web/src/widgets/*.astro | apps/web/src/pages/*.astro | apps/web/src/lib/docs.ts | "$android"/data/Sections.kt | "$android"/ui/GeneralWidgets.kt | "$android"/ui/MedicineWidgets.kt | "$android"/ui/MedicalCharts.kt | "$android"/ui/Politics.kt | "$android"/ui/TravelWidgets.kt)
    mkdir -p "$output/inline/$(dirname "$path")"
    git -C "$root" show "$ref:$path" >"$output/inline/$path"
    ;;
  esac
done < <(git -C "$root" ls-tree -r -z --name-only "$ref")

files=(state.json auth.json)
if [[ -e "$server/vault.enc" || -L "$server/vault.enc" || -e "$server/vault.enc.prev" || -L "$server/vault.enc.prev" ]]; then
  files+=(vault.key vault.enc vault.enc.prev)
fi
for file in "${files[@]}"; do
  if [[ -f "$server/$file" && ! -L "$server/$file" ]]; then
    cp "$server/$file" "$output/server/$file"
    chmod 600 "$output/server/$file"
  elif [[ "$file" != vault.enc.prev ]] || [[ -L "$server/$file" ]]; then
    printf 'Required private runtime file missing or invalid.\n' >&2
    exit 2
  fi
done
