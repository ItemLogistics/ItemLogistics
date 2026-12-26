// The settings of HTTPS in AppSettings (#65 step 12). The front reads HTTPS
// once at the start, and never behind a proxy, which has the certificate itself.
import type { Db } from '../db/db.ts';
import { openDb } from '../db/open.ts';
import type { At } from '../db/place.ts';
import { tryParseInt } from '../lib/dotnet-number.ts';
import { setting } from '../lib/settings.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';

export const HTTPS_PORT = 443;

export interface HttpsSettings {
    readonly enabled: boolean;
    /** "manual" (the file https.pfx) or "letsencrypt" */
    readonly mode: string;
    readonly port: number;
    /** The password of https.pfx and of the Let's Encrypt files; null: none. Never logged. */
    readonly certPassword: string | null;
    readonly domain: string | null;
    readonly letsencrypt: { readonly email: string | null; readonly tos: boolean };
}

export const HTTPS_OFF: HttpsSettings = {
    enabled: false, mode: 'manual', port: HTTPS_PORT, certPassword: null, domain: null, letsencrypt: { email: null, tos: false },
};

const text = (db: Db, key: string): string | null => setting(db, key) ?? null;

export function httpsSettings(db: Db): HttpsSettings {
    const port = tryParseInt(text(db, 'https.port'));
    return {
        enabled: text(db, 'https.enabled') === 'true',
        mode: text(db, 'https.mode') ?? 'manual',
        // A number that is no port would end every start
        port: port !== null && port >= 1 && port <= 65_535 ? port : HTTPS_PORT,
        certPassword: text(db, 'https.cert.password'),
        domain: text(db, 'https.domain'),
        letsencrypt: { email: text(db, 'https.letsencrypt.email'), tos: text(db, 'https.letsencrypt.tos') === 'true' },
    };
}

/** The HTTPS settings of the database for the start; when they cannot be read, one warning and HTTPS is off. */
export function loadHttpsSettings(at: At, log: Log): HttpsSettings {
    try {
        const db = openDb(at, { readOnly: true, timeoutMs: 2_000 });
        try {
            return httpsSettings(db);
        } finally {
            db.close();
        }
    } catch (error) {
        log('warn', 'the HTTPS settings cannot be read: HTTPS is off', { error: errorText(error) });
        return HTTPS_OFF;
    }
}
