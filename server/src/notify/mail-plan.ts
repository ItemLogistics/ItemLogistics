// The plan of the mails (#13): what the rows of Notifications and the clock become as ordinary deliveries of the channel
// 'mail', which the sender (sender.ts) sends, retries, expires and drops. Every 5 s (times ctx.second / 1000) a tick:
//   1. reads the first notification above NodeState mail.planned-to, the summary's mark and the settings; with nothing
//      to do that is all: no write transaction;
//   2. events: once that notification is a minute old, everything up to now becomes one mail per recipient, and the
//      mark moves, in one BEGIN IMMEDIATE. Without a mark (the first start) it is set to the newest notification;
//   3. the summary: once a slot is due (mail-summary.ts), its data is read, then its mark and mails are written together;
//   4. software and licences (#459): the messages of the day about what ends or needs a check (due-plan.ts), by ntfy and
//      webhook too. After the summary, as who has that of this morning gets no second mail.
// 2, 3 and 4 are apart, so an error in one never stops the others. An error is logged as mail-plan-failed and tried again
// at the next tick, as is a busy database, after the tries the sender makes (LOCK_WAIT_MS). No tick throws.
import { SERVER } from '../audit/who.ts';
import { MAIL_PLANNED_TO, MAIL_SUMMARY_DAY } from '../db/notify-data.ts';
import { get, int, readTogether, scalar, type Db } from '../db/db.ts';
import { fact, setFact } from '../db/notify-queue.ts';
import { openDb } from '../db/open.ts';
import { dbAccess } from '../lib/db-access.ts';
import { settingsTogether } from '../lib/settings.ts';
import { isOn } from '../modules/registry.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { isBusy } from '../signin/store.ts';
import { planSoftware, softwareStep } from './due-plan.ts';
import { readReported, reportedText, settle, walk, type Line, type MailRow, type MailStates } from './mail-lines.ts';
import { mailEvents, mailRecipients, summaryMode, type MailRecipient } from './mail-options.ts';
import { currentSlot, localTime, summaryData, summaryStep } from './mail-summary.ts';
import { eventsMail, MAX_LINES, type Rendered } from './mail-text.ts';
import { canSend, footerOf, insertMails, mailTexts, summaryPeople, writeSummary, zoneOf, type NewMail } from './mail-write.ts';
import { ERROR_LOG_S, MAX_PAYLOAD_CHARS, ms, since, TOO_OLD_S } from './rules.ts';
import { LOCK_TRY_MS, LOCK_WAIT_MS, type NotifyContext } from './sender.ts';

/** NodeState: the items reported as low on stock (mail-lines.ts Reported) as JSON. */
export const MAIL_LOW_STOCK = 'mail.low-stock';
export const PLAN_EVERY_S = 5;
/** A mail about events goes out this long after its first event, so what is booked together arrives together. */
export const COLLECT_S = 60;
/** Notifications read by one plan; the rest follows at the next tick. */
export const PLAN_BATCH = 2_000;
/** It stops earlier once their payloads have this many characters, so large ones never hold the write lock for long. */
export const PLAN_CHARS = 8 * 1024 * 1024;

/** The mark; null without one (or with one that is no number): the first start. */
function plannedTo(db: Db): number | null {
    const stored = fact(db, MAIL_PLANNED_TO);
    return stored !== undefined && /^\d{1,15}$/.test(stored) ? Number(stored) : null;
}

// The time of a row; null for one that is no whole number JavaScript holds
const CREATED_AT = 'CASE WHEN CreatedAt BETWEEN -9007199254740991 AND 9007199254740991 THEN CreatedAt END AS CreatedAt';
const READ_ROWS = `SELECT Id, Kind, Name, ${CREATED_AT}, CASE WHEN length(Payload) <= ? AND (Kind = 'notice' OR (Kind = 'event'
    AND Name IN ('item.restocked', 'item.updated'))) THEN Payload END AS Payload FROM Notifications WHERE Id > ? ORDER BY Id LIMIT ?`;

function readRows(db: Db, mark: number): MailRow[] {
    const rows: MailRow[] = [];
    let chars = 0;
    for (const row of db.prepare(READ_ROWS).iterate(int(MAX_PAYLOAD_CHARS), int(mark), int(PLAN_BATCH)) as Iterable<unknown> as Iterable<MailRow>) {
        rows.push(row);
        if ((chars += row.Payload?.length ?? 0) >= PLAN_CHARS) break;
    }
    return rows;
}

export interface MailPlan {
    /** One tick now; it never throws. A tick while one is still going does nothing. */
    tick(): Promise<void>;
    stop(): void;
}

export function createMailPlan(ctx: NotifyContext, texts: Texts): MailPlan {
    const access = dbAccess(ctx.place);
    let running = false;
    let stopped = false;
    const said = new Map<string, number>(); // the errors logged within the last minute

    // Reads that belong together, on a connection that waits for a lock no longer than the sender's
    async function look<T>(body: (db: Db) => T | Promise<T>): Promise<T> {
        const db = openDb(ctx.place, { readOnly: true, timeoutMs: LOCK_TRY_MS });
        try {
            settingsTogether(db);
            readTogether(db);
            return await body(db);
        } finally {
            db.close();
        }
    }
    // The plan changes no setting
    const write = (body: (db: Db) => void): Promise<void> => access.write(SERVER, (db) => stopped ? undefined : (settingsTogether(db), body(db)), { deadlineMs: LOCK_WAIT_MS });

    /** Whether it can count as done for this tick: not when the database was busy. */
    async function step(work: () => Promise<void>): Promise<boolean> {
        try {
            if (!stopped) await work();
        } catch (error) {
            if (isBusy(error)) return false; // the sender says it when it lasts (notify-busy)
            const text = errorText(error), now = ctx.now();
            for (const [old, at] of said) if (since(at, now) >= ms(ERROR_LOG_S, ctx.second)) said.delete(old);
            if (said.has(text)) return true;
            said.set(text, now);
            ctx.log('error', 'mail-plan-failed', { event: 'mail-plan-failed', error: text });
        }
        return true;
    }

    /** Whether the first notification above the mark has waited long enough; one from the future (the clock stepped back) too. */
    const ripe = (createdAt: number | null, now: number): boolean => createdAt === null || since(createdAt, now) >= ms(COLLECT_S, ctx.second);

    function planEvents(db: Db): number[] {
        const now = ctx.now(), mark = plannedTo(db);
        if (mark === null) {
            setFact(db, MAIL_PLANNED_TO, String(scalar(db, 'SELECT coalesce(max(Id), 0) FROM Notifications')));
            return [];
        }
        const rows = readRows(db, mark);
        if (rows.length === 0 || !ripe(rows[0]!.CreatedAt, now)) return [];
        const people = canSend(db) ? mailRecipients(db) : [];
        const p = mailTexts(db, texts);

        const stored = fact(db, MAIL_LOW_STOCK);
        const low = db.prepare('SELECT 1 AS low FROM InventoryItems WHERE Id = ? AND ItemType = 0 AND MinimumQuantity > 0 AND Quantity <= MinimumQuantity');
        const stillLow = (item: number): boolean => low.get(int(item)) !== undefined;
        // Only the mails with a low stock line (their GroupKey ends in :low): another one that was sent told nobody
        const states = (id: number): MailStates => {
            const r = get(db, `SELECT count(*) AS n, coalesce(sum(CASE WHEN State = 'sent' THEN 1 ELSE 0 END), 0) AS sent, coalesce(sum(CASE WHEN State IN ('pending', 'sending') THEN 1 ELSE 0 END), 0) AS open
                FROM NotificationDeliveries WHERE NotificationId = ? AND Channel = 'mail' AND GroupKey = ?`, int(id), `events:${id}:low`)!;
            return { rows: Number(r['n']), sent: Number(r['sent']), open: Number(r['open']) };
        };
        const reported = settle(readReported(stored), stillLow, states);
        const minimum = db.prepare('SELECT MinimumQuantity AS n FROM InventoryItems WHERE Id = ?');
        const { lines, low: newlyLow, bad } = walk(rows, reported, {
            on: people.length === 0 ? null : mailEvents(db), notBefore: now - ms(TOO_OLD_S, ctx.second), t: p.t,
            minimum: (item) => {
                const r = minimum.get(int(item));
                return r === undefined ? null : Number(r['n']);
            },
        });
        if (lines.length > 0) {
            // The mails hang on the last notice read that gave lines, not on the last row: that can be the row of a summary, which has
            // mails to the same addresses already. Nor on the notice about software, whose deliveries say whether that one arrived (due-plan.ts)
            const anchor = rows.findLast((row) => row.Kind === 'notice' && row.Name !== 'software')!.Id;
            const footer = footerOf(db);
            const mails: NewMail[] = [], told = new Set<number>();
            const made = new Map<string, { readonly shown: readonly Line[]; readonly mail: Rendered }>();
            for (const to of people) {
                const kind = `${to.user !== null} ${[...to.off].sort().join()}`;
                let mine = made.get(kind);
                if (mine === undefined) {
                    const wanted = lines.filter((line) => !to.off.has(line.event));
                    mine = { shown: wanted.slice(0, MAX_LINES), mail: eventsMail(p, wanted.map((line) => line.text), to.user === null ? null : footer) };
                    made.set(kind, mine);
                }
                if (mine.shown.length === 0) continue;
                mails.push({ group: `events:${anchor}${mine.shown.some((line) => line.item !== null) ? ':low' : ''}`, to, mail: mine.mail });
                for (const line of mine.shown) if (line.item !== null && newlyLow.get(line.item) === line) told.add(line.item);
            }
            insertMails(db, anchor, mails, now, ctx.second);
            // Asked again here, as the restock of a kit reconcile has no quantity in its event, so walk() cannot see it
            for (const item of told) if (stillLow(item)) reported.set(item, anchor);
        }
        const text = reportedText(reported);
        if (text !== (stored ?? '{}')) setFact(db, MAIL_LOW_STOCK, text);
        setFact(db, MAIL_PLANNED_TO, String(rows.at(-1)!.Id));
        return bad;
    }

    interface Summary {
        readonly step: ReturnType<typeof summaryStep>;
        readonly slot: string;
        /** Who gets it: nobody while mail is off or not set up. */
        readonly people: () => MailRecipient[];
        readonly today: string;
    }
    function summaryNow(db: Db, now: number): Summary {
        const mode = summaryMode(db), zone = zoneOf(db), slot = currentSlot(mode, now, zone);
        return {
            step: summaryStep(fact(db, MAIL_SUMMARY_DAY), mode, slot), slot, today: localTime(now, zone).date,
            people: () => summaryPeople(db),
        };
    }

    async function planSummary(now: number): Promise<void> {
        const data = await look(async (db) => {
            const s = summaryNow(db, now);
            return s.step === 'due' && s.people().length > 0 ? summaryData(db, s.today, isOn(db, 'maintenance'), isOn(db, 'software')) : null;
        });
        await write((db) => {
            const s = summaryNow(db, now);
            if (s.step === 'nothing') return;
            setFact(db, MAIL_SUMMARY_DAY, s.slot);
            const people = s.step === 'due' && data !== null ? s.people() : [];
            if (people.length > 0) writeSummary(db, data!, s.slot.split(' ')[1]!, people, texts, now, ctx.second);
        });
    }

    return {
        tick: async () => {
            if (running || stopped) return;
            running = true;
            try {
                await step(async () => {
                    const due = await look((db) => {
                        const mark = plannedTo(db);
                        if (mark === null) return true;
                        const first = get(db, `SELECT ${CREATED_AT} FROM Notifications WHERE Id > ? ORDER BY Id LIMIT 1`, int(mark));
                        return first !== undefined && ripe(first['CreatedAt'] as number | null, ctx.now());
                    });
                    if (!due) return;
                    let bad: number[] = [];
                    await write((db) => void (bad = planEvents(db)));
                    for (const id of bad) ctx.log('warn', 'mail-bad-row', { event: 'mail-bad-row', id });
                });
                // One time for both, so that no slot begins between them
                const now = ctx.now();
                const isPlanned = await step(async () => {
                    if (await look((db) => summaryNow(db, now).step !== 'nothing')) await planSummary(now);
                });
                if (isPlanned) await step(async () => {
                    if (await look((db) => softwareStep(db, now) !== 'nothing')) await write((db) => planSoftware(db, texts, now, ctx.second));
                });
            } finally {
                running = false;
            }
        },
        stop: () => void (stopped = true),
    };
}

/** Starts the plan (start-parts.ts begin): its timer never keeps the process alive. */
export function startMailPlan(ctx: NotifyContext, texts: Texts): MailPlan {
    const plan = createMailPlan(ctx, texts);
    const timer = setInterval(() => void plan.tick(), ms(PLAN_EVERY_S, ctx.second));
    timer.unref();
    return { tick: plan.tick, stop: () => (clearInterval(timer), plan.stop()) };
}
