// The parts behind the routes (front/start.ts starts them, #65 step 12): the
// sign-ins, the database access, the online lookups, the notification sender and the plan of the mails. openParts opens
// them and starts the clean-ups, first of all that of a restore that was stopped (restore/settle.ts); begin starts what
// sends by itself, and stop ends that first when the server stops.
import { searchLogIn } from './activity/text.ts';
import { scheduleCut } from './audit/cut.ts';
import { HeadKeeper } from './audit/head-note.ts';
import { lookForUpdate } from './audit/updated.ts';
import { SERVER } from './audit/who.ts';
import { isThere, placeAt, type At } from './db/place.ts';
import { stepDbAccess, type DbAccess } from './lib/db-access.ts';
import { createLookups, type Lookups } from './lib/outbound/get.ts';
import type { Outbound } from './lib/outbound/http.ts';
import { useProxy } from './lib/outbound/proxy.ts';
import { errorText } from './log.ts';
import { schedulePrune } from './modules/lookup/cache.ts';
import type { Texts } from './modules/texts/catalog.ts';
import { startMailPlan, type MailPlan } from './notify/mail-plan.ts';
import { openNotify, startSender, type NotifyContext, type Sender } from './notify/sender.ts';
import { settleSafetyCopy } from './restore/settle.ts';
import { clearTransfers } from './restore/transfer.ts';
import { SignInFailures } from './signin/failures.ts';
import { CLEANUP_TIMES, openSessionStore, scheduleCleanUp, type CleanUpTimes, type Log, type SessionStore } from './signin/store.ts';

export interface PartsOptions {
    /** The database; without it, or without its tables, the parts are null and their routes answer 503 */
    readonly db: At | undefined;
    /** The data folder; left out: that of the SQLite file */
    readonly dataDir?: string;
    /** The version of the server, for the audit history */
    readonly version: string;
    readonly env: Record<string, string | undefined>;
    readonly texts: Texts;
    readonly log: Log;
    /** config.ts cleanUpTimes, notifySecond, notifyLimit and outbound, and lookupSecond */
    readonly cleanUp: CleanUpTimes | undefined;
    readonly notify: { readonly second: number; readonly limitMs?: number | undefined; readonly outbound: Outbound };
    readonly lookups?: { readonly second: number | undefined };
}

export interface Parts {
    readonly sessions: SessionStore | null;
    readonly notify: NotifyContext | null;
    readonly db: DbAccess | null;
    readonly outbound: Lookups;
    /** The failed sign-ins of the sign-in page (signin/pages/login.ts) */
    readonly failures: SignInFailures;
    /** Starts the sender and the plan of the mails; after stop it does nothing, so a start that is ended early sends nothing. */
    begin(): void;
    /** Claims no more and writes the results that came; a send still in flight is cut and sent again after its lease. */
    stop(): void;
    /** In place of stop and ended when the database is away: only the results that came are tried to be written, up to this moment (performance.now()). */
    lost(until: number): void;
    /** After the last request, before the database is closed: notes the end of the audit history once more. */
    ended(): void;
}

export function openParts({ db: at, dataDir, version, env, texts, log, cleanUp, notify: times, lookups }: PartsOptions): Parts {
    const place = at === undefined ? undefined : placeAt(at);
    searchLogIn(texts);
    // What a restore in the app left behind: there is none with PostgreSQL
    if (place?.kind === 'sqlite' && isThere(place)) {
        settleSafetyCopy(place.file, log);
        clearTransfers(place.file, log);
    }
    const sessions = openSessionStore(place, log);
    if (sessions !== null) scheduleCleanUp(sessions, log, cleanUp);
    // The proxy variables as HttpClient read them (lib/outbound/proxy.ts), for every hop of the notifications (lib/outbound/http.ts)
    useProxy(env, log);
    const notify = sessions === null ? null : openNotify(place, log, times);
    // The database and the online lookups of the routes of #65 step 7: no database (the routes answer 503) without the
    // session store, that is without a file or without its tables.
    const db = stepDbAccess(place, sessions, version, dataDir);
    const outbound = createLookups({ log, outbound: times.outbound, second: lookups?.second });
    // The saved lookups (modules/lookup/cache.ts): expired rows and the limits, every hour, beside the session clean-up
    if (db !== null) schedulePrune(db, log, cleanUp ?? CLEANUP_TIMES);

    const keeper = db === null ? null : new HeadKeeper(db, version, log);
    let endKeeper = (): void => {}, endCut = (): void => {};
    const failures = new SignInFailures(log);
    let sender: Sender | null = null;
    let mailPlan: MailPlan | null = null;
    let stopped = false;
    /** The history is compared with the note of its end (audit/head-note.ts) before this start adds anything to it. */
    const begun = async (access: DbAccess, noted: HeadKeeper): Promise<void> => {
        await noted.atStart();
        if (stopped) return;
        await lookForUpdate(access, version, log);
        await noted.keep();
        noted.logHead();
        // The end of the keep time (audit/cut.ts), only behind the comparison
        if (!stopped) endCut = scheduleCut(access, log, (cleanUp ?? CLEANUP_TIMES).firstMs);
    };
    return {
        sessions, notify, db, outbound, failures,
        begin() {
            // The index of the search: the module can be new here, or one of its switches (modules/search/keep.ts)
            if (!stopped && db !== null) {
                db.write(SERVER, () => undefined).catch((error: unknown) => log('warn', 'the index of the search is not looked at yet', { event: 'search-index', error: errorText(error) }));
                void begun(db, keeper!);
                endKeeper = keeper!.schedule();
            }
            if (stopped || notify === null || sender !== null) return;
            sender = startSender(notify, cleanUp ?? CLEANUP_TIMES, texts);
            mailPlan = startMailPlan(notify, texts);
        },
        stop() {
            stopped = true;
            mailPlan?.stop();
            sender?.stop();
            // Written at once, unless the database is busy
            void failures.end();
            endCut();
            endKeeper();
            // Here already, as the server may be killed while it waits for its last requests
            keeper?.keepNow();
        },
        lost(until) {
            stopped = true;
            mailPlan?.stop();
            endCut();
            endKeeper();
            sender?.stop(until);
        },
        ended: () => keeper?.keepNow(),
    };
}
