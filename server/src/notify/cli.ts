// `node server.mjs notify status|pause|resume --db <absolute database file>` (#65 step 6): the state of the
// notification sender, and its brake. pause sets NodeState notify.paused: the running sender stops sending at its next
// tick (within a second) and rows wait, until resume or their maximum age. Both are in the audit history. status prints one JSON document: the pause,
// the mark and the notifications above it, per target {state, reason, since, open, failed24h}, and the oldest open
// delivery. Like migrate it runs as the user that owns the data folder (runuser -u <service user> -- ...), never as
// root, which would leave root-owned -wal and -shm files the service cannot open.
// Without --db it is the PostgreSQL database that ITEMLOGISTICS_DATABASE names (#50): `sudo itemlogistics-server notify pause`.
// Exit codes: 0 done, 1 the database cannot be used (no file, not reached, no queue tables, locked), 2 wrong use.
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { recordEvent } from '../audit/events.ts';
import { audited } from '../audit/record.ts';
import { CLI } from '../audit/who.ts';
import { hasQueue, queueStatus, setPaused } from '../db/notify-queue.ts';
import { withImmediate, type Db } from '../db/db.ts';
import { commandPlace, notOfTheApp, rootRefused } from '../db/command-rules.ts';
import { openDb } from '../db/open.ts';
import { DATABASE, PlaceError, takePassword, type Place } from '../db/place.ts';
import { Postgres } from '../db/postgres/client.ts';
import { errorText } from '../log.ts';

const USAGE = 'usage: node server.mjs notify status|pause|resume --db <absolute database file>\n'
    + `       node server.mjs notify status|pause|resume   (the PostgreSQL database that ${DATABASE} names)`;
const COMMANDS = ['status', 'pause', 'resume'] as const;

export interface CliIo {
    out(text: string): void;
    err(text: string): void;
    now(): number;
    uid(): number;
}

const processIo: CliIo = {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    now: Date.now,
    uid: () => process.getuid?.() ?? -1,
};

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/** Runs `notify ...`; the exit code. */
export function notifyCommand(args: readonly string[], io: CliIo = processIo, env: Record<string, string | undefined> = process.env): number {
    const command = COMMANDS.find((c) => c === args[0]), file = args[2];
    let place: Place | null = null;
    try {
        if (command !== undefined && (args.length === 1 || args.length === 3 && args[1] === '--db' && isAbsolute(file!))) place = commandPlace(file, env);
    } catch (error) {
        if (!(error instanceof PlaceError)) throw error;
        io.err(`notify: ${error.message}\n`);
        return 2;
    }
    if (place === null) {
        io.err(`${USAGE}\n`);
        return 2;
    }
    if (place.kind === 'sqlite') {
        const other = notOfTheApp(place.file, env);
        if (other !== null) io.err(`notify: ${other}\n`);
        if (!existsSync(place.file) || !statSync(place.file).isFile()) {
            io.err(`notify: ${place.file} is not a database file\n`);
            return 1;
        }
    }
    const root = rootRefused(io.uid(), place, env);
    if (root !== null) {
        io.err(`notify: ${root}\n`);
        return 2;
    }
    const server = place.kind === 'postgres' ? new Postgres(place, takePassword(env)) : null;
    let db: Db | undefined;
    try {
        db = server === null ? openDb(place, { timeoutMs: 2_000 }) : server.open({ timeoutMs: 2_000 });
        if (!hasQueue(db)) {
            io.err('notify: the database has no notification tables (server.mjs migrate brings it up to date)\n');
            return 1;
        }
        const open = db;
        if (command === 'status') {
            const now = io.now();
            const s = queueStatus(open, now);
            const targets = Object.fromEntries(Object.entries(s.targets).map(([k, t]) => [k, { ...t, since: iso(t.since) }]));
            const oldest = s.oldestOpen === null ? null
                : { ...s.oldestOpen, createdAt: iso(s.oldestOpen.createdAt), ageS: Math.round((now - s.oldestOpen.createdAt) / 1000) };
            io.out(`${JSON.stringify({ paused: s.paused, mark: s.mark, waiting: s.waiting, targets, oldestOpen: oldest }, null, 2)}\n`);
            return 0;
        }
        const paused = command === 'pause';
        const changed = withImmediate(open, () => audited(open, CLI, new Date(io.now()), () => {
            const other = setPaused(open, paused);
            if (other) recordEvent(open, { action: paused ? 'NotificationsPaused' : 'NotificationsResumed' });
            return other;
        }));
        io.out(`${JSON.stringify({ paused, changed })}\n`);
        return 0;
    } catch (error) {
        io.err(`notify: ${errorText(error)}\n`);
        return 1;
    } finally {
        try { db?.close(); } finally { server?.close(); }
    }
}
