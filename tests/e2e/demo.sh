#!/usr/bin/env bash
# demo.sh <worktree> <port>: fresh start, test admin, demo data (50 items, loans, kits, jobs, ...).
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
"$H/app.sh" start "$1" "$2" fresh | tail -1
node -e "import('$H/lib.mjs').then(async m=>{const{browser}=await m.open($2);await browser.close()})"
"$H/app.sh" stop "$2"
python3 "$H/seed.py" "$H/.data/$2/inventory-dev.db"
"$H/app.sh" start "$1" "$2" | tail -1
