// The settings the sender reads (#65 step 6), from the shared database on the caller's connection, each time: the
// Settings page writes them (AppSettings; the mail settings through modules/email/mail-config.ts), and Node caches nothing, so a
// change counts at the next fan-out or send. The keys of the mail settings are in modules/email/module.ts.
import { get, int, all, type Db } from '../db/db.ts';
import { setting } from '../lib/settings.ts';
import { email } from '../modules/email/module.ts';
import { read, readStored } from '../modules/manifest.ts';
import { DEFAULT_LANGUAGE } from '../modules/texts/catalog.ts';
import { isBlank, type NoticeSwitches } from './render.ts';

export interface NtfySettings {
    /** ntfy.server without trailing slashes, https://ntfy.sh without the row (an empty value stays empty, as in .NET). */
    readonly server: string;
    readonly topic: string | null;
    readonly token: string | null;
    readonly on: NoticeSwitches;
    /** The language of the pushes: that of the page when Settings > Notifications was last saved; English without the row */
    readonly language: string;
}

export function ntfySettings(db: Db): NtfySettings {
    const value = (key: string): string | null => setting(db, key) ?? null;
    const on = (name: keyof NoticeSwitches): boolean => setting(db, `ntfy.notify.${name}`) === 'true';
    return {
        server: value('ntfy.server')?.replace(/\/+$/, '') ?? 'https://ntfy.sh',
        topic: value('ntfy.topic'),
        token: value('ntfy.token'),
        on: { checkout: on('checkout'), checkin: on('checkin'), lost: on('lost'), lowstock: on('lowstock'), login: on('login'), software: setting(db, 'ntfy.notify.software') !== 'false' },
        language: value('ntfy.language') ?? DEFAULT_LANGUAGE,
    };
}

/** Pushes go out only with a topic that is not blank. */
export const ntfyConfigured = (s: NtfySettings): boolean => !isBlank(s.topic);

export interface Endpoint {
    readonly id: number;
    readonly url: string;
    readonly events: string;
    readonly secret: string | null;
    readonly enabled: boolean;
}

const endpointOf = (row: Record<string, unknown>): Endpoint => ({
    id: Number(row['Id']), url: String(row['Url']), events: String(row['Events']),
    secret: (row['Secret'] as string | null) ?? null, enabled: Number(row['Enabled']) !== 0,
});

/** The enabled endpoints, as GetEnabledAsync read them (before 6c). */
export const enabledEndpoints = (db: Db): Endpoint[] =>
    all(db, 'SELECT Id, Url, Events, Secret, Enabled FROM WebhookEndpoints WHERE Enabled <> 0 ORDER BY Id').map(endpointOf);

/** One endpoint, enabled or not; undefined when there is no such row. */
export function endpoint(db: Db, id: number): Endpoint | undefined {
    if (!Number.isSafeInteger(id)) return undefined;
    const row = get(db, 'SELECT Id, Url, Events, Secret, Enabled FROM WebhookEndpoints WHERE Id = ?', int(id));
    return row === undefined ? undefined : endpointOf(row);
}

/** The mail server, an own one or a provider's. */
export interface SmtpSettings {
    readonly host: string | null;
    /** null without a stored port or for one that is no whole number. */
    readonly port: number | null;
    /** starttls, tls or none; anything else is not ready. */
    readonly security: string | null;
    readonly user: string | null;
    readonly password: string | null;
}

export interface MailSettings {
    readonly fromAddress: string | null;
    readonly fromName: string | null;
    readonly smtp: SmtpSettings;
}

/** The sender and the mail server (#12) as they are stored: a missing value stays missing, as the mail is not set up then. */
export function mailSettings(db: Db): MailSettings {
    const own = email.own, port = readStored(db, own.port);
    return {
        fromAddress: readStored(db, own.fromAddress),
        fromName: readStored(db, own.fromName),
        smtp: {
            host: readStored(db, own.host),
            port: port !== null && /^[0-9]{1,5}$/.test(port) ? Number(port) : null,
            security: readStored(db, own.security),
            user: readStored(db, own.user),
            password: read(db, own.password),
        },
    };
}
