#!/usr/bin/env bash
set -euo pipefail

# Run full Chromium headful inside a virtual display. Headless Shell is flagged
# by Google as "browser or app may not be secure" during sign-in; full Chromium
# with a real window lets users complete interactive handoffs (Gmail, SSO, 2FA).
export DISPLAY="${DISPLAY:-:99}"
SCREEN_SIZE="${BROWSER_SCREEN_SIZE:-1280x800}"
DISPLAY_NUMBER="${DISPLAY#:}"

# A container restart reuses /tmp, so a stale X lock/socket from the previous
# Xvfb can make the wait below pass before the new X server is ready (or make
# Xvfb refuse to start). Clear them before launching a fresh display.
rm -f "/tmp/.X${DISPLAY_NUMBER}-lock" "/tmp/.X11-unix/X${DISPLAY_NUMBER}"
Xvfb "$DISPLAY" -screen 0 "${SCREEN_SIZE}x24" -nolisten tcp -ac >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!

display_ready=0
for _ in $(seq 1 100); do
  if [ -S "/tmp/.X11-unix/X${DISPLAY_NUMBER}" ]; then
    display_ready=1
    break
  fi
  if ! kill -0 "$XVFB_PID" 2>/dev/null; then
    break
  fi
  sleep 0.1
done
if [ "$display_ready" != "1" ]; then
  echo "Xvfb failed to start on ${DISPLAY}" >&2
  cat /tmp/xvfb.log >&2 || true
  exit 1
fi

# Chromium binds DevTools to loopback. Forward the compose port 9222 to 9223
# so sibling containers can reach CDP without publishing it to the host.
socat TCP6-LISTEN:9222,fork,ipv6only=0 TCP4:127.0.0.1:9223 2>/dev/null \
  || socat TCP4-LISTEN:9222,fork TCP4:127.0.0.1:9223 &

# Keep background/occluded tabs fully alive. Without these, Gmail-style SPAs
# can get background-frozen under Xvfb (no window manager), making CDP
# evaluate/screenshot calls time out and freezing the user's live browser.
exec chromium \
  --no-sandbox \
  --disable-dev-shm-usage \
  --disable-blink-features=AutomationControlled \
  --disable-background-timer-throttling \
  --disable-backgrounding-occluded-windows \
  --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling \
  --disable-search-engine-choice-screen \
  --no-first-run \
  --no-default-browser-check \
  --password-store=basic \
  --user-data-dir=/tmp/chromium-profile \
  --remote-debugging-port=9223 \
  --window-size=1280,800 \
  --window-position=0,0 \
  "$@"
