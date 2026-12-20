#!/usr/bin/env bash
# demo.sh <worktree> <port>: fresh start, test admin, demo data (50 items, loans, kits, jobs, ...), no usage pop-up
# (builds before #65 step 7a; from 7a on the database already has the flag).
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
"$H/app.sh" start "$1" "$2" fresh | tail -1
node -e "import('$H/lib.mjs').then(async m=>{const{browser}=await m.open($2);await browser.close()})"
"$H/app.sh" stop "$2"
python3 "$H/seed.py" "$H/.data/$2/inventory-dev.db"
python3 -c "import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);d.execute(\"INSERT INTO AppSettings(Key,Value,UpdatedAt) SELECT 'usage.prompt.resolved','true','2026-01-01 00:00:00' WHERE NOT EXISTS (SELECT 1 FROM AppSettings WHERE Key='usage.prompt.resolved')\");d.commit()" "$H/.data/$2/inventory-dev.db"
"$H/app.sh" start "$1" "$2" | tail -1
