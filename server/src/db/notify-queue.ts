// The queue of notifications in the database (#65 step 6): the SQL of the producers' insert, the
// fan-out, the claims and results of the sender, the target states and the pause in NodeState, retention and the
// status. Each function runs on the caller's connection; those that write run inside the caller's BEGIN IMMEDIATE
// (db.ts withImmediate), so a fan-out moves its deliveries and the mark together, and a result is written only
// where its claim still holds (ClaimToken). What goes where and how it reads is the sender's (src/notify), which hands
// the fan-out its plan as a function: src/db imports only node: modules and its own files.
import { randomBytes } from 'node:crypto';
import { EXPANDED_TO } from './notify-data.ts';
import { all, get, hasTable, insert, insertMany, int, run, scalar, type Db } from './db.ts';
import { PostgresError } from './postgres/errors.ts';

/** NodeState: "1" while an operator has paused the sender (server.mjs notify pause). */
export const PAUSED = 'notify.paused';
/** NodeState: the state of each target as JSON, {"<channel>:<target>": TargetState}. */
export const TARGETS = 'notify.targets';

/** mail: the anchor of mails planned with it (#13); the fan-out makes nothing of it. */
export type Kind = 'notice' | 'event' | 'mail';
export type DeliveryState = 'pending' | 'sending' | 'sent' | 'failed' | 'dropped';

/** 32 random lower-case hex digits: a delivery's Key (X-ItemLogistics-Delivery) or a claim's token. */
export const newKey = (): string => randomBytes(16).toString('hex');

/** Whether the database has the queue. */
export const hasQueue = (db: Db): boolean =>
    ['Notifications', 'NotificationDeliveries', 'NodeState', 'AppSettings', 'WebhookEndpoints'].every((t) => hasTable(db, t));

/** A producer's insert, inside the caller's transaction (a sign-in's start, later Node's stock changes); its id. */
export function enqueue(db: Db, kind: Kind, name: string, payloadText: string, now: number): number {
    return insert(db, 'INSERT INTO Notifications (Kind, Name, Payload, CreatedAt) VALUES (?, ?, ?, ?)', kind, name, payloadText, int(now));
}
/** The same for all messages of a change, in their order. */
export const enqueueMany = (db: Db, messages: readonly (readonly [kind: Kind, name: string, payloadText: string])[], now: number): void =>
    insertMany(db, 'Notifications', ['Kind', 'Name', 'Payload', 'CreatedAt'], messages.map((message) => [...message, int(now)]));

/** A row of NodeState. */
export const fact = (db: Db, key: string): string | undefined => scalar(db, 'SELECT Value FROM NodeState WHERE Key = ?', key) as string | undefined;
export function setFact(db: Db, key: string, value: string): void {
    run(db, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value', key, value);
}

/** The mark as a number; a missing or unreadable one counts as 0. */
export function markOf(db: Db): number {
    const value = Number(fact(db, EXPANDED_TO));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export const isPaused = (db: Db): boolean => fact(db, PAUSED) === '1';
/** Sets or clears the pause; whether it changed anything. */
export function setPaused(db: Db, paused: boolean): boolean {
    if (isPaused(db) === paused) return false;
    if (paused) setFact(db, PAUSED, '1');
    else run(db, 'DELETE FROM NodeState WHERE Key = ?', PAUSED);
    return true;
}

/** What an idle tick reads, without a transaction: the mark, the newest notification, the pause, whether rows are open. */
export interface Glance {
    readonly mark: number;
    readonly top: number;
    readonly paused: boolean;
    readonly open: boolean;
}

export function glance(db: Db): Glance {
    const row = get(db, `SELECT (SELECT Value FROM NodeState WHERE Key = ?) AS mark, (SELECT max(Id) FROM Notifications) AS top,
        (SELECT Value FROM NodeState WHERE Key = ?) AS paused,
        EXISTS (SELECT 1 FROM NotificationDeliveries WHERE State IN ('pending', 'sending')) AS open`, EXPANDED_TO, PAUSED)!;
    const mark = Number(row['mark']);
    return { mark: Number.isSafeInteger(mark) && mark > 0 ? mark : 0, top: Number(row['top'] ?? 0), paused: row['paused'] === '1', open: row['open'] === 1 };
}

export interface NotificationRow {
    readonly Id: number;
    readonly Kind: string;
    readonly Name: string;
    readonly Payload: string;
    readonly CreatedAt: number;
}

/** A delivery the plan asks for. */
export interface Planned {
    readonly channel: string;
    readonly target: string;
    readonly body: string | null;
    readonly notAfter: number;
}

/** The plan of one notification: its deliveries, or why it gets none (counted, never logged with its content). */
export type Plan = { readonly deliveries: readonly Planned[] } | { readonly skipped: string };

export interface FanOut {
    readonly read: number;
    readonly inserted: number;
    /** Counts per reason: notifications skipped ('too-old', ...) and deliveries written as dropped ('overflow'). */
    readonly dropped: ReadonlyMap<string, number>;
    /** Ids of rows the plan could not read (it threw), with the reason. */
    readonly bad: readonly { readonly id: number; readonly why: string }[];
}

const INSERT_DELIVERY = `INSERT INTO NotificationDeliveries
    (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, CreatedAt, DoneAt, LastResult)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`;

/**
 * Fans out up to `limit` notifications above the mark into deliveries and moves the mark past the last one read, in
 * the caller's transaction. A target with `cap` open deliveries gets new ones as dropped ('overflow').
 */
export function fanOut(db: Db, now: number, plan: (row: NotificationRow) => Plan, limit: number, cap: number): FanOut {
    // A CreatedAt that is no integer within JavaScript's safe range reads as null, so the row is a bad row, not an error
    // that stops the fan-out (and the mark) for good.
    const rows = all(db, `SELECT Id, Kind, Name, Payload,
            CASE WHEN CreatedAt BETWEEN -9007199254740991 AND 9007199254740991 AND CreatedAt = CAST(CreatedAt AS BIGINT) THEN CreatedAt END AS CreatedAt
        FROM Notifications WHERE Id > ? ORDER BY Id LIMIT ?`, int(markOf(db)), int(limit)) as unknown as NotificationRow[];
    const dropped = new Map<string, number>();
    const bad: { id: number; why: string }[] = [];
    if (rows.length === 0) return { read: 0, inserted: 0, dropped, bad };
    // The open deliveries of a target, counted up to the cap through the index, once per target the batch touches
    const open = new Map<string, number>();
    const openOf = db.prepare(`SELECT count(*) AS n FROM (SELECT 1 FROM NotificationDeliveries
        WHERE State IN ('pending', 'sending') AND Channel = ? AND Target = ? LIMIT ? /* any order */) AS o`);
    const opened = (channel: string, target: string, key: string): number => {
        if (!open.has(key)) open.set(key, Number(openOf.get(channel, target, int(cap))!['n']));
        return open.get(key)!;
    };
    const count = (reason: string): void => void dropped.set(reason, (dropped.get(reason) ?? 0) + 1);
    const insert = db.prepare(INSERT_DELIVERY);
    let inserted = 0;
    for (const row of rows) {
        let planned: Plan;
        try {
            if (!Number.isSafeInteger(row.CreatedAt)) throw new Error('CreatedAt is no integer');
            if (typeof row.Kind !== 'string' || typeof row.Name !== 'string') throw new Error('Kind or Name is no text');
            planned = plan(row);
        } catch (error) {
            // The settings plan reads: an error of the database is no fault of the row, and with PostgreSQL nothing more could be saved
            if (error instanceof PostgresError) throw error;
            bad.push({ id: row.Id, why: error instanceof Error ? error.message : String(error) });
            continue;
        }
        if ('skipped' in planned) {
            count(planned.skipped);
            continue;
        }
        for (const d of planned.deliveries) {
            const key = JSON.stringify([d.channel, d.target]);
            const full = opened(d.channel, d.target, key) >= cap;
            const changes = Number(insert.run(int(row.Id), newKey(), d.channel, d.target, full ? null : d.body, full ? 'dropped' : 'pending',
                int(now), int(d.notAfter), int(row.CreatedAt), full ? int(now) : null, full ? 'overflow' : null).changes);
            if (changes === 0) continue; // fanned out before (the unique index): nothing new
            inserted += 1;
            if (full) count('overflow');
            else open.set(key, (open.get(key) ?? 0) + 1);
        }
    }
    setFact(db, EXPANDED_TO, String(rows[rows.length - 1]!.Id));
    return { read: rows.length, inserted, dropped, bad };
}

/** A delivery as the sender claims it, with the Name of its notification (null once retention deleted that). */
export interface Delivery {
    readonly Id: number;
    readonly NotificationId: number;
    readonly Key: string;
    readonly Channel: string;
    readonly Target: string;
    /** Mail only: a user the mail is for; null for an address of the settings. */
    readonly Recipient: number | null;
    readonly Body: string | null;
    readonly State: DeliveryState;
    readonly Attempts: number;
    readonly NextAt: number;
    readonly NotAfter: number;
    readonly CreatedAt: number;
    readonly LeaseUntil: number | null;
    readonly Name: string | null;
}

/** Times of a claim: a NextAt or LeaseUntil further ahead than these counts as now (the clock rule). */
export interface Window {
    readonly now: number;
    readonly nextMaxMs: number;
    readonly leaseMaxMs: number;
}

// A sending row whose lease still holds; anything else marked sending is a send that was cut (crash, stop, restore).
// Unqualified, as Notifications has neither column.
const LIVE = 'LeaseUntil IS NOT NULL AND LeaseUntil >= :now AND LeaseUntil <= :now + :leaseMax';
const STALE = `(State = 'sending' AND NOT (${LIVE}))`;
// node:sqlite refuses a named parameter the statement does not use: the lease times, and the NextAt time where it is used.
const lease = (w: Pick<Window, 'now' | 'leaseMaxMs'>) => ({ now: int(w.now), leaseMax: int(w.leaseMaxMs) });
const MAIL_BODY = "Body = CASE WHEN Channel = 'mail' THEN NULL ELSE Body END";

/**
 * A sending row whose lease ran out after more than `maxAttempts` claims is failed ('crashed'): a row that stops the
 * sender each time ends, and a row whose 5th attempt was cut (a stop, an update) is still sent once more. The rows
 * failed; with `write` false only whether there are any (a list of one at most), nothing is changed.
 */
export function crashed(db: Db, w: Window, maxAttempts: number, write: boolean): { Id: number; Channel: string; Target: string; Attempts: number }[] {
    const where = `WHERE ${STALE} AND Attempts > :max`;
    const statement = write
        ? db.prepare(`UPDATE NotificationDeliveries SET State = 'failed', LastResult = 'crashed', DoneAt = :now, ClaimToken = NULL,
            LeaseUntil = NULL, ${MAIL_BODY} ${where} RETURNING Id, Channel, Target, Attempts`)
        : db.prepare(`SELECT Id, Channel, Target, Attempts FROM NotificationDeliveries ${where} LIMIT 1 -- any order`);
    return statement.all({ ...lease(w), max: int(maxAttempts) }) as { Id: number; Channel: string; Target: string; Attempts: number }[];
}

/** The open deliveries (pending or sending). */
export const openCount = (db: Db): number => Number(scalar(db, "SELECT count(*) FROM NotificationDeliveries WHERE State IN ('pending', 'sending')"));

/** Opens a target again (a test send got through): whether it was down or paused. */
export function targetUp(db: Db, key: string): boolean {
    const targets = readTargets(db);
    if (targets[key] === undefined) return false;
    delete targets[key];
    writeTargets(db, targets);
    return true;
}

/**
 * Opens the mail server again (settings saved, or a test mail got through). If it was down or paused, the waiting mails
 * go at once instead of at the time it was to be tried again; with the server up nothing is touched, so repeated test
 * mails do not use up the attempts of an address that is refused for a while.
 */
export function mailUp(db: Db, now: number): boolean {
    if (!targetUp(db, MAIL_TARGET)) return false;
    run(db, "UPDATE NotificationDeliveries SET NextAt = ? WHERE Channel = 'mail' AND State = 'pending'", int(now));
    return true;
}

/**
 * Opens a webhook endpoint again after it was changed. With a new address or secret (moved), or when it was down, its
 * waiting messages go at once and in their order, also those that wait for a retry: an answer such as 503 only moves the
 * row, not the target. Attempts and the maximum age stay.
 */
export function webhookUp(db: Db, id: number, now: number, moved: boolean): void {
    if (targetUp(db, `webhook:${id}`) || moved)
        run(db, "UPDATE NotificationDeliveries SET NextAt = ? WHERE Channel = 'webhook' AND Target = ? AND State = 'pending'", int(now), String(id));
}

const COLUMNS = `d.Id, d.NotificationId, d.Key, d.Channel, d.Target, d.Recipient, d.Body, d.State, d.Attempts, d.NextAt, d.NotAfter,
    d.CreatedAt, d.LeaseUntil, n.Name FROM NotificationDeliveries d LEFT JOIN Notifications n ON n.Id = d.NotificationId`;
const ONE = 'AND d.Channel = :channel AND d.Target = :target ORDER BY d.Id LIMIT 1';

/**
 * The oldest due row of one target: a pending row whose NextAt has come (or is further ahead than it can be), or a
 * sending row whose lease ran out, whichever is older. Each starts with one seek in the index on (State, Channel,
 * Target, Id) and walks the target's rows of that state in Id order until one is due: the rows ahead of it that wait
 * for a later NextAt (retries) are read too, so the cost grows with them.
 */
export function dueRow(db: Db, w: Window, channel: string, target: string): Delivery | undefined {
    const pending = db.prepare(`SELECT ${COLUMNS} WHERE d.State = 'pending' AND (d.NextAt <= :now OR d.NextAt > :now + :nextMax) ${ONE}`)
        .get({ now: int(w.now), nextMax: int(w.nextMaxMs), channel, target }) as Delivery | undefined;
    const stale = db.prepare(`SELECT ${COLUMNS} WHERE ${STALE} ${ONE}`)
        .get({ ...lease(w), channel, target }) as Delivery | undefined;
    return stale === undefined || (pending !== undefined && pending.Id < stale.Id) ? pending : stale;
}

/**
 * The oldest due row of each target that has none in flight, oldest first. The targets with pending rows are found
 * one seek each in the index; dueRow then reads each target's rows up to its first due one (above).
 */
export function dueRows(db: Db, w: Window): Delivery[] {
    // The next target in the same channel, else the first of the next channel: each a seek on the index's columns
    const PENDING = "Channel, Target FROM NotificationDeliveries WHERE State = 'pending'";
    const sameChannel = db.prepare(`SELECT ${PENDING} AND Channel = ? AND Target > ? ORDER BY Target LIMIT 1`);
    const nextChannel = db.prepare(`SELECT ${PENDING} AND Channel > ? ORDER BY Channel, Target LIMIT 1`);
    const targets = new Map<string, [string, string]>();
    const add = (r: Record<string, unknown>): void => void targets.set(JSON.stringify([r['Channel'], r['Target']]), [String(r['Channel']), String(r['Target'])]);
    const first = db.prepare(`SELECT ${PENDING} ORDER BY Channel, Target LIMIT 1`);
    for (let r = first.get(); r !== undefined; r = sameChannel.get(r['Channel'] as string, r['Target'] as string) ?? nextChannel.get(r['Channel'] as string)) add(r);
    const sending = db.prepare(`SELECT DISTINCT Channel, Target, ${LIVE} AS live FROM NotificationDeliveries WHERE State = 'sending' -- any order`).all(lease(w));
    for (const r of sending) if (r['live'] === 0) add(r);
    for (const r of sending) if (r['live'] === 1) targets.delete(JSON.stringify([r['Channel'], r['Target']]));
    return [...targets.values()].map(([channel, target]) => dueRow(db, w, channel, target))
        .filter((d): d is Delivery => d !== undefined).sort((a, b) => a.Id - b.Id);
}

/** Claims a row for a send: sending, one attempt more, a new token, the lease. */
export function claim(db: Db, id: number, token: string, leaseUntil: number): boolean {
    return run(db, `UPDATE NotificationDeliveries SET State = 'sending', Attempts = Attempts + 1, ClaimToken = ?, LeaseUntil = ?
        WHERE Id = ? AND State IN ('pending', 'sending')`, token, int(leaseUntil), int(id)) === 1;
}

/** Drops an open row for a reason found at send time ('endpoint-gone', 'module-off', 'not-configured'). */
export function dropRow(db: Db, id: number, reason: string, now: number): boolean {
    return run(db, `UPDATE NotificationDeliveries SET State = 'dropped', LastResult = ?, DoneAt = ?, ClaimToken = NULL,
        LeaseUntil = NULL, ${MAIL_BODY} WHERE Id = ? AND State IN ('pending', 'sending')`, reason, int(now), int(id)) === 1;
}

/**
 * Drops up to `limit` due rows of one target (dueRow's rows, oldest first) for a reason found at send time that holds
 * for all of them ('module-off', 'not-configured', 'endpoint-gone', 'unknown-channel'); the rows dropped. A row past
 * its NotAfter is left to the head loop of the sender, which drops it as 'expired'.
 */
export function dropDue(db: Db, w: Window, channel: string, target: string, reason: string, limit: number): number {
    return Number(db.prepare(`UPDATE NotificationDeliveries SET State = 'dropped', LastResult = :reason, DoneAt = :now, ClaimToken = NULL,
        LeaseUntil = NULL, ${MAIL_BODY} WHERE Id IN (SELECT Id FROM NotificationDeliveries WHERE State IN ('pending', 'sending')
            AND Channel = :channel AND Target = :target AND NotAfter > :now AND ((State = 'pending' AND (NextAt <= :now OR NextAt > :now + :nextMax)) OR ${STALE})
            ORDER BY Id LIMIT :limit)`)
        .run({ ...lease(w), nextMax: int(w.nextMaxMs), channel, target, reason, limit: int(limit) }).changes);
}

/**
 * Drops the open rows of one target, due or not, for a reason that ends the target ('endpoint-gone' when an endpoint is
 * deleted or switched off); the rows dropped. A row being sent (its lease holds) is left to the sender: it writes the result of that
 * send, and drops the row for the same reason when it is to be sent again.
 */
export function dropTarget(db: Db, w: Pick<Window, 'now' | 'leaseMaxMs'>, channel: string, target: string, reason: string): number {
    return Number(db.prepare(`UPDATE NotificationDeliveries SET State = 'dropped', LastResult = :reason, DoneAt = :now, ClaimToken = NULL,
        LeaseUntil = NULL, ${MAIL_BODY} WHERE Channel = :channel AND Target = :target AND (State = 'pending' OR ${STALE})`)
        .run({ ...lease(w), channel, target, reason }).changes);
}

/** The result of a send, kept in memory until it is written. */
export interface Result {
    readonly id: number;
    readonly token: string;
    readonly state: 'pending' | 'sent' | 'failed';
    /** -1 gives the attempt back (the target could not be reached, or paused). */
    readonly attempts: 0 | -1;
    readonly nextAt: number;
    readonly lastResult: string;
    readonly at: number;
}

/** Writes a result where the claim still holds; false when the lease was lost (reclaimed, or the data was restored). */
export function finish(db: Db, r: Result): boolean {
    const done = r.state !== 'pending';
    return run(db, `UPDATE NotificationDeliveries SET State = ?, Attempts = CASE WHEN Attempts + ? > 0 THEN Attempts + ? ELSE 0 END, NextAt = ?, LastResult = ?, DoneAt = ?,
        ClaimToken = NULL, LeaseUntil = NULL${done ? `, ${MAIL_BODY}` : ''} WHERE Id = ? AND ClaimToken = ?`,
    r.state, int(r.attempts), int(r.attempts), int(r.nextAt), r.lastResult, done ? int(r.at) : null, int(r.id), r.token) === 1;
}

/**
 * WebhookEndpoints.LastStatus and LastSentAt after an attempt (the status as text, or "error"), in EF's formats; false
 * when the endpoint is gone (deleted while it was being sent to).
 */
export function webhookStatus(db: Db, endpointId: number, status: string, sentAt: string): boolean {
    return run(db, 'UPDATE WebhookEndpoints SET LastStatus = ?, LastSentAt = ? WHERE Id = ?', status, sentAt, int(endpointId)) === 1;
}

/** The one target of every mail, whatever its recipient: the mail server. */
export const MAIL_TARGET = 'mail:server';
/**
 * The key of a target in the target states and in `notify status`: channel and target, but all mail is one target, so
 * no address is stored there or printed, and a wrong password is tried once, not once per recipient.
 */
export const targetKey = (channel: string, target: string): string => (channel === 'mail' ? MAIL_TARGET : `${channel}:${target}`);
// targetKey in SQL
const TARGET_KEY = `CASE WHEN Channel = 'mail' THEN '${MAIL_TARGET}' ELSE Channel || ':' || Target END`;

/** The targets (keys as targetKey) with a live claim: the mail server is busy while any address is. */
export function liveTargets(db: Db, w: Window): Set<string> {
    return new Set(db.prepare(`SELECT DISTINCT ${TARGET_KEY} AS target FROM NotificationDeliveries WHERE State = 'sending' AND ${LIVE} -- any order`)
        .all(lease(w)).map((r) => String(r['target'])));
}

export interface TargetState {
    readonly state: 'up' | 'down' | 'paused';
    readonly reason: string;
    readonly since: number;
    readonly retryAt: number;
    readonly step: number;
    readonly fingerprint: string | null;
}

/** The target states; a value or an entry that is not what this release writes counts as none (the target up). */
export function readTargets(db: Db): Record<string, TargetState> {
    try {
        const value: unknown = JSON.parse(fact(db, TARGETS) ?? '{}');
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
        const known = (s: Partial<TargetState> | null): s is TargetState => typeof s === 'object' && s !== null
            && ['up', 'down', 'paused'].includes(s.state as string) && typeof s.reason === 'string' && Number.isSafeInteger(s.since)
            && Number.isSafeInteger(s.retryAt) && Number.isSafeInteger(s.step) && s.step! >= 0
            && (s.fingerprint === undefined || s.fingerprint === null || typeof s.fingerprint === 'string');
        return Object.fromEntries(Object.entries(value as Record<string, Partial<TargetState> | null>).filter((e): e is [string, TargetState] => known(e[1]))
            .map(([key, s]) => [key, { state: s.state, reason: s.reason, since: s.since, retryAt: s.retryAt, step: s.step, fingerprint: s.fingerprint ?? null }]));
    } catch {
        return {};
    }
}

export function writeTargets(db: Db, targets: Record<string, TargetState>): void {
    setFact(db, TARGETS, JSON.stringify(targets));
}

/**
 * Retention: one batch of done deliveries and of notifications fanned out and old enough; the rows deleted. Each
 * delete is one range of an index, bounded by `batch`: failed and dropped deliveries by DoneAt below their cut, then
 * sent ones by DoneAt below theirs (that range also passes the failed and dropped rows younger than their cut, as no
 * index has State and DoneAt together, and the tables stay as they are); notifications by CreatedAt below the cut, then
 * the rare ones whose CreatedAt is a text (a bad row, only in a SQLite file, never older than the cut), which sorts above every number.
 * The oldest go first, those of the same time by their Id.
 */
export function cleanUpBatch(db: Db, cuts: { sent: number; failed: number; notifications: number }, batch: number): number {
    const deliveries = (where: string, cut: number, limit: number): number => limit <= 0 ? 0 : run(db, `DELETE FROM NotificationDeliveries
        WHERE Id IN (SELECT Id FROM NotificationDeliveries INDEXED BY "IX_NotificationDeliveries_DoneAt" WHERE DoneAt < ? AND ${where} ORDER BY DoneAt, Id LIMIT ?)`,
    int(cut), int(limit));
    const failed = deliveries("State IN ('failed', 'dropped')", cuts.failed, batch);
    const sent = deliveries("State = 'sent'", cuts.sent, batch - failed);
    const mark = int(markOf(db));
    const notifications = (where: string, limit: number, ...values: bigint[]): number => limit <= 0 ? 0 : run(db, `DELETE FROM Notifications
        WHERE Id IN (SELECT Id FROM Notifications INDEXED BY "IX_Notifications_CreatedAt" WHERE ${where} AND Id <= ? ORDER BY CreatedAt, Id LIMIT ?)`, ...values, mark, int(limit));
    const old = notifications('CreatedAt < ?', batch, int(cuts.notifications));
    const bad = notifications('CreatedAt > 9007199254740991', batch - old);
    return failed + sent + old + bad;
}

export interface TargetStatus {
    readonly state: string;
    readonly reason: string | null;
    readonly since: number | null;
    readonly open: number;
    readonly failed24h: number;
}

export interface QueueStatus {
    readonly paused: boolean;
    readonly mark: number;
    readonly waiting: number;
    readonly targets: Record<string, TargetStatus>;
    readonly oldestOpen: { readonly id: number; readonly target: string; readonly createdAt: number } | null;
}

/** What `server.mjs notify status` prints. */
export function queueStatus(db: Db, now: number): QueueStatus {
    const states = readTargets(db);
    const targets: Record<string, TargetStatus> = {};
    const of = (key: string): TargetStatus => targets[key] ?? { state: states[key]?.state ?? 'up', reason: states[key]?.reason ?? null,
        since: states[key]?.since ?? null, open: 0, failed24h: 0 };
    for (const key of Object.keys(states)) targets[key] = of(key);
    for (const r of all(db, `SELECT ${TARGET_KEY} AS target, sum(CASE WHEN State IN ('pending', 'sending') THEN 1 ELSE 0 END) AS open,
            sum(CASE WHEN State = 'failed' AND DoneAt >= ? THEN 1 ELSE 0 END) AS failed FROM NotificationDeliveries
            WHERE State IN ('pending', 'sending') OR (State = 'failed' AND DoneAt >= ?) GROUP BY 1 -- any order`, int(now - 86_400_000), int(now - 86_400_000))) {
        const key = String(r['target']);
        targets[key] = { ...of(key), open: Number(r['open']), failed24h: Number(r['failed']) };
    }
    const oldest = get(db, `SELECT Id, ${TARGET_KEY} AS target, CreatedAt FROM NotificationDeliveries
        WHERE State IN ('pending', 'sending') ORDER BY CreatedAt, Id LIMIT 1`);
    const mark = markOf(db);
    return {
        paused: isPaused(db), mark, waiting: Number(scalar(db, 'SELECT count(*) FROM Notifications WHERE Id > ?', int(mark))), targets,
        oldestOpen: oldest === undefined ? null : { id: Number(oldest['Id']), target: String(oldest['target']), createdAt: Number(oldest['CreatedAt']) },
    };
}
