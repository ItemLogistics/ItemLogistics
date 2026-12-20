// The key check of every /api/v1 route (#65 step 7h, 11.3): Node's v1 reads (v1.ts) run it themselves, and the .NET
// app's two stock POSTs (consume, restock; PublicApiFilter) ask POST /internal/apikey/check before their handler. The
// checks, in this order (decision 8; .NET checked the module first):
//   1. no key: 401 MISSING_API_KEY; an unknown key, or a previous key past its grace: 401 INVALID_API_KEY
//   2. a disabled key: 403 API_KEY_DISABLED
//   3. over the key's rate (rate.ts): 429 RATE_LIMITED with Retry-After
//   4. the api module off: 404 API_DISABLED
// Then LastUsedAt is touched (when empty or older than a minute, in a write of at most 200 ms that never fails the
// request), and the route runs. The answers are the v1 envelope {"error": {"code", "message"}}, in English whatever the
// visitor's language. The key is read as PublicApiFilter read it: the X-Api-Key value trimmed, else a Bearer token of
// Authorization (any letter case); never a cookie. No log line holds a key or its hash: an invalid key gives one warning
// a minute, with the count.
//
// /internal/apikey/check takes {"apiKey": <X-Api-Key as .NET joined it>, "authorization": <Authorization>} and answers
// with the HTTP status: 200 {"ok": true, "name": <the key's name>} to run the handler, else the refusal itself, exactly
// as a v1 GET gets it (status, envelope, Retry-After). The .NET side runs the handler only on that 200 (fail closed).
import type { Context, Hono } from 'hono';
import { efDate, get, int, run, type Db } from '../../db/sqlite.ts';
import { empty } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { toJson } from '../../lib/dotnet-json.ts';
import { equalsIgnoreCase, isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { moduleOn } from '../../lib/settings.ts';
import { errorText } from '../../log.ts';
import type { Log } from '../../signin/store.ts';
import { hashKey } from './keys.ts';
import { RateLimit } from './rate.ts';

export const CHECK_PATH = '/internal/apikey/check';
const TOUCH_INTERVAL_MS = 60_000;
const TOUCH_DEADLINE_MS = 200;
const WARN_EVERY_MS = 60_000;
const BEARER = 'Bearer ';

/** An answer of the Public API's error envelope (PublicApi.Error: Results.Json, System.Text.Json's default encoder). */
export function apiError(c: Context, status: 401 | 403 | 404 | 409 | 429 | 500, code: string, message: string, headers: Record<string, string> = {}): Response {
    return c.body(toJson({ error: { code, message } }, 'default'), status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
}

/** The key of a request: the X-Api-Key value trimmed, else a Bearer token; null when there is none. */
export function readKey(apiKey: string | null | undefined, authorization: string | null | undefined): string | null {
    const header = apiKey ?? '';
    if (!isBlank(header)) return trimNet(header);
    const auth = authorization ?? '';
    if (auth.length >= BEARER.length && equalsIgnoreCase(auth.slice(0, BEARER.length), BEARER)) {
        const token = trimNet(auth.slice(BEARER.length));
        if (token.length > 0) return token;
    }
    return null;
}

/** EF's date text as ms since 1970 (UTC), NaN when it is none. */
function efTime(text: string): number {
    const m = text.match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,7}))?Z?$/);
    return m === null ? Number.NaN : Date.parse(`${m[1]}T${m[2]}.${(m[3] ?? '').padEnd(3, '0').slice(0, 3)}Z`);
}

/** The key with this hash, or the key whose previous hash this is while its grace runs (ApiKeyRepository.GetByHashAsync). */
function keyByHash(db: Db, hash: string, now: Date) {
    const row = get(db, `SELECT "a"."Id", "a"."Enabled", "a"."LastUsedAt", "a"."Name" FROM "ApiKeys" AS "a"
        WHERE "a"."KeyHash" = ?1 OR ("a"."PreviousKeyHash" = ?1 AND "a"."PreviousKeyExpiresAt" IS NOT NULL AND "a"."PreviousKeyExpiresAt" > ?2)
        LIMIT 1`, hash, efDate(now));
    return row === undefined ? undefined
        : { id: Number(row['Id']), enabled: Number(row['Enabled']) !== 0, lastUsedAt: row['LastUsedAt'] as string | null, name: String(row['Name']) };
}

export class KeyCheck {
    private readonly db: DbAccess;
    private readonly now: () => number;
    private readonly log: Log;
    readonly rate: RateLimit;
    private invalid = 0;
    private warned = Number.NEGATIVE_INFINITY;

    constructor(db: DbAccess, now: () => number, log: Log, rate = new RateLimit(now)) {
        [this.db, this.now, this.log, this.rate] = [db, now, log, rate];
    }

    /** The key's name when the request may go on (LastUsedAt touched), else the refusal. */
    async check(c: Context, apiKey: string | null | undefined, authorization: string | null | undefined): Promise<{ name: string } | Response> {
        const raw = readKey(apiKey, authorization);
        if (raw === null)
            return apiError(c, 401, 'MISSING_API_KEY', 'No API key supplied. Send it in the X-Api-Key header or as a Bearer token.');
        const at = this.now();
        const key = this.db.read((d) => keyByHash(d, hashKey(raw), new Date(at)));
        if (key === undefined) {
            this.countInvalid(at);
            return apiError(c, 401, 'INVALID_API_KEY', 'The API key is not valid. It may have been rotated or deleted.');
        }
        if (!key.enabled) return apiError(c, 403, 'API_KEY_DISABLED', 'This API key has been disabled by an administrator.');
        const wait = this.rate.take(key.id);
        if (wait > 0)
            return apiError(c, 429, 'RATE_LIMITED', `Too many requests for this API key. Wait ${wait} seconds and try again.`, { 'Retry-After': String(wait) });
        if (!this.db.read((d) => moduleOn(d, 'api')))
            return apiError(c, 404, 'API_DISABLED', 'The Public API is turned off. An administrator can enable it under Settings > Modules.');
        await this.touch(key.id, key.lastUsedAt, at);
        return { name: key.name };
    }

    // As PublicApiFilter: when it was never used or more than a minute ago. A busy database does not fail the request: the
    // next one touches it.
    private async touch(id: number, lastUsedAt: string | null, at: number): Promise<void> {
        // A date that cannot be read is written anew
        if (at - (lastUsedAt === null ? Number.NaN : efTime(lastUsedAt)) <= TOUCH_INTERVAL_MS) return;
        try {
            await this.db.write((d) => run(d, 'UPDATE "ApiKeys" SET "LastUsedAt" = ? WHERE "Id" = ?', efDate(new Date(at)), int(id)),
                { deadlineMs: TOUCH_DEADLINE_MS });
        } catch (error) {
            this.log('debug', 'the last use of an API key was not saved', { error: errorText(error) });
        }
    }

    private countInvalid(at: number): void {
        this.invalid += 1;
        if (at - this.warned < WARN_EVERY_MS) return;
        this.log('warn', 'Public API requests with a key that is not valid', { count: this.invalid });
        [this.invalid, this.warned] = [0, at];
    }
}

/** The body of /internal/apikey/check: two texts or nulls; anything else is null (400). */
async function checkBody(c: Context): Promise<{ apiKey: string | null; authorization: string | null } | null> {
    let value: unknown;
    try {
        value = await c.req.json();
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { apiKey = null, authorization = null } = value as Record<string, unknown>;
    const text = (v: unknown) => v === null || typeof v === 'string';
    return text(apiKey) && text(authorization) ? { apiKey: apiKey as string | null, authorization: authorization as string | null } : null;
}

export function registerCheckRoute(app: Hono, keys: KeyCheck | null): void {
    app.post(CHECK_PATH, async (c) => {
        if (keys === null) return empty(c, 503);
        const body = await checkBody(c);
        if (body === null) return empty(c, 400);
        const result = await keys.check(c, body.apiKey, body.authorization);
        return result instanceof Response ? result
            : c.body(toJson({ ok: true, name: result.name }, 'default'), 200, { 'Content-Type': 'application/json; charset=utf-8' });
    });
}
