#!/usr/bin/env bash
#
# Sets a new password for the admin account of an installed ItemLogistics, for when it is lost and no email is
# set up for "Forgot your password?". It is the oldest admin account that is not suspended; when all of them are, the oldest one,
# which is reactivated.
#
# Usage:
#   sudo sh /opt/itemlogistics/current/system/reset-admin-password.sh [unit]
#
# unit is the systemd service of the app, itemlogistics by default (the test instance passes inventar). The service
# must be running: this script asks it through its local API (/api/local/reset-admin on 127.0.0.1) and proves that it
# runs on the server with the key file local-api.key from the data folder, which only the service account and root
# can read. The service sets the password, ends every sign-in of the admin account and notes the reset in the
# activity log.
#
# The data folder and the port come from the Environment= settings of the unit (ITEMLOGISTICS_DATA, and
# ITEMLOGISTICS_PROXY_PORT or Proxy__Port, else 5050); a release from before #344 has them under INVENTORYSTORE_DATA and
# INVENTORYSTORE_PROXY_PORT. DATA_DIR=... and PORT=... set them by hand instead. Only
# Environment= lines are read: settings from an EnvironmentFile= need DATA_DIR and PORT, and so does
# a data folder whose path has spaces. Without PORT the script sends the key only after it checked that the process
# listening on the port is the service itself, so no other local account can catch it while the service is down.
#
# The new password is asked twice on a terminal; otherwise the first line of the standard input is taken. Neither the
# key nor the password is put on a command line, so neither shows up in the process list.
#
# Re-exec under bash if started with a POSIX shell.
if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi

set -euo pipefail
set -f   # no file patterns: the words of the unit's settings are split, never expanded

UNIT=${1:-itemlogistics}
fail() { echo "reset-admin-password: $*" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || fail "curl is missing (sudo apt install curl)."

# The value of the setting $1 in the Environment= lines of the unit, or nothing.
unit_env() {
  local word
  for word in $UNIT_ENV; do
    word=${word#\"}
    word=${word%\"}
    case $word in "$1="*) printf '%s\n' "${word#*=}" ;; esac
  done | tail -n 1
}

UNIT_ENV=
if [ -z "${DATA_DIR:-}" ] || [ -z "${PORT:-}" ]; then
  command -v systemctl >/dev/null 2>&1 || fail "systemctl is missing; give DATA_DIR=... and PORT=... instead."
  [ "$(systemctl show -p LoadState --value "$UNIT" 2>/dev/null)" = loaded ] \
    || fail "there is no service '$UNIT'. Name it: sudo sh reset-admin-password.sh <unit>"
  UNIT_ENV=$(systemctl show -p Environment --value "$UNIT")
fi

# The names the running release reads, by the one its unit gives the data folder (server/src/update/setting-names.ts)
names=ITEMLOGISTICS
if [ -z "$(unit_env ITEMLOGISTICS_DATA)" ] && [ -n "$(unit_env INVENTORYSTORE_DATA)" ]; then names=INVENTORYSTORE; fi
data=${DATA_DIR:-$(unit_env "${names}_DATA")}
[ -n "$data" ] || fail "the service '$UNIT' sets no ITEMLOGISTICS_DATA; give the data folder as DATA_DIR=..."
port=${PORT:-$(unit_env "${names}_PROXY_PORT")}
port=${port:-$(unit_env Proxy__Port)}
if [ -z "$port" ]; then
  if [ "$(unit_env ASPNETCORE_ENVIRONMENT)" = Development ]; then port=5051; else port=5050; fi
fi
[[ $port =~ ^[0-9]+$ ]] || fail "the port '$port' is not a number."

keyfile=$data/local-api.key
if [ ! -r "$keyfile" ]; then
  [ "$(id -u)" = 0 ] || fail "$keyfile cannot be read. Run it with sudo."
  fail "$keyfile is missing. Start the service once (systemctl start $UNIT), it creates the file."
fi
key=$(tr -d '[:space:]' <"$keyfile")
[[ $key =~ ^[0-9a-fA-F]{64}$ ]] || fail "$keyfile does not hold a key. Restart the service (systemctl restart $UNIT), it writes a new one."

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The key goes to curl in a file of its own (mktemp makes it readable by root only), not as an argument.
printf 'X-Local-Secret: %s\n' "$key" >"$work/header"

# Asks the service. A proxy setup with Proxy__RedirectToTls sends plain HTTP on to https://, so the request says that
# it came over TLS; redirects are never followed.
ask() {
  curl -s --max-time 30 -o "$work/answer" -D "$work/headers" -w '%{http_code}' -H @"$work/header" -H 'X-Forwarded-Proto: https' "$@" || true
}

# The listener on the port must be the service's own process before the key is sent to it.
if [ -z "${PORT:-}" ]; then
  [ "$(systemctl is-active "$UNIT" 2>/dev/null)" = active ] \
    || fail "the service '$UNIT' is not running. Start it (systemctl start $UNIT) and try again."
  command -v ss >/dev/null 2>&1 || fail "ss is missing (sudo apt install iproute2); or give PORT=... to skip the check."
  main=$(systemctl show -p MainPID --value "$UNIT")
  listeners=$(ss -Hltnp "sport = :$port" 2>/dev/null || true)
  [[ $listeners == *"pid=$main,"* ]] \
    || fail "the process on 127.0.0.1:$port is not the service '$UNIT' (pid $main). Nothing was sent."
fi

base=http://127.0.0.1:$port/api/local
status=$(ask "$base/status")
case $status in
  200) ;;
  000) fail "the service does not answer on 127.0.0.1:$port. Is it running? (systemctl status $UNIT)" ;;
  403) fail "the service did not take the key of $keyfile. Restart it (systemctl restart $UNIT) and try again." ;;
  3??) grep -qi '^location:.*/Auth/Setup' "$work/headers" \
         && fail "there is no admin account yet. Create one in the browser on the setup page."
       fail "the service sends the request elsewhere (Proxy__RedirectToTls?). Add 127.0.0.1 to Proxy__TrustedProxies, or set PORT=... to a port without the redirect." ;;
  *) fail "the service answered HTTP $status on $base/status." ;;
esac

if [ -t 0 ]; then
  IFS= read -r -s -p "New admin password: " password || fail "no password given. Nothing was changed."
  echo
  IFS= read -r -s -p "The same again: " again || fail "no password given. Nothing was changed."
  echo
  [ "$password" = "$again" ] || fail "the two passwords differ. Nothing was changed."
else
  IFS= read -r password || [ -n "$password" ] || fail "no password on the standard input."
fi
[ "${#password}" -ge 8 ] || fail "the password must have at least 8 characters. Nothing was changed."
[[ $password != *[[:cntrl:]]* ]] || fail "the password contains control characters. Nothing was changed."

# JSON string: only \ and " need escaping once control characters are refused.
escaped=${password//\\/\\\\}
escaped=${escaped//\"/\\\"}
code=$(printf '{"newPassword":"%s"}' "$escaped" \
  | ask -X POST -H 'Content-Type: application/json' --data-binary @- "$base/reset-admin")
[ "$code" = 200 ] || fail "the service refused the reset (HTTP $code): $(head -c 300 "$work/answer")"

user=$(sed -n 's/.*"username":"\([^"]*\)".*/\1/p' "$work/answer")
echo "The password of the admin account '${user:-?}' is set. Every sign-in of that account has ended."
if grep -q '"reactivated":true' "$work/answer"; then echo "Every admin account was suspended, so this one was reactivated."; fi
echo "If the sign-in page asks to wait after failed sign-ins, the wait ends within 15 minutes, or at once with: systemctl restart $UNIT"
