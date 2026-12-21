// The password hashes of Users.PasswordHash (#65 step 8h), as PasswordHasher.cs makes and checks them: PBKDF2 with
// SHA-256, 100,000 rounds, a salt of 16 random bytes and a key of 32 bytes, stored as "base64(salt):base64(key)". The
// .NET app (Settings, the local admin reset) and the release before go on checking the hashes made here, and the other
// way round, so the format stays exactly this one until a later step adds a marker for more rounds.
//
// The work runs on the thread pool (crypto.pbkdf2), never on the event loop. Every hash of the pages takes a turn first
// (hash-turns.ts).
import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const ROUNDS = 100_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const derive = promisify(pbkdf2);

// Convert.FromBase64String: white space inside is skipped, the rest must be base64 with its padding. Anything else is
// null (the .NET app throws there; here it is a wrong password).
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
function fromBase64(text: string): Buffer | null {
    const bare = text.replace(/[ \t\r\n]/g, '');
    return BASE64.test(bare) ? Buffer.from(bare, 'base64') : null;
}

/** The key of a password with this salt; the text as UTF-8, a lone surrogate as U+FFFD, as .NET encodes it. */
const keyOf = (password: string, salt: Buffer): Promise<Buffer> => derive(Buffer.from(password, 'utf8'), salt, ROUNDS, KEY_BYTES, 'sha256');

/** A new hash of the password, with a new salt. */
export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    return `${salt.toString('base64')}:${(await keyOf(password, salt)).toString('base64')}`;
}

/**
 * Whether the password matches the stored hash. A stored text without exactly one ':' or with a part that is not
 * base64 never matches; the keys are compared in constant time, and one of another length never matches.
 */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
    const parts = stored.split(':');
    const salt = parts.length === 2 ? fromBase64(parts[0]!) : null;
    const expected = parts.length === 2 ? fromBase64(parts[1]!) : null;
    if (salt === null || expected === null) return false;
    const actual = await keyOf(password, salt);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// A hash nobody's password matches, made at the start: an unknown or suspended name costs the same work as a known one,
// so the answer's time does not tell which names exist.
const DUMMY = `${randomBytes(SALT_BYTES).toString('base64')}:${randomBytes(KEY_BYTES).toString('base64')}`;

/** The work of verifyPassword for a name that has no account to check: always false. */
export async function dummyVerify(password: string): Promise<false> {
    await verifyPassword(DUMMY, password);
    return false;
}
