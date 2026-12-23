#!/bin/sh
# Keeps the test instance on the newest commit that CI called green. inventar-deployer.timer starts it once a minute
# as inventar-deploy; systemd never runs two at once. Each run:
#
#   1. asks Forgejo for the newest commit on $BRANCH and waits until CI is green (a red one is skipped for good),
#   2. downloads the release CI published for it and checks it against its .sha256 and its COMMIT file,
#   3. unpacks it into $BASE/releases/<sha>, points $BASE/current at it and restarts inventar.service
#      (which backs up the database first),
#   4. waits for /health?node=1; if that never answers, current goes back to the previous release.
#
# /health?node=1 also needs the Node server (node/ in the release, #65 step 3) to answer; since step 3g the app has no
# other answer for the routes Node took over. A release is one folder, node/ included, so going back to the previous
# release also brings back its Node. A release from before step 3d has no node/, so it is checked with plain /health:
# going back to one still counts as up, as its .NET part answers every route then.
#
# The release carries the next version of this file in deploy/; after a successful run it replaces $SELF.
# POSIX sh only.
set -eu

: "${FORGEJO_HOST:?FORGEJO_HOST is not set}"
: "${FORGEJO_OWNER:?FORGEJO_OWNER is not set}"
: "${FORGEJO_TOKEN:?FORGEJO_TOKEN is not set}"
REPO_NAME="${REPO_NAME:-ItemLogistics}"
BRANCH="${BRANCH:-master}"
BASE="${BASE:-/srv/inventar}"
SERVICE="${SERVICE:-inventar.service}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:5050/health?node=1}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-90}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
FETCH_ATTEMPTS="${FETCH_ATTEMPTS:-3}"
# A sudoers rule allows exactly this command for $SERVICE.
SYSTEMCTL="${SYSTEMCTL:-sudo -n /usr/bin/systemctl}"
SELF="${SELF:-$BASE/deployer/deployer.sh}"

API="https://${FORGEJO_HOST}/api/v1/repos/${FORGEJO_OWNER}/${REPO_NAME}"
PACKAGES="https://${FORGEJO_HOST}/api/packages/${FORGEJO_OWNER}/generic"
# CI is about to publish the package as $PACKAGE; a commit that has none there still has it as $OLD_PACKAGE (#65).
PACKAGE=itemlogistics
OLD_PACKAGE=inventory-store-plus
RELEASES="$BASE/releases"
CURRENT="$BASE/current"
STATE="$BASE/state"

log() { echo "$*"; }
mkdir -p "$RELEASES" "$STATE"

# The token goes to curl in a file, not on its command line, where every user on the host could read it.
hdr=$(mktemp)
trap 'rm -f "$hdr"' EXIT
chmod 600 "$hdr"
printf 'Authorization: token %s\n' "$FORGEJO_TOKEN" >"$hdr"

# -L: after a rename Forgejo answers the old repository name with a redirect to the new one (same host, so curl sends
# the token header again); without it the deployer would read the empty redirect as an answer.
api_get() { curl -fsSL --max-redirs 3 --max-time 20 -H "@$hdr" "$API/$1"; }
remote_sha() { api_get "commits?limit=1&sha=${BRANCH}" | jq -r '.[0].sha // empty'; }
ci_state() { api_get "commits/$1/status" | jq -r '.state // ""'; }

release_of() {
  link=$(readlink "$1" 2>/dev/null) || return 0
  basename "$link"
}

switch_to() {
  ln -sfn "releases/$1" "$BASE/.current.new" && mv -T "$BASE/.current.new" "$CURRENT"
}

# The health address for release $1: without node/ it cannot answer the Node part, so the query is left out.
health_url() {
  if [ -e "$RELEASES/$1/node" ]; then printf '%s' "$HEALTH_URL"; else printf '%s' "${HEALTH_URL%%\?*}"; fi
}

healthy() {
  url=$(health_url "$1")
  tries=$((HEALTH_TIMEOUT / 2))
  while [ "$tries" -gt 0 ]; do
    curl -fsS --max-time 5 -o /dev/null "$url" 2>/dev/null && return 0
    tries=$((tries - 1))
    sleep 2
  done
  return 1
}

# Called as an if condition, so set -e does not apply: every step checks itself.
start_release() {
  switch_to "$1" || { log "could not point current at $1"; return 1; }
  # shellcheck disable=SC2086 # SYSTEMCTL is a command with arguments
  $SYSTEMCTL restart "$SERVICE" || { log "restart of ${SERVICE} failed, see journalctl -u ${SERVICE}"; return 1; }
  healthy "$1" || { log "no answer from $(health_url "$1") after ${HEALTH_TIMEOUT} s"; return 1; }
}

# Downloads file $2 of package $1 for $sha into $tmp and prints the HTTP status (000 without an answer).
download() {
  curl -fsS --max-time 300 -H "@$hdr" -o "$tmp/$2" -w '%{http_code}' "$PACKAGES/$1/$sha/$2"
}

download_failed() { log "download of $1 failed: HTTP $2 (CI green but no package? check RELEASE_TOKEN in the repository)"; }

fetch() {
  sha=$1
  dir="$RELEASES/$sha"
  [ ! -f "$dir/COMMIT" ] || return 0
  tmp="$RELEASES/.incoming"
  rm -rf "$tmp"
  mkdir -p "$tmp"
  tarball="app-$sha.tar.gz"
  package=$PACKAGE
  code=$(download "$package" "$tarball") || {
    # Only a 404 says that the package is not there; after any other error the next run tries again.
    [ "$code" = 404 ] || { download_failed "$tarball" "$code"; return 1; }
    log "no package ${PACKAGE} for ${sha}, taking ${OLD_PACKAGE}"
    package=$OLD_PACKAGE
    code=$(download "$package" "$tarball") || { download_failed "$tarball" "$code"; return 1; }
  }
  # Always from the same package as the release itself.
  code=$(download "$package" "$tarball.sha256") || { download_failed "$tarball.sha256" "$code"; return 1; }
  (cd "$tmp" && sha256sum -c --quiet "$tarball.sha256") || { log "checksum of ${tarball} is wrong"; return 1; }
  tar -xzf "$tmp/$tarball" -C "$tmp" || { log "${tarball} could not be unpacked"; return 1; }
  [ "$(cat "$tmp/app/COMMIT" 2>/dev/null)" = "$sha" ] \
    || { log "${tarball} does not hold release ${sha}"; return 1; }
  [ -x "$tmp/app/node/node" ] && [ -f "$tmp/app/node/server.mjs" ] \
    || { log "${tarball} has no runnable Node server (node/node, node/server.mjs)"; return 1; }
  rm -rf "$dir"
  mv "$tmp/app" "$dir" && rm -rf "$tmp"
}

# Keeps the newest $KEEP_RELEASES, never removing the running one.
prune() {
  cur=$(release_of "$CURRENT")
  n=1
  for r in $(ls -1t "$RELEASES"); do
    [ "$r" != "$cur" ] || continue
    n=$((n + 1))
    [ "$n" -gt "$KEEP_RELEASES" ] || continue
    rm -rf "${RELEASES:?}/$r"
  done
}

# Renamed into place, not written over: the sh running this file keeps reading the old one.
self_update() {
  new="$RELEASES/$1/deploy/deployer.sh"
  [ -f "$new" ] && ! cmp -s "$new" "$SELF" || return 0
  cp "$new" "$SELF.new" && mv "$SELF.new" "$SELF" && log "deployer updated, used from the next run on"
}

mark_handled() { printf '%s\n' "$1" >"$STATE/handled"; }

REMOTE=$(remote_sha) || REMOTE=""
[ -n "$REMOTE" ] || { log "no answer from Forgejo, trying again on the next run"; exit 0; }
case "$REMOTE" in *[!0-9a-f]*) log "ERROR: not a commit: '$REMOTE'"; exit 1 ;; esac

CUR=$(release_of "$CURRENT")
[ "$REMOTE" != "$CUR" ] || exit 0
[ "$REMOTE" != "$(cat "$STATE/handled" 2>/dev/null || true)" ] || exit 0

state=$(ci_state "$REMOTE") || state=""
case "$state" in
  success) ;;
  failure | error)
    log "CI is red for ${REMOTE}, not deployed"
    mark_handled "$REMOTE"
    exit 0
    ;;
  *)
    # Said once per commit, not once a minute.
    if [ "$(cat "$STATE/waiting" 2>/dev/null || true)" != "$REMOTE" ]; then
      log "waiting for CI on ${REMOTE} (${state:-no status yet})"
      printf '%s\n' "$REMOTE" >"$STATE/waiting"
    fi
    exit 0
    ;;
esac

if ! fetch "$REMOTE"; then
  rm -rf "$RELEASES/.incoming"
  count=1
  if [ "$(sed -n 1p "$STATE/attempts" 2>/dev/null || true)" = "$REMOTE" ]; then
    count=$(($(sed -n 2p "$STATE/attempts") + 1))
  fi
  printf '%s\n%s\n' "$REMOTE" "$count" >"$STATE/attempts"
  if [ "$count" -ge "$FETCH_ATTEMPTS" ]; then
    log "gave up on ${REMOTE} after ${count} attempts; remove $STATE/handled to try again"
    mark_handled "$REMOTE"
  fi
  exit 1
fi

log "deploying ${REMOTE} (running: ${CUR:-nothing})"
if start_release "$REMOTE"; then
  log "${REMOTE} is running"
  self_update "$REMOTE"
  prune
  exit 0
fi

mark_handled "$REMOTE"
if [ -n "$CUR" ] && [ -f "$RELEASES/$CUR/COMMIT" ]; then
  if start_release "$CUR"; then log "back on ${CUR}"; else log "ERROR: ${CUR} did not come up either"; fi
else
  log "no previous release to go back to"
fi
# The database stays as the new version left it. The copy from before its start is in /var/lib/inventar/backups.
exit 1
