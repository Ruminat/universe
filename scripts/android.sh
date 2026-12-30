#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/android-env.sh"

avd_name=universe_api37
serial=emulator-5556
app_id=dev.shreklabs.universe
log_file="$UNIVERSE_ROOT/ignored/android-emulator.log"

device() {
  adb -s "$serial" "$@"
}

check_device() {
  local running_avd
  running_avd="$(device emu avd name | head -n 1 | tr -d '\r')"
  if [[ "$running_avd" != "$avd_name" ]]; then
    echo "Порт 5556 занят другим эмулятором: $running_avd" >&2
    exit 1
  fi
}

start_emulator() {
  if [[ ! -f "$ANDROID_AVD_HOME/$avd_name.ini" ]]; then
    echo 'Сначала выполните npm run android:setup.' >&2
    exit 1
  fi
  adb start-server
  local emulator_pid=''
  if device get-state >/dev/null 2>&1; then
    check_device
  else
    local extra=(-no-audio)
    if [[ "${ANDROID_HEADLESS:-0}" == 1 ]]; then extra+=(-no-window); fi
    mkdir -p "$(dirname "$log_file")"
    emulator_pid="$(node --input-type=module - "$log_file" "$ANDROID_HOME/emulator/emulator" -avd "$avd_name" -port 5556 \
      -no-snapshot -no-boot-anim -no-metrics -netdelay none -netspeed full \
      "${extra[@]}" <<'JS'
import { spawn } from 'node:child_process'
import { openSync, closeSync } from 'node:fs'
const log = openSync(process.argv[2], 'w')
const child = spawn(process.argv[3], process.argv.slice(4), {
  detached: true, stdio: ['ignore', log, log]
})
closeSync(log)
child.on('error', error => { console.error(error.message); process.exitCode = 1 })
child.on('spawn', () => { console.log(child.pid); child.unref() })
JS
    )"
    echo "Эмулятор запускается, PID $emulator_pid, лог: $log_file"
  fi
  for ((attempt=0; attempt<120; attempt++)); do
    if [[ -n "$emulator_pid" ]] && ! kill -0 "$emulator_pid" 2>/dev/null; then
      tail -n 30 "$log_file" >&2
      exit 1
    fi
    if [[ "$(device shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then
      check_device
      device shell input keyevent KEYCODE_WAKEUP
      device shell wm dismiss-keyguard
      echo "Готов: $avd_name ($serial), 390 × 844 dp."
      return
    fi
    sleep 2
  done
  echo "Эмулятор не загрузился за 4 минуты. См. $log_file" >&2
  exit 1
}

gradle() {
  (cd "$UNIVERSE_ROOT/apps/android" && ./gradlew "$@")
}

command="${1:-help}"
if [[ $# -gt 0 ]]; then shift; fi
case "$command" in
  setup)
    command -v java >/dev/null
    cli="$ANDROID_HOME/cmdline-tools/latest/bin"
    if [[ ! -x "$cli/android" && ! -x "$cli/sdkmanager" ]]; then
      echo 'Установите Android SDK Command-line Tools (latest) через Android Studio SDK Manager.' >&2
      exit 1
    fi
    case "$(uname -m)" in
      arm64|aarch64) abi=arm64-v8a ;;
      x86_64) abi=x86_64 ;;
      *) echo 'Неподдерживаемая архитектура.' >&2; exit 1 ;;
    esac
    image="system-images;android-37.0;google_apis;$abi"
    for package in 'platforms;android-37.0' 'build-tools;36.0.0' platform-tools emulator "$image"; do
      package_dir=$(printf '%s' "$package" | tr ';' '/')
      if [[ ! -f "$ANDROID_HOME/$package_dir/package.xml" ]]; then
        if [[ -x "$cli/android" ]]; then
          "$cli/android" sdk install "$package"
        else
          "$cli/sdkmanager" --sdk_root="$ANDROID_HOME" "$package"
        fi
      fi
    done
    mkdir -p "$ANDROID_AVD_HOME"
    if [[ ! -f "$ANDROID_AVD_HOME/$avd_name.ini" ]]; then
      printf 'no\n' | avdmanager create avd --name "$avd_name" --package "$image" --device pixel_7
      node --input-type=module - "$ANDROID_AVD_HOME/$avd_name.avd/config.ini" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
const path = process.argv[2]
const config = new Map(readFileSync(path, 'utf8').trim().split('\n').map(line => {
  const index = line.indexOf('=')
  return [line.slice(0, index).trim(), line.slice(index + 1).trim()]
}))
for (const [key, value] of Object.entries({
  'hw.lcd.width': 1170, 'hw.lcd.height': 2532, 'hw.lcd.density': 480,
  'hw.ramSize': 2048, 'hw.keyboard': 'yes', 'hw.gpu.enabled': 'yes',
  'hw.gpu.mode': 'auto', showDeviceFrame: 'no', 'skin.name': '1170x2532',
  'skin.path': '_no_skin', 'disk.dataPartition.size': '6G'
})) config.set(key, String(value))
writeFileSync(path, Array.from(config, ([key, value]) => `${key}=${value}`).join('\n') + '\n')
JS
    fi
    echo 'Android SDK и AVD готовы. Запуск: npm run android:run'
    ;;
  emulator) start_emulator ;;
  run)
    start_emulator
    gradle :app:assembleDebug "$@"
    device install -r "$UNIVERSE_ROOT/apps/android/app/build/outputs/apk/debug/app-debug.apk"
    device shell am start -W -n "$app_id/ru.shreklabs.universe.MainActivity"
    ;;
  screenshot|prepare-screen)
    check_device
    device shell settings put global window_animation_scale 0
    device shell settings put global transition_animation_scale 0
    device shell settings put global animator_duration_scale 0
    device shell settings put system accelerometer_rotation 0
    device shell settings put system user_rotation 0
    device shell settings put system font_scale 1
    device shell cmd uimode night yes
    device shell settings put global sysui_demo_allowed 1
    device shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0930 >/dev/null
    device shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false >/dev/null
    if [[ "$command" == screenshot ]]; then
      output="${1:-$UNIVERSE_ROOT/ignored/screenshots/android/current.png}"
      mkdir -p "$(dirname "$output")"
      sleep 1
      device exec-out screencap -p >"$output"
      echo "$output"
    fi
    ;;
  stop) check_device; device emu kill ;;
  adb) check_device; device "$@" ;;
  cli) exec android "$@" ;;
  gradle) gradle "$@" ;;
  studio)
    studio_app="$UNIVERSE_ROOT/ignored/android-tools/Android Studio.app"
    if [[ ! -d "$studio_app" ]]; then studio_app='/Applications/Android Studio.app'; fi
    exec "$studio_app/Contents/MacOS/studio" "$UNIVERSE_ROOT/apps/android"
    ;;
  *)
    echo 'Команды: setup, emulator, run, screenshot [file.png], stop, adb <args>, cli <args>, gradle <args>, studio'
    [[ "$command" == help ]]
    ;;
esac
