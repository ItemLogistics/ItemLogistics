// Settings from the environment that only tests set (the server's own are in front/config.ts).

export class ConfigError extends Error {}

/**
 * How often the session clean-up runs (signin/store.ts): a minute after the start, then hourly. The process tests set
 * ITEMLOGISTICS_NODE_CLEANUP_MS (1 ms to a day) to run it at that interval instead.
 */
export function cleanUpTimes(env: Readonly<Record<string, string | undefined>>): { firstMs: number; everyMs: number } | undefined {
    const raw = env['ITEMLOGISTICS_NODE_CLEANUP_MS'];
    if (raw === undefined || raw === '') return undefined;
    const ms = /^\d{1,8}$/.test(raw) ? Number(raw) : 0;
    if (ms < 1 || ms > 86_400_000)
        throw new ConfigError(`ITEMLOGISTICS_NODE_CLEANUP_MS must be a number of milliseconds from 1 to 86400000, not '${raw.slice(0, 20)}'`);
    return { firstMs: ms, everyMs: ms };
}

/**
 * The length of one second for the notification sender (notify/rules.ts): every duration of the sender is multiplied
 * by value / 1000, so the process tests can run its timers fast. ITEMLOGISTICS_NODE_NOTIFY_MS, 1 to 60000.
 */
export function notifySecond(env: Readonly<Record<string, string | undefined>>): number {
    const raw = env['ITEMLOGISTICS_NODE_NOTIFY_MS'];
    if (raw === undefined || raw === '') return 1_000;
    const ms = /^\d{1,5}$/.test(raw) ? Number(raw) : 0;
    if (ms < 1 || ms > 60_000)
        throw new ConfigError(`ITEMLOGISTICS_NODE_NOTIFY_MS must be a number of milliseconds from 1 to 60000, not '${raw.slice(0, 20)}'`);
    return ms;
}

/** A time in milliseconds from 1 to max that only the tests set; undefined without the variable. */
function testMs(env: Readonly<Record<string, string | undefined>>, name: string, max: number): number | undefined {
    const raw = env[name];
    if (raw === undefined || raw === '') return undefined;
    const ms = /^\d{1,6}$/.test(raw) ? Number(raw) : 0;
    if (ms < 1 || ms > max) throw new ConfigError(`${name} must be a number of milliseconds from 1 to ${max}, not '${raw.slice(0, 20)}'`);
    return ms;
}

/**
 * How long one send of a notification may take, whatever its channel: ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS (1 to
 * 600000, tests only), else the seconds of notify/rules.ts times notifySecond. A test that runs the sender fast sets
 * it, so that a computer that stands still for a moment does not end a send that was answered.
 */
export const notifyLimit = (env: Readonly<Record<string, string | undefined>>): number | undefined =>
    testMs(env, 'ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS', 600_000);

/** The length of one second for the online lookups (lib/outbound/get.ts): ITEMLOGISTICS_NODE_LOOKUP_MS (1 to 60000, tests only), else 1000. */
export const lookupSecond = (env: Readonly<Record<string, string | undefined>>): number | undefined =>
    testMs(env, 'ITEMLOGISTICS_NODE_LOOKUP_MS', 60_000);

/**
 * Where notifications may go: anywhere, or with ITEMLOGISTICS_NODE_OUTBOUND=loopback (tests only) to 127.0.0.0/8 and
 * ::1 alone, so a test can never reach ntfy.sh or a mail server, whatever the proxy settings do.
 */
export function outbound(env: Readonly<Record<string, string | undefined>>): 'any' | 'loopback' {
    const raw = env['ITEMLOGISTICS_NODE_OUTBOUND'];
    if (raw === undefined || raw === '') return 'any';
    if (raw === 'loopback') return 'loopback';
    throw new ConfigError(`ITEMLOGISTICS_NODE_OUTBOUND must be loopback or empty, not '${raw.slice(0, 20)}'`);
}
