// The plan of the mails (#13): what the rows of Notifications and the clock become as ordinary deliveries of the channel
// 'mail', which the sender (sender.ts) sends, retries, expires and drops. Every 5 s (times ctx.second / 1000) a tick:
//   1. reads the first notification above NodeState mail.planned-to, the summary's mark and the settings; with nothing
//      to do that is all: no write transaction;
//   2. events: once that notification is a minute old, everything up to now becomes one mail per recipient, and the
//      mark moves, in one BEGIN IMMEDIATE. Without a mark (the first start) it is set to the newest notification;
//   3. the summary: once a slot is due (mail-summary.ts), its data is read, then its mark and mails are written together.
// 2 and 3 are apart, so an error in one never stops the other. An error is logged as mail-plan-failed and tried again
// at the next tick, as is a busy database, after the tries the sender makes (LOCK_WAIT_MS). No tick throws.
import { newKey, enqueue } from '../db/notify-queue.ts';
import { MAIL_PLANNED_TO, MAIL_SUMMARY_DAY } from '../db/notify-data.ts';
import { get, int, openDb, run, scalar, type Db } from '../db/sqlite.ts';
import { dbAccess } from '../lib/db-access.ts';
import { moduleOn, setting } from '../lib/settings.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { isBlank } from '../signin/rules.ts';
import { PUBLIC_BASE_URL_KEY } from '../signin/reset-mail.ts';
import { isBusy } from '../signin/store.ts';
import { mailReady } from './adapters/mail/index.ts';
import { readReported, reportedText, settle, walk, type Line, type MailRow, type MailStates } from './mail-lines.ts';
import { mailEvents, mailLanguage, mailRecipients, summaryMode, type MailRecipient } from './mail-options.ts';
import { currentSlot, localTime, summaryData, summaryStep } from './mail-summary.ts';
import { accountLink, eventsMail, MAX_LINES, summaryMail, type Footer, type MailTexts, type Rendered } from './mail-text.ts';
import { ERROR_LOG_S, MAX_AGE_S, MAX_PAYLOAD_CHARS, ms, since, TOO_OLD_S } from './rules.ts';
import { LOCK_TRY_MS, LOCK_WAIT_MS, type NotifyContext } from './sender.ts';
import { mailSettings } from './settings.ts';

/** NodeState: the items reported as low on stock (mail-lines.ts Reported) as JSON. */
export const MAIL_LOW_STOCK = 'mail.low-stock';
export const PLAN_EVERY_S = 5;
/** A mail about events goes out this long after its first event, so what is booked together arrives together. */
export const COLLECT_S = 60;
/** Notifications read by one plan; the rest follows at the next tick. */
export const PLAN_BATCH = 2_000;
/** It stops earlier once their payloads have this many characters, so large ones never hold the write lock for long. */
export const PLAN_CHARS = 8 * 1024 * 1024;

const fact = (db: Db, key: string): string | undefined => scalar(db, 'SELECT Value FROM NodeState WHERE Key = ?', key) as string | undefined;
const setFact = (db: Db, key: string, value: string): void =>
    void run(db, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value', key, value);

/** The mark; null without one (or with one that is no number): the first start. */
function plannedTo(db: Db): number | null {
    const stored = fact(db, MAIL_PLANNED_TO);
    return stored !== undefined && /^\d{1,15}$/.test(stored) ? Number(stored) : null;
}

const canSend = (db: Db): boolean => moduleOn(db, 'email') && mailReady(mailSettings(db));
const zoneOf = (db: Db): string | null => setting(db, 'general.timezone')?.trim() ?? null;
const footerOf = (db: Db): Footer => {
    const base = setting(db, PUBLIC_BASE_URL_KEY);
    return { link: isBlank(base) ? null : accountLink(base!) };
};

// The time of a row; null for one that is no whole number JavaScript holds
const CREATED_AT = "CASE WHEN typeof(CreatedAt) = 'integer' AND abs(CreatedAt) <= 9007199254740991 THEN CreatedAt END AS CreatedAt";
const READ_ROWS = `SELECT Id, Kind, Name, ${CREATED_AT}, CASE WHEN length(Payload) <= ? AND (Kind = 'notice' OR (Kind = 'event'
    AND Name IN ('item.restocked', 'item.updated'))) THEN Payload END AS Payload FROM Notifications WHERE Id > ? ORDER BY Id LIMIT ?`;
const INSERT = `INSERT OR IGNORE INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Recipient, GroupKey, Body, State, Attempts,
    NextAt, NotAfter, CreatedAt) VALUES (?, ?, 'mail', ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`;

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
    const access = dbAccess(ctx.file);
    let running = false;
    let stopped = false;
    const said = new Map<string, number>(); // the errors logged within the last minute

    // Reads that belong together, on a connection that waits for a lock no longer than the sender's
    async function look<T>(body: (db: Db) => T | Promise<T>): Promise<T> {
        const db = openDb(ctx.file, { readOnly: true, timeoutMs: LOCK_TRY_MS });
        try {
            run(db, 'BEGIN');
            return await body(db);
        } finally {
            db.close();
        }
    }
    const write = (body: (db: Db) => void): Promise<void> => access.write((db) => stopped ? undefined : body(db), { deadlineMs: LOCK_WAIT_MS });

    async function step(work: () => Promise<void>): Promise<void> {
        try {
            if (!stopped) await work();
        } catch (error) {
            if (isBusy(error)) return; // the sender says it when it lasts (notify-busy)
            const text = errorText(error), now = ctx.now();
            for (const [old, at] of said) if (since(at, now) >= ms(ERROR_LOG_S, ctx.second)) said.delete(old);
            if (said.has(text)) return;
            said.set(text, now);
            ctx.log('error', 'mail-plan-failed', { event: 'mail-plan-failed', error: text });
        }
    }

    const mailTexts = (db: Db): MailTexts => {
        const lang = mailLanguage(db);
        return { lang, t: texts.translator(lang), tn: texts.plural(lang) };
    };

    function insert(db: Db, notification: number, group: string, to: MailRecipient, mail: Rendered, now: number): void {
        run(db, INSERT, int(notification), newKey(), to.target, to.user === null ? null : int(to.user), group,
            JSON.stringify({ to: to.address, ...mail }), int(now), int(now + ms(MAX_AGE_S.mail, ctx.second)), int(now));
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
        const p = mailTexts(db);

        const stored = fact(db, MAIL_LOW_STOCK);
        const low = db.prepare('SELECT 1 AS low FROM InventoryItems WHERE Id = ? AND ItemType = 0 AND MinimumQuantity > 0 AND Quantity <= MinimumQuantity');
        const stillLow = (item: number): boolean => low.get(int(item)) !== undefined;
        // Only the mails with a low stock line (their GroupKey ends in :low): another one that was sent told nobody
        const states = (id: number): MailStates => {
            const r = get(db, `SELECT count(*) AS n, coalesce(sum(State = 'sent'), 0) AS sent, coalesce(sum(State IN ('pending', 'sending')), 0) AS open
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
            // The mails hang on the last notice read, not on the last row: that can be the row of a summary, which has
            // mails to the same addresses already
            const anchor = rows.findLast((row) => row.Kind === 'notice')!.Id;
            const footer = footerOf(db);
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
                insert(db, anchor, `events:${anchor}${mine.shown.some((line) => line.item !== null) ? ':low' : ''}`, to, mine.mail, now);
                // Asked again here, as the restock of a kit reconcile has no quantity in its event, so walk() cannot see it
                for (const line of mine.shown)
                    if (line.item !== null && newlyLow.get(line.item) === line && stillLow(line.item)) reported.set(line.item, anchor);
            }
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
            people: () => (canSend(db) ? mailRecipients(db).filter((to) => !to.off.has('summary')) : []),
        };
    }

    async function planSummary(): Promise<void> {
        const now = ctx.now();
        const data = await look(async (db) => {
            const s = summaryNow(db, now);
            return s.step === 'due' && s.people().length > 0 ? summaryData(db, s.today, moduleOn(db, 'maintenance')) : null;
        });
        await write((db) => {
            const s = summaryNow(db, now);
            if (s.step === 'nothing') return;
            setFact(db, MAIL_SUMMARY_DAY, s.slot);
            const people = s.step === 'due' && data !== null ? s.people() : [];
            if (people.length === 0) return;
            const p = mailTexts(db), footer = footerOf(db);
            const [withFooter, without] = [summaryMail(p, data!, footer), summaryMail(p, data!, null)];
            if (withFooter === null || without === null) return;
            const id = enqueue(db, 'mail', 'summary', '{}', now);
            for (const to of people) insert(db, id, `summary:${s.slot.split(' ')[1]}`, to, to.user === null ? without : withFooter, now);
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
                await step(async () => {
                    if (await look((db) => summaryNow(db, ctx.now()).step !== 'nothing')) await planSummary();
                });
            } finally {
                running = false;
            }
        },
        stop: () => void (stopped = true),
    };
}

/** Starts the plan of `serve --db` (main.ts): its timer never keeps the process alive. */
export function startMailPlan(ctx: NotifyContext, texts: Texts): MailPlan {
    const plan = createMailPlan(ctx, texts);
    const timer = setInterval(() => void plan.tick(), ms(PLAN_EVERY_S, ctx.second));
    timer.unref();
    return { tick: plan.tick, stop: () => (clearInterval(timer), plan.stop()) };
}
