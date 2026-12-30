#!/usr/bin/env bash

UNIVERSE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -d "$UNIVERSE_ROOT/ignored/android-tools/jdk/Contents/Home" ]]; then
    export JAVA_HOME="$UNIVERSE_ROOT/ignored/android-tools/jdk/Contents/Home"
  elif [[ -d "$UNIVERSE_ROOT/ignored/push-tools/jdk" ]]; then
    export JAVA_HOME="$UNIVERSE_ROOT/ignored/push-tools/jdk"
  fi
fi
if [[ -z "${ANDROID_HOME:-}" ]]; then
  if [[ -d "$UNIVERSE_ROOT/ignored/android-tools/sdk" ]]; then
    export ANDROID_HOME="$UNIVERSE_ROOT/ignored/android-tools/sdk"
  elif [[ -d "$UNIVERSE_ROOT/ignored/push-tools/android-sdk" ]]; then
    export ANDROID_HOME="$UNIVERSE_ROOT/ignored/push-tools/android-sdk"
  elif [[ "$(uname -s)" == Darwin ]]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
  else
    export ANDROID_HOME="$HOME/Android/Sdk"
  fi
fi
export ANDROID_USER_HOME="${ANDROID_USER_HOME:-$UNIVERSE_ROOT/ignored/android-user}"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$UNIVERSE_ROOT/ignored/gradle}"
export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
