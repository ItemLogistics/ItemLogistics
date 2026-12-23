// A webhook delivery (#65 step 6), as WebhookService.cs sent it until step 6c: POST to the endpoint's URL, the body as
// application/json in UTF-8, User-Agent "InventoryStore/1.0 (webhooks)", X-InventoryStore-Event, and
// X-InventoryStore-Signature "sha256=<lower-case hex HMAC-SHA256 of the body>" when the endpoint has a secret. New:
// X-ItemLogistics-Delivery, the delivery's Key, the same on every attempt, so a receiver can drop a duplicate. The
// secret is read at each send, so a changed secret applies to a retry.
import { createHmac } from 'node:crypto';
import { hostOf, type Post } from '../../lib/outbound/http.ts';
import { isBlank } from '../render.ts';
import { sendMs } from '../rules.ts';
import type { Endpoint } from '../settings.ts';

export const USER_AGENT = 'InventoryStore/1.0 (webhooks)';

export const signature = (body: string, secret: string): string =>
    `sha256=${createHmac('sha256', Buffer.from(secret, 'utf8')).update(body, 'utf8').digest('hex')}`;

export function webhookPost(endpoint: Endpoint, event: string, body: string, key: string, second: number, limitMs?: number): Post {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8', 'User-Agent': USER_AGENT, 'X-InventoryStore-Event': event,
    };
    if (!isBlank(endpoint.secret)) headers['X-InventoryStore-Signature'] = signature(body, endpoint.secret!);
    headers['X-ItemLogistics-Delivery'] = key;
    return { url: endpoint.url, headers, body, timeoutMs: sendMs('webhook', second, limitMs) };
}

/** The target in a log line: the endpoint's id and host, never its path or query. */
export const webhookName = (endpoint: Pick<Endpoint, 'id' | 'url'>): string => `endpoint ${endpoint.id} (${hostOf(endpoint.url)})`;
