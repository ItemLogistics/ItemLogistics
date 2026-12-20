// The API keys of the Public API (#65 step 7h), byte for byte as the .NET app made and kept them (ApiKeyCrypto,
// ApiKeyRepository and ApiKeyEndpoints before 7h):
// - A key is "inv_" and 32 random bytes in base64url without padding (47 characters). Only its SHA-256 (lower-case hex
//   of the UTF-8 key) is stored, with its first 8 characters as the prefix an admin tells keys apart by. The key is
//   answered once, by create and rotate.
// - The management routes (Admin; the .NET app checks the sign-in, the role and the token, then forwards):
//     GET  /api/apikeys                      the keys in Id order, with whether the grace of a rotated key still runs
//     POST /api/apikeys                      {name}: a new key
//     POST /api/apikeys/{id:int}/rotate      {graceHours}: a new key; the old one keeps working for 0 to 720 hours
//     POST /api/apikeys/{id:int}/enabled     {enabled}: on or off (an unknown id and {} too: off, success)
//     POST /api/apikeys/{id:int}/delete      success also for an unknown id
//   Each body is bound before the module check, as a typed parameter of the minimal API was: a type that is not JSON
//   415, no or a broken body 400, both empty (.NET's answers in Production; #65 step 10 changes them to #80's JSON).
//   Then the api module (off: 404 without a body), then the checks and texts of ApiKeyEndpoints.
// No log line holds a key, a hash or a prefix (public-api-secrets.test.ts).
import { createHash, randomBytes } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { all, efDate, get, int, run, type Db, type Row } from '../../db/sqlite.ts';
import { apiDate, empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { refused } from '../../lib/guard.ts';
import { bindBody, type Fields } from '../../lib/json-body.ts';
import { moduleOn } from '../../lib/settings.ts';
import { language } from '../../visitor.ts';
import type { Texts } from '../texts/catalog.ts';

export const KEY_PREFIX = 'inv_';
const DISPLAY_PREFIX_LENGTH = 8;
const MAX_NAME_LENGTH = 60;
const MAX_GRACE_HOURS = 24 * 30;
const HOUR = 3_600_000;
const ADMIN = ['Admin'];

/** The SHA-256 of the key's UTF-8 bytes in lower-case hex, as stored in ApiKeys.KeyHash. */
export const hashKey = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');

/** A new key, its hash and its display prefix. */
export function newKey(): { key: string; hash: string; prefix: string } {
    const key = KEY_PREFIX + randomBytes(32).toString('base64url');
    return { key, hash: hashKey(key), prefix: key.slice(0, DISPLAY_PREFIX_LENGTH) };
}

/** Whether a stored previous key still works: PreviousKeyHash set and PreviousKeyExpiresAt later than now (EF's date text). */
export const graceActive = (r: Row, now: Date): boolean =>
    r['PreviousKeyHash'] !== null && r['PreviousKeyExpiresAt'] !== null && String(r['PreviousKeyExpiresAt']) > efDate(now);

function keyJson(r: Row, now: Date) {
    const grace = graceActive(r, now);
    return {
        id: Number(r['Id']), name: String(r['Name']), prefix: String(r['Prefix']), enabled: Number(r['Enabled']) !== 0,
        createdAt: apiDate(r['CreatedAt']), lastUsedAt: apiDate(r['LastUsedAt']), rotatedAt: apiDate(r['RotatedAt']),
        graceActive: grace, graceExpiresAt: grace ? apiDate(r['PreviousKeyExpiresAt']) : null,
    };
}

const listKeys = (db: Db): Row[] => all(db, `SELECT "a"."Id", "a"."CreatedAt", "a"."Enabled", "a"."KeyHash", "a"."LastUsedAt", "a"."Name",
    "a"."Prefix", "a"."PreviousKeyExpiresAt", "a"."PreviousKeyHash", "a"."RotatedAt" FROM "ApiKeys" AS "a" ORDER BY "a"."Id"`);

/** Adds a key as EF did: every column, the ones not set NULL. Its id. */
function insertKey(db: Db, name: string, hash: string, prefix: string, now: Date): number {
    return Number(db.prepare(`INSERT INTO "ApiKeys" ("CreatedAt", "Enabled", "KeyHash", "LastUsedAt", "Name", "Prefix", "PreviousKeyExpiresAt",
        "PreviousKeyHash", "RotatedAt") VALUES (?, 1, ?, NULL, ?, ?, NULL, NULL, NULL)`).run(efDate(now), hash, name, prefix).lastInsertRowid);
}

/**
 * Rotates as ApiKeyRepository.RotateAsync: with a grace the old hash stays as the previous one until now + grace, else
 * no previous key is kept. False when the key does not exist.
 */
function rotateKey(db: Db, id: number, hash: string, prefix: string, graceMs: number, now: Date): boolean {
    const row = get(db, 'SELECT "KeyHash" FROM "ApiKeys" WHERE "Id" = ? LIMIT 1', int(id));
    if (row === undefined) return false;
    const [previous, expires] = graceMs > 0 ? [String(row['KeyHash']), efDate(new Date(now.getTime() + graceMs))] : [null, null];
    run(db, 'UPDATE "ApiKeys" SET "KeyHash" = ?, "Prefix" = ?, "RotatedAt" = ?, "PreviousKeyHash" = ?, "PreviousKeyExpiresAt" = ? WHERE "Id" = ?',
        hash, prefix, efDate(now), previous, expires, int(id));
    return true;
}

/** CreateApiKeyInput(string? Name), RotateApiKeyInput(int GraceHours = 0), SetApiKeyEnabledInput(bool Enabled). */
const CREATE_INPUT = { name: 'string?' } as const;
const ROTATE_INPUT = { graceHours: { type: 'int', default: 0 } } as const;
const ENABLED_INPUT = { enabled: 'bool' } as const;

export function registerKeyRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number): void {
    const moduleOff = (c: Context): Response | null => (db!.read((d) => moduleOn(d, 'api')) ? null : empty(c, 404));
    // The body as a typed parameter binds it: before the module check, a binding error answered as .NET did
    const body = <F extends Fields>(c: Context, fields: F) =>
        bindBody(c, { fields, phase: 'binding', onError: 'aspnet' }, texts.translator(language(c)), () => moduleOff(c));

    app.get('/api/apikeys', (c) => {
        const stop = refused(c, db, ADMIN) ?? moduleOff(c);
        if (stop !== null) return stop;
        const at = new Date(now());
        return ok(c, db!.read(listKeys).map((r) => keyJson(r, at)));
    });

    app.post('/api/apikeys', async (c) => {
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        const input = await body(c, CREATE_INPUT);
        if (input instanceof Response) return input;
        const t = texts.translator(language(c));
        const name = input.name === null ? '' : trimNet(input.name);
        if (name === '') return jsonError(c, 400, t('Give the key a name so you can tell it apart later.'));
        if (name.length > MAX_NAME_LENGTH) return jsonError(c, 400, t('Name must be {0} characters or fewer.', MAX_NAME_LENGTH));
        const { key, hash, prefix } = newKey();
        const id = await db!.write((d) => insertKey(d, name, hash, prefix, new Date(now())));
        return ok(c, { success: true, id, key });
    });

    app.post('/api/apikeys/:id/rotate', async (c) => {
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const input = await body(c, ROTATE_INPUT);
        if (input instanceof Response) return input;
        const graceMs = Math.min(Math.max(input.graceHours, 0), MAX_GRACE_HOURS) * HOUR;
        const { key, hash, prefix } = newKey();
        const t = texts.translator(language(c));
        if (!await db!.write((d) => rotateKey(d, id, hash, prefix, graceMs, new Date(now())))) return jsonError(c, 404, t('Key not found.'));
        // A second clock read, as the .NET handler made
        return ok(c, { success: true, id, key, oldKeyValidUntil: graceMs > 0 ? new Date(now() + graceMs).toISOString() : null });
    });

    app.post('/api/apikeys/:id/enabled', async (c) => {
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const input = await body(c, ENABLED_INPUT);
        if (input instanceof Response) return input;
        await db!.write((d) => run(d, 'UPDATE "ApiKeys" SET "Enabled" = ? WHERE "Id" = ?', input.enabled ? 1 : 0, int(id)));
        return ok(c, { success: true });
    });

    app.post('/api/apikeys/:id/delete', async (c) => {
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const off = moduleOff(c);
        if (off !== null) return off;
        await db!.write((d) => run(d, 'DELETE FROM "ApiKeys" WHERE "Id" = ?', int(id)));
        return ok(c, { success: true });
    });
}
