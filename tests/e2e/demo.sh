#!/usr/bin/env bash
# demo.sh <worktree> <port>: fresh start, test admin, demo data (50 items, loans, kits, jobs, ...).
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
# The demo data goes into a SQLite file; with DB=postgres the start after it reads that file into the app's database of its own (app.sh)
DB='' "$H/app.sh" start "$1" "$2" fresh | tail -1
DB='' node -e "import('$H/lib.mjs').then(async m=>{const{browser}=await m.open($2);await browser.close()})"
"$H/app.sh" stop "$2"
python3 "$H/seed.py" "$H/.data/$2/inventory-dev.db"
"$H/app.sh" start "$1" "$2" | tail -1
