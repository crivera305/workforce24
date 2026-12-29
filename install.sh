#!/bin/sh
# Workforce24 one-line installer.
#
#   curl -fsSL http://teams.localhost:3924/install.sh | sh
#
# Brings up Workforce24 Teams locally with Docker Compose:
#   preflight -> fetch source -> write teams-app/.env.local -> docker compose up
#   -> wait for /api/health -> print the demo login and open the browser.
#
# Environment overrides:
#   WORKFORCE24_DIR          install directory (default: ~/.local/share/workforce24)
#   WORKFORCE24_REPO_URL     git URL used when not already inside a checkout
#   WORKFORCE24_SOURCE_URL   source tarball URL (injected automatically when served by Workforce24)
#   TEAMS_UI_USERNAME    portal login (default: demo)
#   TEAMS_UI_PASSWORD    portal password (default: generated)
#   TEAMS_UI_PORT        host port (default: 3924)
#   TEAMS_STATE_ROOT     state directory (default: ~/.local/state/teams-app)
#   TEAMS_TEAM_HOST_DIR  team configuration directory (default: ~/.local/state/teams-app-config)
#   WORKFORCE24_NO_OPEN=1    skip opening the browser
set -eu

WORKFORCE24_DIR="${WORKFORCE24_DIR:-$HOME/.local/share/workforce24}"
WORKFORCE24_SOURCE_URL="${WORKFORCE24_SOURCE_URL:-__WORKFORCE24_SOURCE_URL__}"
WORKFORCE24_REPO_URL="${WORKFORCE24_REPO_URL:-}"
TEAMS_UI_PORT="${TEAMS_UI_PORT:-3924}"
TEAMS_STATE_ROOT="${TEAMS_STATE_ROOT:-$HOME/.local/state/teams-app}"
TEAMS_TEAM_HOST_DIR="${TEAMS_TEAM_HOST_DIR:-$HOME/.local/state/teams-app-config}"

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

have() {
  command -v "$1" >/dev/null 2>&1
}

need() {
  have "$1" || fail "missing required tool '$1'. $2"
}

is_checkout() {
  [ -n "${1:-}" ] && [ -f "$1/teams-app/docker-compose.yml" ]
}

read_env_value() {
  if [ -f "$ENV_FILE" ]; then
    sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$ENV_FILE" | tail -n 1
  fi
}

generate_secret() {
  if have openssl; then
    openssl rand -base64 32 | tr -d '\n'
  else
    head -c 32 /dev/urandom | base64 | tr -d '\n'
  fi
}

generate_password() {
  LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 24 || true
}

ensure_env() {
  # ensure_env KEY VALUE: append KEY=VALUE only when the key is missing/empty.
  if [ -z "$(read_env_value "$1" || true)" ]; then
    printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"
  fi
}

printf '\033[1m  Workforce24 Installer\033[0m\n'
printf '\033[2m  Multiplayer AI Teams Framework\033[0m\n\n'

# --- Preflight -------------------------------------------------------------
need curl "Install curl (https://curl.se) and re-run the installer."
need git "Install git (https://git-scm.com) and re-run the installer."
need docker "Install Docker Desktop (https://www.docker.com/products/docker-desktop/) and re-run the installer."
need tar "Install tar (usually part of the base OS) and re-run the installer."

docker info >/dev/null 2>&1 ||
  fail "Docker daemon is not running. Start Docker Desktop (or dockerd) and re-run the installer."
docker compose version >/dev/null 2>&1 ||
  fail "Docker Compose v2 is required ('docker compose version' failed). Update Docker Desktop or Compose."

# --- Locate or fetch the checkout -----------------------------------------
checkout=""
if is_checkout "${PWD:-}"; then
  checkout="$PWD"
elif [ -n "${0:-}" ] && [ -f "$0" ]; then
  script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd 2>/dev/null || true)
  if is_checkout "$script_dir"; then
    checkout="$script_dir"
  fi
fi
if [ -z "$checkout" ] && is_checkout "${PWD:-}/.."; then
  checkout=$(CDPATH= cd -- "${PWD}/.." && pwd)
fi
if [ -z "$checkout" ] && is_checkout "$WORKFORCE24_DIR"; then
  checkout="$WORKFORCE24_DIR"
fi

if [ -z "$checkout" ]; then
  say "-> Fetching Workforce24 into $WORKFORCE24_DIR"
  mkdir -p "$WORKFORCE24_DIR"
  case "$WORKFORCE24_SOURCE_URL" in
    "" | *__WORKFORCE24_SOURCE_URL__*)
      [ -n "$WORKFORCE24_REPO_URL" ] ||
        fail "No source URL is configured. Set WORKFORCE24_REPO_URL to the Workforce24 git repository and re-run."
      if ! is_checkout "$WORKFORCE24_DIR"; then
        git clone --depth 1 "$WORKFORCE24_REPO_URL" "$WORKFORCE24_DIR"
      fi
      ;;
    *)
      if ! is_checkout "$WORKFORCE24_DIR"; then
        curl -fsSL "$WORKFORCE24_SOURCE_URL" | tar -xzf - -C "$WORKFORCE24_DIR"
      fi
      ;;
  esac
  checkout="$WORKFORCE24_DIR"
  is_checkout "$checkout" || fail "Downloaded source is missing teams-app/docker-compose.yml."
fi

APP_DIR="$checkout/teams-app"
say "-> Using checkout at $checkout"

# --- Configure teams-app/.env.local (idempotent, never overwrites) --------
cd "$APP_DIR"
ENV_FILE="$APP_DIR/.env.local"

existing_key="$(read_env_value TEAMS_SECRETS_KEY || true)"
existing_user="$(read_env_value TEAMS_UI_USERNAME || true)"
existing_pass="$(read_env_value TEAMS_UI_PASSWORD || true)"
existing_state="$(read_env_value TEAMS_STATE_ROOT || true)"
existing_team_host="$(read_env_value TEAMS_TEAM_HOST_DIR || true)"

secrets_key="${existing_key:-$(generate_secret)}"
username="${TEAMS_UI_USERNAME:-${existing_user:-demo}}"
password="${TEAMS_UI_PASSWORD:-${existing_pass:-$(generate_password)}}"
state_root="${existing_state:-$TEAMS_STATE_ROOT}"
case "$state_root" in
  "~/"*) state_root="$HOME/${state_root#\~/}" ;;
esac
team_host_dir="${existing_team_host:-$TEAMS_TEAM_HOST_DIR}"
case "$team_host_dir" in
  "~/"*) team_host_dir="$HOME/${team_host_dir#\~/}" ;;
esac

if [ ! -f "$ENV_FILE" ]; then
  umask 077
  : >"$ENV_FILE"
  printf '# Generated by the Workforce24 installer. Keep this file private.\n' >>"$ENV_FILE"
fi
chmod 600 "$ENV_FILE"

ensure_env TEAMS_SECRETS_KEY "$secrets_key"
ensure_env TEAMS_UI_USERNAME "$username"
ensure_env TEAMS_UI_PASSWORD "$password"
ensure_env TEAMS_STATE_ROOT "$state_root"
ensure_env TEAMS_TEAM_HOST_DIR "$team_host_dir"
umask 077

# Read back the effective credentials (respects any pre-existing values).
username="$(read_env_value TEAMS_UI_USERNAME)"
password="$(read_env_value TEAMS_UI_PASSWORD)"
state_root="$(read_env_value TEAMS_STATE_ROOT)"
case "$state_root" in
  "~/"*) state_root="$HOME/${state_root#\~/}" ;;
esac
team_host_dir="$(read_env_value TEAMS_TEAM_HOST_DIR)"
case "$team_host_dir" in
  "~/"*) team_host_dir="$HOME/${team_host_dir#\~/}" ;;
esac
mkdir -p "$state_root" "$team_host_dir"
chmod 700 "$state_root" "$team_host_dir"

# Upgrade path: relocate team blueprints left in an older checkout to mounted
# host storage. Existing destination teams are never overwritten.
if [ -d "$APP_DIR/team" ]; then
  moved=0
  for entry in "$APP_DIR"/team/*; do
    [ -e "$entry" ] || continue
    name="$(basename "$entry")"
    [ -e "$team_host_dir/$name" ] && continue
    mv "$entry" "$team_host_dir/$name"
    moved=$((moved + 1))
  done
  rmdir "$APP_DIR/team" 2>/dev/null || true
  [ "$moved" -gt 0 ] && say "-> Relocated $moved team configuration(s) to $team_host_dir"
fi

# --- Start the stack -------------------------------------------------------
say "-> Building and starting Workforce24 with Docker Compose (first run can take a few minutes)"
TEAMS_UI_PORT="$TEAMS_UI_PORT" TEAMS_STATE_HOST_DIR="$state_root" TEAMS_TEAM_HOST_DIR="$team_host_dir" docker compose up -d --build

HEALTH_URL="http://127.0.0.1:${TEAMS_UI_PORT}/api/health"
say "-> Waiting for Teams to become healthy at http://127.0.0.1:${TEAMS_UI_PORT}"
attempts=0
while [ "$attempts" -lt 180 ]; do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    break
  fi
  attempts=$((attempts + 1))
  if [ "$attempts" -ge 180 ]; then
    fail "Timed out waiting for Teams. Check logs with: cd \"$APP_DIR\" && docker compose logs teams-app"
  fi
  sleep 1
done

OPEN_URL="http://teams.localhost:${TEAMS_UI_PORT}"
LOCAL_URL="http://127.0.0.1:${TEAMS_UI_PORT}"

printf '\n'
printf '  \033[1mWorkforce24 Teams is running\033[0m\n\n'
printf '  Open:      %s\n' "$OPEN_URL"
printf '             %s\n' "$LOCAL_URL"
printf '  Username:  %s\n' "$username"
printf '  Password:  %s\n\n' "$password"
say "Next: sign in, open team 1, and add a model provider key in Team Settings when you want AI members."
say "Stop with: cd \"$APP_DIR\" && docker compose down"
printf '\n'

if [ "${WORKFORCE24_NO_OPEN:-0}" != "1" ] && [ -z "${CI:-}" ]; then
  if [ "$(uname -s 2>/dev/null || true)" = "Darwin" ] && have open; then
    open "$OPEN_URL" >/dev/null 2>&1 || true
  elif have xdg-open; then
    xdg-open "$OPEN_URL" >/dev/null 2>&1 || true
  fi
fi
