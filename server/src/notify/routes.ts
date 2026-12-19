// The routes of the notifications (#65 step 6), behind the internal key like every route of app.ts (the webhook endpoints
// of the Settings page are in endpoints.ts):
//   - POST /api/ntfy/test and POST /api/webhooks/{id}/test, the Test buttons of the Settings page. Node answers them as
//     the .NET handlers did (Program.cs before step 6c). The .NET app forwards them (NodeHostRules) and checks
//     the sign-in, the Admin role and the CSRF token first, and Node checks the role again (403). Test sends are
//     synchronous, never queued, and ignore a target's pause or back-off; one that gets through opens the target again.
//   - POST /internal/mail/send and /internal/mail/ready, which the .NET app's EmailSender calls: one mail
//     sent at once, and whether mail is configured. Nothing of a mail is stored; a failure is logged with its reason and
//     Mailjet's message, in which the recipient is replaced by <recipient> (Mailjet's messages quote it).
// Without the queue tables (no --db) every route answers 503.
import { setTimeout as sleep } from 'node:timers/promises';
import type { Context, Hono } from 'hono';
import { newKey, targetUp } from '../db/notify-queue.ts';
import { efDate, int, openDb, run, withImmediate, type Db } from '../db/sqlite.ts';
import { toJson, type Json } from '../lib/dotnet-json.ts';
import { empty } from '../lib/empty.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { isBusy, type Log } from '../signin/store.ts';
import { language, roles } from '../visitor.ts';
import { mailReady, sendMail, type MailResult } from './adapters/mail/index.ts';
import { NTFY_TARGET, ntfyName, ntfyPost } from './adapters/ntfy.ts';
import { webhookName, webhookPost } from './adapters/webhook.ts';
import { post } from './http.ts';
import { envelope, isBlank, TEST_DATA, TEST_PUSH } from './render.ts';
import { shortResult } from './rules.ts';
import { LOCK_TRY_MS, LOCK_WAIT_MS, type NotifyContext } from './sender.ts';
import { endpoint, mailSettings, moduleOn, ntfyConfigured, ntfySettings } from './settings.ts';

/** A mail's body: at most 1 MiB; the address at most 320 characters, one address only. */
const MAX_MAIL_CHARS = 1024 * 1024;
const MAX_ADDRESS = 320;

/** An answer as Results.Ok (or Results.BadRequest) writes it: System.Text.Json's default encoder, application/json; charset=utf-8. */
export const ok = (c: Context, value: Json, status: 200 | 400 = 200): Response =>
    c.body(toJson(value, 'default'), status, { 'Content-Type': 'application/json; charset=utf-8' });

/** An {id:int} route value as ASP.NET reads it (int.TryParse with NumberStyles.Integer): null when it is no int. */
export function routeInt(text: string): number | null {
    if (!/^[\t-\r ]*[+-]?[0-9]+[\t-\r ]*$/.test(text)) return null;
    const value = Number(text.trim());
    return Number.isSafeInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647 ? value : null;
}

/** A body that is a JSON object with exactly these fields, each a string (or nothing for {}), within maxChars. */
async function fields(c: Context, names: readonly string[], maxChars: number): Promise<Record<string, string> | undefined> {
    const raw = await c.req.text();
    if (raw.length > maxChars) return undefined;
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return undefined;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const given = Object.keys(value);
    const record = value as Record<string, unknown>;
    if (given.length !== names.length || !names.every((n) => Object.hasOwn(record, n) && typeof record[n] === 'string')) return undefined;
    return record as Record<string, string>;
}

// One recipient (brief 6.2): not blank, no second address, no line break. Anything else goes to Mailjet, as EmailSender
// sent it, and Mailjet's error comes back. A refused address is answered after the check that mail is set up, which
// EmailSender made first.
const REFUSED: MailResult = { reason: 'refused', status: 0, message: null, field: null };
const isAddress = (to: string): boolean => to.length <= MAX_ADDRESS && !isBlank(to) && !/[\r\n,;]/.test(to);

export function registerNotifyRoutes(app: Hono, ctx: NotifyContext | null, texts: Texts, log: Log): void {
    const read = <T>(body: (db: Db) => T): T => {
        const db = openDb(ctx!.file, { timeoutMs: 2_000 });
        try {
            return body(db);
        } finally {
            db.close();
        }
    };
    // After a test that got through: a write tried as the sender's (sender.ts LOCK_TRY_MS): each try blocks the event
    // loop at most 5 ms, and the tries go on with the event loop free in between, for up to waitMs: the opening of a
    // target 50 ms, the status of a webhook test, which the page shows next, 2 s (a sign-in's wait, as .NET's save waited
    // for it; nothing holds the stock changes' Gate for this route). When still busy it is left out and logged.
    const write = async (what: string, body: (db: Db) => void, waitMs = LOCK_WAIT_MS): Promise<void> => {
        const until = performance.now() + waitMs;
        for (;;) {
            try {
                const db = openDb(ctx!.file, { timeoutMs: LOCK_TRY_MS });
                try {
                    withImmediate(db, () => body(db), 0);
                } finally {
                    db.close();
                }
                return;
            } catch (error) {
                if (isBusy(error) && performance.now() < until) {
                    await sleep(LOCK_TRY_MS);
                    continue;
                }
                log(isBusy(error) ? 'warn' : 'error', `${what} not written`, { event: 'notify-test', error: errorText(error) });
                return;
            }
        }
    };
    const admin = (c: Context): boolean => roles(c)?.includes('Admin') ?? false;

    // As Program.cs answered before 6c: Results.Ok(new { ok, code }), code 0 without a topic or without an answer.
    app.post('/api/ntfy/test', async (c) => {
        if (ctx === null) return empty(c, 503);
        if (!admin(c)) return empty(c, 403);
        const settings = read(ntfySettings);
        if (!ntfyConfigured(settings)) return ok(c, { ok: false, code: 0 });
        const answer = await post(ntfyPost(settings, TEST_PUSH, ctx.second), ctx.outbound);
        if ('error' in answer) {
            log('warn', 'ntfy test failed', { event: 'notify-test', target: ntfyName(settings), result: answer.error });
            return ok(c, { ok: false, code: 0 });
        }
        if (answer.status < 300) await write('target state', (db) => void targetUp(db, `ntfy:${NTFY_TARGET}`));
        return ok(c, { ok: answer.status < 300, code: answer.status });
    });

    // As Program.cs and WebhookService.SendTestAsync did before 6c: 404 with the module off; the event "test" to the endpoint, enabled
    // or not; LastStatus and LastSentAt written when it answered; { ok, status, error }.
    app.post('/api/webhooks/:id/test', async (c) => {
        if (ctx === null) return empty(c, 503);
        if (!admin(c)) return empty(c, 403);
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const { on, target } = read((db) => ({ on: moduleOn(db, 'webhooks'), target: endpoint(db, id) }));
        if (!on) return empty(c, 404);
        const t = texts.translator(language(c));
        if (target === undefined) return ok(c, { ok: false, status: 0, error: t('Endpoint not found.') });
        const body = envelope('test', ctx.now(), TEST_DATA);
        const answer = await post(webhookPost(target, 'test', body, newKey(), ctx.second), ctx.outbound);
        if ('error' in answer) {
            log('warn', 'webhook test failed', { event: 'notify-test', target: webhookName(target), result: answer.error });
            return ok(c, { ok: false, status: 0, error: answer.error });
        }
        const sentAt = efDate(new Date(ctx.now()));
        await write('webhook status', (db) => {
            run(db, 'UPDATE WebhookEndpoints SET LastStatus = ?, LastSentAt = ? WHERE Id = ?', String(answer.status), sentAt, int(id));
            if (answer.status < 300) targetUp(db, `webhook:${id}`);
        }, 2_000);
        return ok(c, { ok: answer.status < 300, status: answer.status, error: null });
    });

    // { ready }: the chosen transport has what it needs (Mailjet: key, secret key, sender address).
    app.post('/internal/mail/ready', async (c) => {
        if (ctx === null) return empty(c, 503);
        if ((await fields(c, [], 1_024)) === undefined) return empty(c, 400);
        return c.json({ ready: read((db) => mailReady(mailSettings(db))) });
    });

    // One mail, sent once: { reason, status, message, field } (mail/index.ts). The email module is not checked, as
    // EmailSender.SendAsync did not check it either.
    app.post('/internal/mail/send', async (c) => {
        if (ctx === null) return empty(c, 503);
        const input = await fields(c, ['to', 'subject', 'html', 'text'], MAX_MAIL_CHARS);
        if (input === undefined) return empty(c, 400);
        const settings = read(mailSettings);
        const result = !isAddress(input['to']!) && mailReady(settings) ? REFUSED
            : await sendMail(settings, { to: input['to']!, subject: input['subject']!, html: input['html']!, text: input['text']! }, ctx);
        if (result.reason !== 'sent') {
            const message = result.message === null ? null : shortResult(result.message.replaceAll(input['to']!, '<recipient>'));
            log('error', 'mail-failed', { event: 'mail-failed', reason: result.reason, status: result.status, message, field: result.field });
        }
        return c.json(result);
    });
}
