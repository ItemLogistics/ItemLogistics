// The two halves of the sender's work on one notification (#65 step 6), between the database and the adapters:
//   - plan: what a new row of Notifications becomes at fan-out (render.ts with the settings as they are then): one ntfy
//     delivery for a notice that is switched on, one webhook delivery per enabled endpoint that subscribes to an event.
//   - resolve and send: a claimed delivery with what it needs at send time (the server, topic and token of ntfy, the
//     endpoint and its secret), or the reason it is dropped (endpoint deleted or disabled, module off, topic cleared, no
//     user left who gets mail at this address);
//     then the send itself and what its answer means (rules.ts).
// Secrets are read here, at each send, and kept only for that send.
import type { Delivery, NotificationRow, Plan } from '../db/notify-queue.ts';
import type { Db } from '../db/db.ts';
import { mailFingerprint, mailOutcome, mailReady, sendMail, type Message } from './adapters/mail/index.ts';
import { NTFY_TARGET, ntfyFingerprint, ntfyName, ntfyPost } from './adapters/ntfy.ts';
import { webhookName, webhookPost } from './adapters/webhook.ts';
import { post } from '../lib/outbound/http.ts';
import { mailUsers } from './mail-people.ts';
import { BadRow, envelope, noticePush, subscribes, type Push } from './render.ts';
import { classify, MAX_AGE_S, MAX_PAYLOAD_CHARS, ms, TOO_OLD_S, type Outcome } from './rules.ts';
import { isOn } from '../modules/registry.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import type { NotifyContext } from './sender.ts';
import {
    enabledEndpoints, endpoint, mailSettings, ntfyConfigured, ntfySettings, type Endpoint, type MailSettings, type NtfySettings,
} from './settings.ts';

/** The plan of the fan-out, with the settings read once per batch on the fan-out's connection. The pushes are in English without texts. */
export function planner(db: Db, now: number, second: number, texts?: Texts): (row: NotificationRow) => Plan {
    let ntfy: NtfySettings | undefined;
    let hooks: { on: boolean; endpoints: Endpoint[] } | undefined;
    return (row) => {
        if (row.Kind === 'mail') return { deliveries: [] }; // the anchor of mails planned with it (#13)
        if (row.CreatedAt < now - ms(TOO_OLD_S, second)) return { skipped: 'too-old' };
        if (typeof row.Payload !== 'string' || row.Payload.length > MAX_PAYLOAD_CHARS) throw new BadRow('payload too large');
        let payload: unknown;
        try {
            payload = JSON.parse(row.Payload);
        } catch {
            throw new BadRow('payload is not JSON');
        }
        if (row.Kind === 'notice') {
            ntfy ??= ntfySettings(db);
            if (!ntfyConfigured(ntfy)) return { deliveries: [] };
            const push = noticePush(row.Name, payload, ntfy.on, texts?.translator(ntfy.language));
            const notAfter = row.CreatedAt + ms(MAX_AGE_S.ntfy, second);
            return { deliveries: push === null ? [] : [{ channel: 'ntfy', target: NTFY_TARGET, body: JSON.stringify(push), notAfter }] };
        }
        if (row.Kind === 'event') {
            hooks ??= isOn(db, 'webhooks') ? { on: true, endpoints: enabledEndpoints(db) } : { on: false, endpoints: [] };
            const body = envelope(row.Name, row.CreatedAt, row.Payload);
            const notAfter = row.CreatedAt + ms(MAX_AGE_S.webhook, second);
            return { deliveries: hooks.endpoints.filter((e) => subscribes(e.events, row.Name)).map((e) => ({ channel: 'webhook', target: String(e.id), body, notAfter })) };
        }
        throw new BadRow('unknown kind');
    };
}

/** A claimed delivery with what its send needs, or the reason it is dropped instead. */
export type Resolved =
    | { readonly channel: 'ntfy'; readonly name: string; readonly fingerprint: string; readonly settings: NtfySettings; readonly push: Push }
    | { readonly channel: 'webhook'; readonly name: string; readonly fingerprint: null; readonly endpoint: Endpoint; readonly event: string; readonly body: string }
    | { readonly channel: 'mail'; readonly name: string; readonly fingerprint: string; readonly settings: MailSettings; readonly message: Message }
    | { readonly drop: string };

function parsed<T>(body: string | null): T | undefined {
    try {
        return body === null ? undefined : (JSON.parse(body) as T);
    } catch {
        return undefined;
    }
}

/** What a delivery needs at send time, read on the claim's connection. */
export function resolve(db: Db, row: Delivery): Resolved {
    switch (row.Channel) {
        case 'ntfy': {
            const settings = ntfySettings(db);
            if (!ntfyConfigured(settings)) return { drop: 'not-configured' };
            const push = parsed<Push>(row.Body);
            if (push === undefined) return { drop: 'bad-row' };
            return { channel: 'ntfy', name: ntfyName(settings), fingerprint: ntfyFingerprint(settings), settings, push };
        }
        case 'webhook': {
            if (!isOn(db, 'webhooks')) return { drop: 'module-off' };
            const target = /^[0-9]{1,10}$/.test(row.Target) ? endpoint(db, Number(row.Target)) : undefined;
            if (target === undefined || !target.enabled) return { drop: 'endpoint-gone' };
            const event = parsed<{ event?: unknown }>(row.Body)?.event;
            if (typeof event !== 'string' || row.Body === null) return { drop: 'bad-row' };
            return { channel: 'webhook', name: webhookName(target), fingerprint: null, endpoint: target, event, body: row.Body };
        }
        case 'mail': {
            if (!isOn(db, 'email')) return { drop: 'module-off' };
            const settings = mailSettings(db);
            if (!mailReady(settings)) return { drop: 'not-configured' };
            // A mail to users (#13) goes while any active one with a ticked role has this address: two may share it
            const address = row.Target.toLowerCase();
            if (row.Recipient !== null && !mailUsers(db).some((u) => u.address.toLowerCase() === address)) return { drop: 'recipient-gone' };
            const message = parsed<Message>(row.Body);
            if (message === undefined) return { drop: 'bad-row' };
            return { channel: 'mail', name: 'mail', fingerprint: mailFingerprint(settings), settings, message };
        }
        default:
            return { drop: 'unknown-channel' };
    }
}

/** What a send gave: the outcome for the row and target, and the status for WebhookEndpoints ("error" without one). */
export interface Sent {
    readonly outcome: Outcome;
    readonly status: string;
}

/** Sends a resolved delivery once. */
export async function send(r: Exclude<Resolved, { drop: string }>, key: string, options: Pick<NotifyContext, 'second' | 'limitMs' | 'outbound'>): Promise<Sent> {
    if (r.channel === 'mail') {
        const result = await sendMail(r.settings, r.message, { ...options, key });
        return { outcome: mailOutcome(result), status: result.status > 0 ? String(result.status) : 'error' };
    }
    const request = r.channel === 'ntfy' ? ntfyPost(r.settings, r.push, options.second, options.limitMs)
        : webhookPost(r.endpoint, r.event, r.body, key, options.second, options.limitMs);
    const answer = await post(request, options.outbound);
    return { outcome: classify(r.channel, answer), status: 'status' in answer ? String(answer.status) : 'error' };
}
