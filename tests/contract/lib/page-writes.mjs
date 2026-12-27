// What the page writes of phase B need beyond the /api writes (lib/writes.mjs): the checks of the sign-ins a write ends
// or keeps, recorded as booleans (checks), and the backup file of the restore.
//
// A sign-in counts when its jar opens /Inventory (200; a sign-in that no longer counts is sent to /Auth/Login). The
// checks sign users in again with the old and the new password; a sign-in writes Users.LastLoginAt and a Login row of
// ActivityLogs, so the checks run only after the rows were read again, and their sign-ins are in no record.
// renewSignIn makes the server renew a sign-in before a case (renew), in the table Sessions, which no record holds.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Jar, send } from './http.mjs';
import { signIn } from './identities.mjs';
import { POSTGRES, dbFile, openAppDb } from './app-db.mjs';
import { PASSWORD } from './fixtures.mjs';

export const signedIn = async (baseUrl, jar) => (await send(baseUrl, { path: '/Account', jar })).status === 200;
const signsIn = (baseUrl, username, password) => signIn(baseUrl, username, password).then(() => true, () => false);

const HOUR = 3_600_000;

// renewSignIn(baseUrl, dataDir, jar, username): the server renews the sign-in of jar, as it does on a request once 4
// hours have passed since the last renewal (1 hour with "Stay signed in"). The harness moves that renewal 5 hours back
// in Sessions (#65 step 5; the sign-in lasts 8 hours or 30 days after it, so it still counts), then the jar opens
// /Inventory. Fails unless the user has exactly one live sign-in and the server renewed it.
export async function renewSignIn(baseUrl, dataDir, jar, username) {
    const live = 'FROM Sessions WHERE EndedAt IS NULL AND UserId = (SELECT Id FROM Users WHERE Username = ?)';
    const open = () => openAppDb(dbFile(dataDir));
    let db = open();
    try {
        const { changes } = db.prepare(`UPDATE Sessions SET RenewedAt = RenewedAt - ? WHERE Id IN (SELECT Id ${live})`)
            .run(5 * HOUR, username);
        if (changes !== 1) throw new Error(`renewSignIn: ${changes} live sign-ins of ${username}, not one`);
    } finally {
        db.close();
    }
    const since = Date.now();
    if (!(await signedIn(baseUrl, jar))) throw new Error(`renewSignIn: the sign-in of ${username} no longer counts`);
    db = open();
    try {
        if (!(db.prepare(`SELECT RenewedAt AS at ${live}`).get(username)?.at >= since))
            throw new Error(`renewSignIn: the sign-in of ${username} was not renewed`);
    } finally {
        db.close();
    }
}

// A copy of a jar, so that a check can send the cookie the browser had before the answer replaced or removed it.
export function copyJar(jar) {
    const copy = new Jar();
    for (const [name, value] of jar.cookies) copy.cookies.set(name, value);
    return copy;
}

// The checks of the page writes, merged into CHECKS of lib/writes.mjs. Each gets
// { res, before, after, baseUrl, jar, jarBefore, jarUnrenewed, watch, c, dataDir }: jar is the case's own jar (a user of its
// own or a new one), dataDir the data folder, jarBefore a copy of it from before the request, jarUnrenewed one from before the renewal of its
// sign-in (renew: true), watch the second jar of c.user signed in before the request (watch: true), c the case with
// c.user and c.password (the new password it sets).
export const PAGE_CHECKS = {
    // A changed name keeps the sign-ins of the account
    'session-kept': async ({ baseUrl, watch }) => ({ watchedSessionKept: await signedIn(baseUrl, watch) }),
    // A new role ends them; the account signs in again
    'role-changed': async ({ baseUrl, watch, c }) => ({
        watchedSessionEnded: !(await signedIn(baseUrl, watch)),
        signsInAgain: await signsIn(baseUrl, c.user, PASSWORD),
    }),
    // A password set by an admin or through a reset link ends them; only the new password signs in
    'password-set': async ({ baseUrl, watch, c }) => ({
        watchedSessionEnded: !(await signedIn(baseUrl, watch)),
        newPasswordSignsIn: await signsIn(baseUrl, c.user, c.password),
        oldPasswordRefused: !(await signsIn(baseUrl, c.user, PASSWORD)),
    }),
    // The own new password keeps the device that set it and ends the others
    'own-password': async ({ baseUrl, jar, watch, c }) => ({
        ownSessionKept: await signedIn(baseUrl, jar),
        otherSessionEnded: !(await signedIn(baseUrl, watch)),
        newPasswordSignsIn: await signsIn(baseUrl, c.user, c.password),
        oldPasswordRefused: !(await signsIn(baseUrl, c.user, PASSWORD)),
    }),
    // Suspended or deleted: the sign-ins end and the account cannot sign in
    'locked-out': async ({ baseUrl, watch, c }) => ({
        watchedSessionEnded: !(await signedIn(baseUrl, watch)),
        signInRefused: !(await signsIn(baseUrl, c.user, PASSWORD)),
    }),
    'reactivated': async ({ baseUrl, c }) => ({ signsIn: await signsIn(baseUrl, c.user, PASSWORD) }),
    'user-added': async ({ baseUrl, c }) => ({ signsIn: await signsIn(baseUrl, c.user, c.password) }),
    // The sign-in page: the new jar is signed in afterwards
    'signed-in': async ({ baseUrl, jar }) => ({ signedIn: await signedIn(baseUrl, jar) }),
    // The sign-out: the jar is signed out; the cookie it held before, sent again, still counts or not, and so does a
    // copy taken before the server renewed the sign-in (#63: a renewal must not leave a second sign-in behind)
    'signed-out': async ({ baseUrl, jar, jarBefore, jarUnrenewed }) => ({
        signedOut: !(await signedIn(baseUrl, jar)),
        oldCookieStillSignsIn: await signedIn(baseUrl, jarBefore),
        renewedCopyStillSignsIn: await signedIn(baseUrl, jarUnrenewed),
    }),
    // The certificate file of the HTTPS forms (run-direct.sh): whether it exists, its mode, and whether it is the file the
    // case sent, byte for byte
    'cert-file': ({ dataDir, c }) => {
        const file = join(dataDir, 'https.pfx');
        if (!existsSync(file)) return { exists: false };
        const sent = (typeof c.files === 'function' ? c.files({ dataDir }) : c.files)?.certFile;
        return { exists: true, mode: (statSync(file).mode & 0o777).toString(8), ...(sent ? { isSentFile: readFileSync(file).equals(Buffer.from(sent.content)) } : {}) };
    },
    // The restore: the restoring device stays signed in (its account is in the backup), every other sign-in ends, as
    // every account gets a new stamp (left out of the record, see ignore)
    'restored': async ({ baseUrl, jar, watch, before, after }) => {
        const stamp = rows => new Map(rows.tables.Users.map(u => [u.Id, u.SecurityStamp]));
        const was = stamp(before), now = stamp(after);
        return {
            ownSessionKept: await signedIn(baseUrl, jar),
            otherSessionEnded: !(await signedIn(baseUrl, watch)),
            everyStampChanged: now.size === was.size && [...now].every(([id, s]) => s && s !== was.get(id)),
        };
    },
};

// backupOf(dataDir, change): a backup of the live database as the page of a restore sends it, the plain body, made in
// a throwaway file with VACUUM INTO (the database opened read-only, the server keeps running), then changed by
// change(db) so that the restore has something to bring back. The file is removed again. With PostgreSQL there is no backup of the live
// database, and a restore is refused: the page is sent a SQLite file without the app's tables then.
export function backupOf(dataDir, change) {
    const file = join(dataDir, 'contract-restore.db');
    rmSync(file, { force: true });
    if (!POSTGRES) {
        const live = openAppDb(dbFile(dataDir), { readOnly: true });
        try {
            live.prepare('VACUUM INTO ?').run(file);
        } finally {
            live.close();
        }
    }
    const copy = new DatabaseSync(file);
    try {
        if (POSTGRES) copy.exec('CREATE TABLE "Other" ("Id" INTEGER PRIMARY KEY)');
        else change(copy);
    } finally {
        copy.close();
    }
    const content = readFileSync(file);
    rmSync(file, { force: true });
    return { body: { type: 'application/octet-stream', content } };
}
