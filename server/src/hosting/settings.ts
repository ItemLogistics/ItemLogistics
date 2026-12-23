// The settings of HTTPS and of the tunnels in AppSettings (#65 step 12). The front reads HTTPS
// once at the start, and never behind a proxy, which has the certificate itself.
import { openDb, type Db } from '../db/sqlite.ts';
import { tryParseInt } from '../lib/dotnet-number.ts';
import { setting } from '../lib/settings.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';

/** The switch of the tunnels on the tab "General", on until it is switched off */
export const TUNNELS_KEY = 'privacy.tunnels';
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

const AUTOSTART = ['quick', 'named', 'localtunnel', 'serveo'] as const;
export type TunnelKind = (typeof AUTOSTART)[number];

export interface TunnelSettings {
    /** The tunnel to start with the server; null: none */
    readonly autostart: TunnelKind | null;
    /** The token of a named tunnel. Never logged. */
    readonly token: string | null;
    /** The public address of a named tunnel */
    readonly url: string | null;
    readonly localtunnelSubdomain: string | null;
    readonly serveoSubdomain: string | null;
}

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

export function tunnelSettings(db: Db): TunnelSettings {
    const autostart = text(db, 'tunnel.autostart');
    return {
        autostart: AUTOSTART.find((kind) => kind === autostart) ?? null,
        token: text(db, 'tunnel.token'),
        url: text(db, 'tunnel.url'),
        localtunnelSubdomain: text(db, 'tunnel.lt.subdomain'),
        serveoSubdomain: text(db, 'tunnel.serveo.subdomain'),
    };
}

/** The HTTPS settings of the database file for the start; when they cannot be read, one warning and HTTPS is off. */
export function loadHttpsSettings(file: string, log: Log): HttpsSettings {
    try {
        const db = openDb(file, { readOnly: true, timeoutMs: 2_000 });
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
