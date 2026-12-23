// When certificates are looked at, renewed and asked for again (#65 step 12, PR 12e). Let's Encrypt pauses an account for a
// name after too many failed checks in a row, so failures in a row wait longer and longer, and a refusal by the certificate
// authority waits at least until the next regular check. All times are milliseconds.
const MINUTE = 60_000, HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A certificate that ends within this time is renewed. */
export const RENEW_BEFORE = 30 * DAY;

const CHECK = { usual: DAY, least: HOUR, most: 30 * DAY } as const;
const RETRY = { usual: HOUR, least: 5 * MINUTE, most: DAY } as const;

/** The time between two checks: a day unless set; against Let's Encrypt at least an hour, a test server may be asked more often. */
export const checkInterval = (configured: number | null, testServer: boolean): number =>
    Math.min(Math.max(configured ?? CHECK.usual, testServer ? 0 : CHECK.least), CHECK.most);

/** The wait after the first error: an hour. Only a test server may have another, never less than 5 minutes. */
export const firstRetry = (configured: number | null, testServer: boolean): number =>
    !testServer || configured === null ? RETRY.usual : Math.min(Math.max(configured, RETRY.least), RETRY.most);

/** The wait after so many failures in a row (1: the first), doubled each time up to a day; refused: at least the time between two checks. */
export function retryDelay(failures: number, first: number, interval: number, refused: boolean): number {
    const delay = Math.min(Math.max(first, RETRY.least) * 2 ** Math.min(Math.max(failures - 1, 0), 20), RETRY.most);
    return refused ? Math.max(delay, interval) : delay;
}

export const endsSoon = (notAfter: Date, now: number): boolean => notAfter.getTime() - now <= RENEW_BEFORE;

/** A time span as the settings write it, [days.]hours:minutes[:seconds[.fraction]] or whole days; null for anything else and for none. */
export function timeSpan(text: string): number | null {
    const m = /^(?:(?<all>\d{1,7})|(?:(?<days>\d{1,7})\.)?(?<h>\d{1,2}):(?<min>\d{1,2})(?::(?<s>\d{1,2})(?<f>\.\d{1,7})?)?)$/.exec(text.trim())?.groups;
    if (m === undefined) return null;
    const part = (name: string): number => Number(m[name] ?? 0);
    if (part('h') > 23 || part('min') > 59 || part('s') > 59) return null;
    const ms = (part('all') + part('days')) * DAY + part('h') * HOUR + part('min') * MINUTE + Math.round((part('s') + part('f')) * 1000);
    return ms > 0 ? ms : null;
}
