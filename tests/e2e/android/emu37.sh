#!/bin/bash
# emu37.sh: start the AVD inv-test-37 (Android 17, API 37) headless on emulator-5600 and wait for boot.
# GLDirectMem is needed: the API 37 gralloc mapper insists on ANDROID_EMU_read_color_buffer_dma, without it
# surfaceflinger aborts on every screencap ("Assertion failed: !rcEnc->featureInfo()->hasReadColorBufferDma").
P=$(cd "$(dirname "$0")" && pwd); mkdir -p "$P/../.data"
setsid nohup "$HOME/Android/Sdk/emulator/emulator" -avd inv-test-37 -port 5600 -no-window -no-audio -no-snapshot-save -no-boot-anim \
  -gpu host -feature GLDirectMem,HasSharedSlotsHostMemoryAllocator -camera-back virtualscene "$@" >"$P/../.data/emu37.log" 2>&1 </dev/null &
sleep 15
for _ in $(seq 80); do [ "$("$P/adb37" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 3; done
for _ in $(seq 30); do "$P/adb37" shell pm list packages >/dev/null 2>&1 && "$P/adb37" shell dumpsys window >/dev/null 2>&1 && break; sleep 3; done
"$P/adb37" shell input keyevent KEYCODE_WAKEUP; "$P/adb37" shell wm dismiss-keyguard
"$P/adb37" shell settings put system screen_off_timeout 2147483647
echo "booted: $("$P/adb37" shell getprop ro.build.version.release)"
