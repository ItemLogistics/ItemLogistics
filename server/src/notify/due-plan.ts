// The messages about software and licences (#459) that end soon, have ended or need a check: once a day from 07:00 of the site, by what is set up already
// (ntfy, mail, webhooks), one message for all of a morning. A step of the tick of the mail plan (mail-plan.ts), after the one of the summary.
//
// Two rows of NodeState (db/notify-data.ts):
//   software.day    the slot handled last ("daily 2026-12-22", mail-summary.ts currentSlot). A slot is due when it is later; its date is the day the rows are read
//                   for. No row: it is written and nothing is sent, so the next message comes at the next 07:00.
//   software.told   what was told, as JSON: {"12 end": {"value": "2026-12-31 soon", "in": [41, 42]}, "12 check": {"value": "2026-12-20", "in": []}}. value is
//                   what the message said, and the row is told again only when it says something else, so an end is told when it comes near and once it is
//                   past, and a check once. in holds the notifications that say it, until it is known what became of them. No row (the module was
//                   just switched on, or the app updated): what is due is written down as told and nothing is sent, as the overview has it.
//
// Told is only what reached somebody. Before a slot is worked out, a row whose messages all failed or were dropped goes from the list, so it is in the message of this
// morning again; and while nobody would get a message, nothing is written down as told, so what became due before the first channel was set up comes
// in one message the morning after. While the module is off both rows are removed.
import { all, get, int, run, type Db } from '../db/db.ts';
import { SOFTWARE_DAY, SOFTWARE_TOLD } from '../db/notify-data.ts';
import { enqueue, fact, markOf, setFact } from '../db/notify-queue.ts';
import { toJson } from '../lib/dotnet-json.ts';
import { isOn } from '../modules/registry.ts';
import { DEFAULT_LANGUAGE, LANGUAGES, type Texts } from '../modules/texts/catalog.ts';
import { softwareDue, type SoftwareDue } from '../stock/software-due.ts';
import { mailEvents, mailRecipients, type MailRecipient } from './mail-options.ts';
import { currentSlot, localTime, summaryStep } from './mail-summary.ts';
import { eventsMail, MAX_LINES, type MailTexts } from './mail-text.ts';
import { canSend, footerOf, insertMails, mailTexts, zoneOf } from './mail-write.ts';
import { subscribes } from './render.ts';
import { enabledEndpoints, ntfyConfigured, ntfySettings } from './settings.ts';
import { keyOf, softwareLines, stageOf, valueOf } from './software-lines.ts';

/** The webhook event, one for each row. */
export const SOFTWARE_EVENT = 'software.due';

interface Told {
    readonly value: string;
    readonly in: readonly number[];
}

/** The stored list; null for a value this release does not write, which counts as none. An entry it does not write is left out. */
export function readTold(stored: string | undefined): Map<string, Told> | null {
    try {
        const value: unknown = JSON.parse(stored ?? 'null');
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
        return new Map(Object.entries(value as Record<string, Partial<Told> | null>).filter((e): e is [string, Told] =>
            typeof e[1]?.value === 'string' && Array.isArray(e[1].in) && e[1].in.every((id) => Number.isSafeInteger(id) && id > 0)));
    } catch {
        return null;
    }
}

const slotNow = (db: Db, now: number): string => currentSlot('daily', now, zoneOf(db));

/** What there is to do: nothing, remove the rows as the module is off, write them for the first time, or work out a slot. */
export function softwareStep(db: Db, now: number): 'nothing' | 'off' | 'start' | 'due' {
    const day = fact(db, SOFTWARE_DAY), told = fact(db, SOFTWARE_TOLD);
    if (!isOn(db, 'software')) return day === undefined && told === undefined ? 'nothing' : 'off';
    return told === undefined ? 'start' : summaryStep(day, 'daily', slotNow(db, now));
}

/** What became of the messages that say a row: one arrived, one is still on its way, or nobody got any. */
function became(db: Db, ids: readonly number[]): 'told' | 'open' | 'nobody' {
    const mark = markOf(db);
    const each = ids.map((id) => {
        const r = get(db, `SELECT count(*) AS n, coalesce(sum(CASE WHEN State = 'sent' THEN 1 ELSE 0 END), 0) AS sent, coalesce(sum(CASE WHEN State IN ('pending', 'sending') THEN 1 ELSE 0 END), 0) AS open
            FROM NotificationDeliveries WHERE NotificationId = ?`, int(id))!;
        if (Number(r['n']) > 0) return Number(r['sent']) > 0 ? 'told' : Number(r['open']) > 0 ? 'open' : 'nobody';
        // Without deliveries: cleaned up long ago, not handed to the channels yet, or none of them took it
        if (get(db, 'SELECT Id FROM Notifications WHERE Id = ?', int(id)) === undefined) return 'told';
        return id > mark ? 'open' : 'nobody';
    });
    return each.includes('told') ? 'told' : each.includes('open') ? 'open' : 'nobody';
}

/** The list without what nobody got; what arrived stays for good. */
function settled(db: Db, told: ReadonlyMap<string, Told>): Map<string, Told> {
    const known = new Map<string, ReturnType<typeof became>>(), out = new Map<string, Told>();
    for (const [key, row] of told) {
        const ids = row.in.join();
        if (ids !== '' && !known.has(ids)) known.set(ids, became(db, row.in));
        const state = known.get(ids) ?? 'told';
        if (state !== 'nobody') out.set(key, state === 'told' ? { value: row.value, in: [] } : row);
    }
    return out;
}

/** What a webhook is told of a row: nothing of the key of a licence, nor whether it has one, nor the notes. */
const eventOf = (row: SoftwareDue) => ({
    entry: { kind: row.isLicence ? 'licence' : 'software', id: row.id, name: row.name, version: row.version },
    why: row.why, date: row.date, stage: stageOf(row), devices: row.devices, seats: row.seats,
});

/** What a mail summary of this morning tells an address. */
interface Listed {
    readonly notification: number;
    readonly target: string;
    /** "<keyOf> <valueOf>" of each row in its list (mail-write.ts writeSummary) */
    readonly rows: ReadonlySet<unknown>;
}

/**
 * The summaries of this morning that arrived or are on their way: made for its date ("Send summary now" before 07:00 too), or on that day or in the night after it, as
 * the weekly one is that a server sends later than on Monday.
 */
function summariesOf(db: Db, slot: string): Listed[] {
    const zone = zoneOf(db), date = slot.split(' ')[1]!;
    return all(db, `SELECT d.NotificationId, d.Target, d.GroupKey, d.CreatedAt, n.Payload FROM NotificationDeliveries d JOIN Notifications n ON n.Id = d.NotificationId
        WHERE n.Kind = 'mail' AND n.Name = 'summary' AND d.Channel = 'mail' AND d.State IN ('pending', 'sending', 'sent') ORDER BY d.Id`)
        .filter((r) => r['GroupKey'] === `summary:${date}` || localTime(Number(r['CreatedAt']), zone).date === date || currentSlot('daily', Number(r['CreatedAt']), zone) === slot)
        .map((r) => {
            const { software } = JSON.parse(String(r['Payload'])) as { software?: unknown };
            return { notification: Number(r['NotificationId']), target: String(r['Target']), rows: new Set<unknown>(Array.isArray(software) ? software : []) };
        });
}

/** Whether it says what there is to say of the row, or already that this end is past: the summary goes by the day it is made on, the messages by that of the slot. */
const lists = ({ rows }: Listed, row: SoftwareDue): boolean => rows.has(`${keyOf(row)} ${valueOf(row)}`) || (row.why === 'end' && rows.has(`${keyOf(row)} ${row.date} past`));

/** Queues the messages about these rows for everybody who gets them; for each row the notifications that say it, none when nobody gets one. */
function tell(db: Db, rows: readonly SoftwareDue[], slot: string, texts: Texts, now: number, second: number): number[][] {
    const said = rows.map((): number[] => []), date = slot.split(' ')[1]!;
    const ntfy = ntfySettings(db);
    if (ntfyConfigured(ntfy) && ntfy.on.software) {
        const lang = LANGUAGES.includes(ntfy.language) ? ntfy.language : DEFAULT_LANGUAGE, p: MailTexts = { lang, t: texts.translator(lang), tn: texts.plural(lang) };
        const id = enqueue(db, 'notice', 'software', toJson({ lines: softwareLines(p, rows.slice(0, MAX_LINES)), count: rows.length }, 'default'), now);
        for (const ids of said) ids.push(id);
    }
    const people = canSend(db) && mailEvents(db).has('software') ? mailRecipients(db) : [];
    if (people.length > 0) {
        const summaries = summariesOf(db, slot);
        rows.forEach((row, i) => said[i]!.push(...new Set(summaries.filter((s) => lists(s, row)).map((s) => s.notification))));
        // To each address what its summary does not list. Another choice of rows is another notification, so that what became of it holds for each row it says
        const mails = new Map<string, { readonly left: readonly number[]; readonly to: MailRecipient[] }>();
        for (const to of people) {
            if (to.off.has('software')) continue;
            const own = summaries.filter((s) => s.target === to.target), left = rows.flatMap((row, i) => (own.some((s) => lists(s, row)) ? [] : [i]));
            const same = mails.get(left.join());
            if (same !== undefined) same.to.push(to);
            else if (left.length > 0) mails.set(left.join(), { left, to: [to] });
        }
        const p = mailTexts(db, texts), subject = p.t('Software or licence due');
        for (const { left, to: addresses } of mails.values()) {
            const lines = softwareLines(p, left.map((i) => rows[i]!));
            const [withFooter, without] = [eventsMail(p, lines, footerOf(db), subject), eventsMail(p, lines, null, subject)];
            const id = enqueue(db, 'mail', 'software', '{}', now);
            insertMails(db, id, addresses.map((to) => ({ group: `software:${date}`, to, mail: to.user === null ? without : withFooter })), now, second);
            for (const i of left) said[i]!.push(id);
        }
    }
    if (isOn(db, 'webhooks') && enabledEndpoints(db).some((e) => subscribes(e.events, SOFTWARE_EVENT)))
        rows.forEach((row, i) => said[i]!.push(enqueue(db, 'event', SOFTWARE_EVENT, toJson(eventOf(row), 'default'), now)));
    return said;
}

/** One step, in the caller's write transaction. */
export function planSoftware(db: Db, texts: Texts, now: number, second: number): void {
    const step = softwareStep(db, now);
    if (step === 'nothing') return;
    if (step === 'off') return void run(db, 'DELETE FROM NodeState WHERE Key IN (?, ?)', SOFTWARE_DAY, SOFTWARE_TOLD);
    const slot = slotNow(db, now), date = slot.split(' ')[1]!, stored = fact(db, SOFTWARE_TOLD), told = readTold(stored);
    setFact(db, SOFTWARE_DAY, slot);
    if (told !== null && step === 'start') return; // only the slot was missing

    const due = softwareDue(db, date, true), next = new Map<string, Told>();
    const before = told === null ? null : settled(db, told);
    const fresh = due.filter((row) => {
        const known = before === null ? { value: valueOf(row), in: [] } : before.get(keyOf(row));
        if (known !== undefined) next.set(keyOf(row), known);
        return known?.value !== valueOf(row);
    });
    if (fresh.length > 0) tell(db, fresh, slot, texts, now, second).forEach((ids, i) => {
        if (ids.length > 0) next.set(keyOf(fresh[i]!), { value: valueOf(fresh[i]!), in: ids });
    });
    const text = JSON.stringify(Object.fromEntries(next));
    if (text !== stored) setFact(db, SOFTWARE_TOLD, text);
}
