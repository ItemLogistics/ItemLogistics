// The settings the sender reads (#65 step 6), from the shared database on the caller's connection, each time: the
// .NET Settings page writes them (AppSettings), and Node caches nothing, so a change counts at the next fan-out or
// send. The module switches are read by lib/settings.ts moduleOn.
import { get, int, all, type Db } from '../db/sqlite.ts';
import { setting } from '../lib/settings.ts';
import { isBlank, type NoticeSwitches } from './render.ts';

export interface NtfySettings {
    /** ntfy.server without trailing slashes, https://ntfy.sh without the row (an empty value stays empty, as in .NET). */
    readonly server: string;
    readonly topic: string | null;
    readonly token: string | null;
    readonly on: NoticeSwitches;
}

export function ntfySettings(db: Db): NtfySettings {
    const value = (key: string): string | null => setting(db, key) ?? null;
    const on = (name: keyof NoticeSwitches): boolean => setting(db, `ntfy.notify.${name}`) === 'true';
    return {
        server: value('ntfy.server')?.replace(/\/+$/, '') ?? 'https://ntfy.sh',
        topic: value('ntfy.topic'),
        token: value('ntfy.token'),
        on: { checkout: on('checkout'), checkin: on('checkin'), lost: on('lost'), lowstock: on('lowstock'), login: on('login') },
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

/** The keys of the email module (EmailSender's constants) and the transport (absent or blank: Mailjet; SMTP is #12). */
export const MAIL_KEYS = {
    transport: 'module.email.transport',
    apiKey: 'module.email.mailjetApiKey',
    secretKey: 'module.email.mailjetSecretKey',
    fromAddress: 'module.email.fromAddress',
    fromName: 'module.email.fromName',
} as const;

export interface MailSettings {
    readonly transport: string;
    readonly apiKey: string | null;
    readonly secretKey: string | null;
    readonly fromAddress: string | null;
    readonly fromName: string | null;
}

export function mailSettings(db: Db): MailSettings {
    const value = (key: string): string | null => setting(db, key) ?? null;
    return {
        transport: isBlank(value(MAIL_KEYS.transport)) ? 'mailjet' : value(MAIL_KEYS.transport)!,
        apiKey: value(MAIL_KEYS.apiKey),
        secretKey: value(MAIL_KEYS.secretKey),
        fromAddress: value(MAIL_KEYS.fromAddress),
        fromName: value(MAIL_KEYS.fromName),
    };
}
