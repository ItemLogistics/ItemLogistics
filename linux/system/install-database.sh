# Which database the app gets, for install.sh, which reads this file and gives it its names and functions (docs/database.md):
# the SQLite file that is there without an installed release, or the PostgreSQL that --postgres or an earlier database.env names.
# PostgreSQL itself is neither installed nor set up here. What is called check_ or ask_ changes nothing and refuses.
# shellcheck shell=sh disable=SC2154,SC2034

ENV_FILE=$R/etc/itemlogistics/database.env
empty=no address= password=

# The address the app takes from database.env, of several lines the last one. A file of another form, which the updater does not take
# (server/src/update/database.ts), is not looked for here.
address_in_file() {
  [ -e "$ENV_FILE" ] || return 0
  # On its own, as a pipe would lose that the file cannot be read
  lines=$(sed -n 's/^[[:space:]]*ITEMLOGISTICS_DATABASE[[:space:]]*=[[:space:]]*//p' "$ENV_FILE") || return 1
  printf '%s\n' "$lines" | tail -n 1 | sed -E "s/[[:space:]]+\$//; s/^(['\"])(.*)\\1\$/\\2/"
}

# --postgres is for a first install; the address in $address is that of the app from here on. No text repeats what was given, as a
# password could be in it. What else is wrong with an address `database check` says, below.
check_address() {
  address=$(address_in_file) || refuse "$ENV_FILE cannot be read"
  if [ -z "$postgres" ]; then
    [ -z "$password_file" ] || refuse "--postgres-password-file goes with --postgres"
    return 0
  fi
  case $postgres in *[!][A-Za-z0-9._~:/?@%\&=+,-]*) postgres= ;; esac
  case $postgres in
    *://*:*@*) refuse "the address of --postgres must not have the password in it: it is asked for, or --postgres-password-file has it" ;;
    postgres://?* | postgresql://?*) ;;
    *) refuse "--postgres takes an address such as postgres://itemlogistics@db.example:5432/itemlogistics
  or, on this computer, postgres:///itemlogistics?host=/run/postgresql" ;;
  esac
  if [ "$address" = "$postgres" ]; then return 0; fi
  [ -z "$installed" ] || refuse "ItemLogistics is installed already, and --postgres is for a first install.
  To move the data to PostgreSQL, see docs/database.md at $DOCS"
  [ ! -e "$ENV_FILE" ] || refuse "$ENV_FILE is there already and says something else: correct it there and leave out --postgres,
  or remove the file"
  [ ! -s "$DATA/inventory.db" ] || refuse "there is a SQLite database already, $DATA/inventory.db. To keep its data, install without --postgres
  and then move it (docs/database.md at $DOCS); else put the file aside first"
  if [ -n "$password_file" ]; then
    { [ -f "$password_file" ] && password=$(head -n 1 "$password_file" 2>/dev/null | tr -d '\r') && [ -n "$password" ]; } \
      || refuse "$password_file has no password in its first line"
  fi
  address=$postgres
}

# A database that is there without an installed release must be one this release can take. The check runs on a copy, as SQLite writes
# beside a file it opens, in a folder only root can read; it goes in every case. Exit code 0: ready, 3: this release brings
# it up to date. A damaged one and one without the list of its migrations are refused too, whatever the exit code; of one of a
# newer release that command does not look for damage, so that is done here. An empty file is as none and goes in take_sqlite.
check_sqlite() {
  { [ -e "$DATA/inventory.db" ] || [ -L "$DATA/inventory.db" ]; } || return 0
  trap 'exit 130' HUP INT TERM
  looked=$(mktemp -d "$R/var/lib/.itemlogistics-check-XXXXXX") || refuse "no folder for a copy of $DATA/inventory.db"
  for f in inventory.db inventory.db-wal inventory.db-journal; do
    [ -e "$DATA/$f" ] || [ -L "$DATA/$f" ] || continue
    { [ -f "$DATA/$f" ] && [ ! -L "$DATA/$f" ]; } || refuse "$DATA/$f is no regular file"
    cp "$DATA/$f" "$looked/$f" || refuse "$DATA/$f could not be copied to be checked"
  done
  code=0 found=
  if [ -s "$looked/inventory.db" ] || [ -s "$looked/inventory.db-wal" ] || [ -s "$looked/inventory.db-journal" ]; then
    found=$(env -i "$pkg/node/node" "$pkg/node/server.mjs" migrate --check --db "$looked/inventory.db" 2>&1) || code=$?
  else
    empty=yes
  fi
  reason() { printf '%s\n' "$found" | sed -nE "s/.*\"event\":\"$1\".*\"reason\":\"(([^\"\\\\]|\\\\.)*)\".*/\\1/p" | head -n 1; }
  why=$(reason refused)
  [ -n "$why" ] || why=$(reason damaged)
  case $code in 0 | 3) ;; *) why=${why:-the check of it ended with exit code $code} ;; esac
  [ -n "$why" ] || case $found in
    *'"applied":"none"'*) why="it is no database that ItemLogistics made" ;;
    *'"event":"newer"'*)
      # An index of the search counts for nothing, as in integrityProblem of server/src/db/schema.ts: the app makes it again
      why=$(env -i "$pkg/node/node" -e '
        const search = /^(malformed inverted index for FTS5 table |unable to validate the inverted index for FTS5 table |fts5: |invalid fts5 file format )/;
        let lines;
        try {
          const db = new (require("node:sqlite").DatabaseSync)(process.argv[1], { defensive: true, allowExtension: false });
          for (const pragma of ["trusted_schema = OFF", "cell_size_check = ON"]) db.exec(`PRAGMA ${pragma}`);
          lines = db.prepare("PRAGMA integrity_check(20)").all().map((row) => String(Object.values(row)[0]));
        } catch (error) { lines = [error.message]; }
        const bad = lines.filter((line) => line !== "ok" && !search.test(line));
        if (bad.length) console.log(`the database is damaged: ${bad[0].split("\n")[0].slice(0, 200)}`);
      ' "$looked/inventory.db" 2>/dev/null) || why="the check of it for damage did not end"
      ;;
  esac
  [ -z "$why" ] || refuse "$DATA/inventory.db cannot be used by $version: $why.
  To install $version with an empty database, see 'Installing anew' in docs/install.md at $DOCS"
  rm -rf "$looked"
  looked=
  trap - HUP INT TERM
}

# The computer an address names, also this one; nothing for a socket.
host_of() {
  host=${1#*://}
  host=${host%%[/?]*}
  host=${host##*@}
  case $host in
    \[*) host=${host#\[}; host=${host%%\]*} ;;
    *) host=${host%:*} ;;
  esac
}

# The rules for a server without internet count for the database too: the app would wait for one it cannot reach, and `database check`,
# which is not bound by them, would find nothing wrong. So the address has to be in the networks of the clients or in a drop-in of the
# administrator. A name that cannot be looked up is left to `database check`.
check_reach() {
  host_of "$address"
  case $host in '' | localhost | 127.* | ::1) return 0 ;; esac
  allowed=$(for f in "$DROPINS"/*.conf; do
    [ ! -f "$f" ] || { [ "$airgap" != keep ] && [ "$f" = "$DROPINS/airgap.conf" ]; } || sed -n 's/^[[:space:]]*IPAddressAllow[[:space:]]*=//p' "$f"
  done | tr '\n' ' ')
  case $airgap in
    yes) allowed="$allowed localhost $ranges" ;;
    keep) grep -q '^IPAddressDeny=any' "$DROPINS/airgap.conf" || return 0 ;;
    *) return 0 ;;
  esac
  case $host in
    *:* | *[!0-9.]*) ips=$(getent ahosts "$host" 2>/dev/null | awk '{ print $1 }' | sort -u | tr '\n' ' ' || true) ;;
    *) ips=$host ;;
  esac
  [ -n "$ips" ] || return 0
  if lan_check covers "$allowed" "$ips"; then return 0; fi
  text="the rules for a server without internet keep the app from its database ($ips). Allow it with a file of your own:
    sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
    printf '[Service]\\nIPAddressAllow=${ips%% *}\\n' | sudo tee /etc/systemd/system/itemlogistics.service.d/database.conf"
  # An app that runs with these rules already knows better, so there it is only a word; new ones could cut it off
  if [ -n "$installed" ] && [ "$airgap" = keep ]; then say "$text"; else refuse "$text
  Then run this again."; fi
}

# The password of a database that a new file will name. Only through a socket PostgreSQL knows the account by its name; at an address,
# also that of this computer, Debian and Ubuntu let it ask for a password.
ask_password() {
  if [ "$address" = "$postgres" ] && [ -n "$host" ] && [ -z "$password" ] && [ ! -e "$ENV_FILE" ] && [ "$interactive" = yes ]; then
    trap 'stty echo; echo; exit 130' HUP INT TERM
    stty -echo
    printf 'Password of the database account (it is not shown; Enter for none): '
    IFS= read -r password || password=
    stty echo
    echo
    trap - HUP INT TERM
  fi
  case $password in *[[:cntrl:]]*) refuse "the password of the database has a control character in it" ;; esac
}

# What was made by root, as sudo cp or sudo sqlite3 does, the app could not write. An empty file goes: the start makes a new one.
take_sqlite() {
  { [ -z "$installed" ] && [ -z "$address" ]; } || return 0
  if [ "$empty" = yes ] && [ ! -s "$DATA/inventory.db" ]; then
    rm -f "$DATA/inventory.db" "$DATA/inventory.db-wal" "$DATA/inventory.db-shm" "$DATA/inventory.db-journal"
  fi
  for f in inventory.db inventory.db-wal inventory.db-shm inventory.db-journal; do
    # Never a file that has a second name somewhere else
    [ ! -e "$DATA/$f" ] || find "$DATA/$f" -maxdepth 0 -type f -links 1 -exec chown -h "$NAME:$NAME" {} \;
  done
}

# Writes database.env, for root alone, and asks the release in $target whether the app can work with that database, as the service user
# and with the address and the password from systemd, as `sudo itemlogistics-server database check` does. When it cannot, the file goes
# again and nothing was started. In quotes systemd takes a \ before each of the four letters below for the letter itself.
use_postgres() {
  { [ -z "$installed" ] && [ -n "$address" ]; } || return 0
  wrote=no
  if [ ! -e "$ENV_FILE" ]; then
    wrote=yes
    mkdir -p "${ENV_FILE%/*}"
    (
      umask 077
      {
        echo "# The database of ItemLogistics (docs/database.md). Only root can read this file, as a password can be in it."
        echo "ITEMLOGISTICS_DATABASE=$address"
        [ -z "$password" ] || printf 'ITEMLOGISTICS_DATABASE_PASSWORD="%s"\n' "$(printf '%s' "$password" | sed 's/[\\"$`]/\\&/g')"
      } >"$ENV_FILE"
    ) || { rm -f "$ENV_FILE"; fail "could not write $ENV_FILE"; }
    chown root:root "$ENV_FILE"
  fi
  if said=$(systemd-run --quiet --collect --wait --pipe --uid="$NAME" --gid="$NAME" -p "EnvironmentFile=$ENV_FILE" \
    -p "Environment=ITEMLOGISTICS_DATA=$DATA" -p UMask=0027 \
    -p "UnsetEnvironment=NODE_OPTIONS NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED NODE_USE_SYSTEM_CA NODE_DEBUG" \
    -- "$target/node/node" --disable-sigusr1 --use-system-ca "$target/node/server.mjs" database check 2>&1 </dev/null); then
    say "the app can work with the database of $ENV_FILE"
    return 0
  fi
  why=$(printf '%s\n' "$said" | sed -nE 's/.*"reason":"(([^"\\]|\\.)*)".*/\1/p' | tail -n 1)
  [ -n "$why" ] || why=$(printf '%s\n' "$said" | tail -n 1)
  again="correct $ENV_FILE and run this again"
  if [ "$wrote" = yes ]; then
    rm -f "$ENV_FILE"
    rmdir "${ENV_FILE%/*}" 2>/dev/null || true
    again="$ENV_FILE was taken away again. Put it right and run this again"
    [ -z "$host" ] || [ -n "$password" ] || again="$again, with the password at a terminal or with --postgres-password-file if it needs one"
  fi
  fail "the app was not started, as it cannot work with the database: $why.
  $again; docs/database.md at $DOCS has a list of messages."
}
