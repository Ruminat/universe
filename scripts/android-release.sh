#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/android-env.sh"
cd "$UNIVERSE_ROOT"

signing_dir="$UNIVERSE_ROOT/ignored/android-signing"
keystore="$signing_dir/universe-dev-release.p12"
password="$signing_dir/store-password.txt"
build_tools="$ANDROID_HOME/build-tools/36.0.0"
release_dir="$UNIVERSE_ROOT/ignored/releases"

if [[ ! -r "$keystore" || ! -r "$password" ]]; then
  echo 'Восстановите universe-dev-release.p12 и store-password.txt в ignored/android-signing из резервной копии.' >&2
  exit 1
fi
for tool in apksigner zipalign; do
  if [[ ! -x "$build_tools/$tool" ]]; then
    echo "Нет $build_tools/$tool. Выполните npm run android:setup." >&2
    exit 1
  fi
done

bash scripts/android.sh gradle :app:lintRelease :app:assembleRelease "$@"
metadata="$UNIVERSE_ROOT/apps/android/app/build/outputs/apk/release/output-metadata.json"
version="$(node --input-type=module - "$metadata" <<'JS'
import { readFileSync } from 'node:fs'
const { applicationId, elements } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
if (applicationId !== 'dev.shreklabs.universe') throw new Error('Unexpected release application ID')
const version = elements[0].versionName
if (!/^[A-Za-z0-9._-]+$/.test(version)) throw new Error('Invalid APK version name')
console.log(version)
JS
)"
mkdir -p "$release_dir"
work_dir="$(mktemp -d "$release_dir/.signing.XXXXXX")"
trap 'rm -rf "$work_dir"' EXIT
unsigned="$UNIVERSE_ROOT/apps/android/app/build/outputs/apk/release/app-release-unsigned.apk"
output="$release_dir/universe-$version-release.apk"

"$build_tools/zipalign" -P 16 -f 4 "$unsigned" "$work_dir/aligned.apk"
"$build_tools/apksigner" sign \
  --ks "$keystore" --ks-key-alias universe-dev-release \
  --ks-pass "file:$password" \
  --v4-signing-enabled false --out "$work_dir/signed.apk" "$work_dir/aligned.apk"
"$build_tools/apksigner" verify --verbose --print-certs "$work_dir/signed.apk" | tee "$work_dir/certificate"
# All releases of dev.shreklabs.universe use the certificate introduced with 0.4.0.
grep -Fxq 'Signer #1 certificate SHA-256 digest: 8f0d078b43b745e3dc320bb98560a3e888b92ed8cb90c7e2efabb86ab42bcc0a' "$work_dir/certificate"
"$build_tools/zipalign" -c -P 16 4 "$work_dir/signed.apk"
mv "$work_dir/signed.apk" "$output"
node --input-type=module - "$output" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
const apk = process.argv[2]
writeFileSync(apk + '.sha256', createHash('sha256').update(readFileSync(apk)).digest('hex') + '  ' + basename(apk) + '\n')
JS
echo "APK: $output"
