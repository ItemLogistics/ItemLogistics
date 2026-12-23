// The rules of the notification sender (#65 step 6): how long things take and wait, what an answer means for the row and
// for its target, and the clock rule. Pure functions, no database and no network.
//
// Durations are written in seconds and multiplied by `second`, the length of one second in ms: 1000, or the value of
// ITEMLOGISTICS_NODE_NOTIFY_MS in the process tests (config.ts notifySecond). That covers every duration of the sender
// except retention, which runs on the clean-up timer of the sign-ins. The time of one send can be set apart from it
// (ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS, tests only).
import { createHash } from 'node:crypto';

export type Channel = 'ntfy' | 'webhook' | 'mail';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** A row that a receiver answered 408, 425, 429 or 5xx waits this long after its 1st, 2nd, 3rd, 4th attempt. */
export const ROW_RETRY_S: readonly number[] = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR];
/**
 * After the 5th attempt such a row is failed. A row whose lease ran out (a stop or crash during its send) is sent again,
 * and fails as 'crashed' when a lease runs out after more claims than this (so a cut 5th attempt is sent once more).
 */
export const MAX_ATTEMPTS = 5;
/** A target that cannot be reached waits this long after its 1st, 2nd, 3rd failure, then an hour each time. */
export const TARGET_RETRY_S: readonly number[] = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR];
/** The longest wait a Retry-After header can ask for. */
export const RETRY_AFTER_MAX_S = HOUR;
/** A delivery not sent this long after its change is dropped ('expired'): a stale push is noise. */
export const MAX_AGE_S: Readonly<Record<Channel, number>> = { ntfy: 6 * HOUR, webhook: 24 * HOUR, mail: 24 * HOUR };
/** A notification first read later than this after its change gets no delivery. */
export const TOO_OLD_S = 24 * HOUR;
/** How long one send may take (.NET's ntfy client had none, so its 100 s applied). */
export const TIMEOUT_S: Readonly<Record<Channel, number>> = { ntfy: 10, webhook: 10, mail: 15 };
/** A claim lasts the send's timeout and this much more; after that the row is sent again (with the same Key). */
export const LEASE_MARGIN_S = 60;
/** At most this many targets in flight: one below libuv's 4 threads, which also do the DNS lookups of the test sends. */
export const IN_FLIGHT = 3;
/** Notifications fanned out per tick, results kept in memory while the database is busy. */
export const FAN_OUT_BATCH = 200;
export const RESULTS_KEPT = 500;
/** Above this many open deliveries of one target, new ones are written as dropped ('overflow'). */
export const OPEN_CAP = 10_000;
/** Rows dropped as 'expired' or 'bad-row' per tick, at the heads of their targets; the rest follow in the next ticks. */
export const EXPIRE_BATCH = 500;
/**
 * Due rows dropped per tick for a reason of their whole target (the module off, the settings cleared, the endpoint
 * gone), one UPDATE per target; the rest follow in the next ticks.
 */
export const DROP_BATCH = 2_000;
/** Retention deletes in batches of 500 rows, at most this many batches in one go before it lets the server work. */
export const CLEANUP_BATCH = 500;
export const CLEANUP_BATCHES = 20;
/** A Payload larger than this gets no delivery. */
export const MAX_PAYLOAD_CHARS = 256 * 1024;
/** Log intervals: dropped counts, the backlog warning, the busy warning. */
export const DROPPED_LOG_S = MINUTE;
export const BACKLOG_S = 10 * MINUTE;
export const BUSY_S = MINUTE;
/** The same notify-error again is logged at most once a minute, with the count of the lines left out. */
export const ERROR_LOG_S = MINUTE;
/**
 * A send that timed out keeps its place among the 3 this much longer: its DNS lookup may still hold a libuv thread
 * (glibc gives up after 5 s x 2 tries x up to 3 resolvers), and a lookup cannot be cut.
 */
export const LOOKUP_HOLD_S = MINUTE;
/** Retention (by DoneAt, and CreatedAt of notifications already fanned out). */
export const KEEP_SENT_MS = 7 * 24 * 3_600_000;
export const KEEP_FAILED_MS = 30 * 24 * 3_600_000;
export const KEEP_NOTIFICATIONS_MS = 7 * 24 * 3_600_000;

/** Seconds of the sender in ms, scaled by the length of one second. */
export const ms = (seconds: number, second: number): number => Math.round(seconds * second);

/** How long one send may take: limitMs, a setting of the tests (config.ts notifyLimit), else TIMEOUT_S scaled. */
export const sendMs = (channel: Channel, second: number, limitMs?: number): number => limitMs ?? ms(TIMEOUT_S[channel], second);
export const leaseMs = (channel: Channel, second: number, limitMs?: number): number => sendMs(channel, second, limitMs) + ms(LEASE_MARGIN_S, second);
/** The longest lease of any channel: the clock rule for LeaseUntil. */
export const maxLeaseMs = (second: number, limitMs?: number): number =>
    Math.max(...(Object.keys(TIMEOUT_S) as Channel[]).map((channel) => leaseMs(channel, second, limitMs)));

/**
 * The clock rule: a time further ahead of now than it can ever be set (a clock that stepped back since) counts as now,
 * so it cannot hold a row or a target for hours.
 */
export const due = (at: number, now: number, maxAheadMs: number): number => (at - now > maxAheadMs ? now : at);

/** The time since `at` for a log interval; a time ahead of now (a clock that stepped back) counts as long ago. */
export const since = (at: number, now: number): number => (now >= at ? now - at : Infinity);

/** What came back from a send (lib/outbound/http.ts): an HTTP status, or the class of the error before any answer. */
export type Answer =
    | { readonly status: number; readonly retryAfter: string | null }
    | { readonly error: ErrorCode };

/**
 * Errors before an answer. All but 'invalid-url', 'bad-port' (a port fetch refuses; lib/outbound/http.ts sends such a hop
 * through node:http, so a send never ends with it) and 'error' (anything else, for example a header value that cannot be sent)
 * mean the target cannot be reached; 'blocked (test)' is the loopback guard of the tests.
 */
export type ErrorCode = 'invalid-url' | 'bad-port' | 'timeout' | 'dns' | 'refused' | 'reset' | 'unreachable' | 'tls' | 'blocked (test)' | 'error';

export type Outcome =
    /** 2xx (and 1xx, as .NET's "< 300"): the row is sent, the target is up. */
    | { readonly kind: 'sent'; readonly result: string }
    /** 408, 425, 429, 5xx: the row is tried again later, or failed after its 5th attempt. */
    | { readonly kind: 'retry'; readonly result: string; readonly retryAfter: string | null }
    /** Any other answer, an invalid URL: the row is failed at once. */
    | { readonly kind: 'failed'; readonly result: string }
    /** 401 or 403 from ntfy, or a mail server that refuses the login or the sender (reason: "auth" unless set):
     * the attempt is given back, the target pauses until its settings change. */
    | { readonly kind: 'auth'; readonly result: string; readonly reason?: string }
    /** No answer: the attempt is given back, the target backs off as a whole. */
    | { readonly kind: 'unreachable'; readonly result: string };

const NETWORK: ReadonlySet<ErrorCode> = new Set(['timeout', 'dns', 'refused', 'reset', 'unreachable', 'tls', 'blocked (test)']);

export function classify(channel: Channel, answer: Answer): Outcome {
    if ('error' in answer) return NETWORK.has(answer.error) ? { kind: 'unreachable', result: answer.error } : { kind: 'failed', result: answer.error };
    const { status } = answer;
    const result = String(status);
    if (status < 300) return { kind: 'sent', result };
    if (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599))
        return { kind: 'retry', result, retryAfter: answer.retryAfter };
    // A webhook receiver that answers 401 or 403 fails its rows: it cannot lock itself out of later events by that
    if ((status === 401 || status === 403) && channel !== 'webhook') return { kind: 'auth', result };
    return { kind: 'failed', result };
}

/**
 * When a row answered 'retry' after its `attempts`-th attempt goes again: after 1, 5, 15, 60 minutes, or later when a
 * Retry-After of seconds or an HTTP date asks for more (at most an hour). A shorter one (0, a date in the past) does
 * not shorten the wait, so the 5 attempts cannot be used up within seconds. Null after the last attempt: failed.
 */
export function retryAt(attempts: number, retryAfter: string | null, now: number, second: number): number | null {
    if (attempts >= MAX_ATTEMPTS) return null;
    const step = ms(ROW_RETRY_S[Math.min(Math.max(attempts, 1), ROW_RETRY_S.length) - 1]!, second);
    const asked = retryAfterMs(retryAfter, now, second);
    return now + (asked === null ? step : Math.max(step, Math.min(asked, ms(RETRY_AFTER_MAX_S, second))));
}

/** A Retry-After header in ms of the sender (seconds or an HTTP date, scaled like every duration); null if absent or bad. */
export function retryAfterMs(value: string | null, now: number, second: number): number | null {
    if (value === null) return null;
    const text = value.trim();
    if (/^\d{1,10}$/.test(text)) return ms(Number(text), second);
    const date = Date.parse(text);
    if (!/[A-Za-z]/.test(text) || Number.isNaN(date)) return null;
    return ms(Math.max(0, (date - now) / 1000), second);
}

/** When a target that could not be reached `step` times in a row (0 the first time) is tried again. */
export const targetRetryMs = (step: number, second: number): number =>
    ms(TARGET_RETRY_S[Math.min(step, TARGET_RETRY_S.length - 1)]!, second);

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * The fingerprint of a target's settings: a target paused by a rejected token opens when it changes. Secrets go in
 * only as their own hash, so the stored fingerprint tells nothing about them.
 */
export const fingerprint = (plain: readonly (string | null)[], secrets: readonly (string | null)[]): string =>
    sha256(JSON.stringify([plain, secrets.map((s) => (s === null ? null : sha256(s)))]));

/** A short reason for LastResult and the log: at most 200 characters. */
export const shortResult = (text: string): string => (text.length <= 200 ? text : text.slice(0, 200));
