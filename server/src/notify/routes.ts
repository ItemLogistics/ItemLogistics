// The routes of the notifications (#65 step 6), behind the internal key like every route of app.ts (the webhook endpoints
// of the Settings page are in modules/webhooks/endpoints.ts):
//   - POST /api/ntfy/test and POST /api/webhooks/{id}/test, the Test buttons of the Settings page. Node answers them as
//     the .NET handlers did (Program.cs before step 6c). The front passes them on and checks
//     the sign-in, the Admin role and the CSRF token first, and Node checks the role again (403). Test sends are
//     synchronous, never queued, and ignore a target's pause or back-off; one that gets through opens the target again.
// The test mail and the mail settings are in modules/email/mail-routes.ts (#12).
// Without the queue tables (no --db) every route answers 503.
import type { Context, Hono } from 'hono';
import { eventOrWarning, type AuditEvent } from '../audit/events.ts';
import { whoOf } from '../audit/who.ts';
import { newKey, targetUp } from '../db/notify-queue.ts';
import { efDate, int, run, type Db } from '../db/db.ts';
import { empty, ok, routeInt } from '../lib/answers.ts';
import { dbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { isBusy, type Log } from '../signin/store.ts';
import { language, roles } from '../visitor.ts';
import { NTFY_TARGET, ntfyName, ntfyPost } from './adapters/ntfy.ts';
import { webhookName, webhookPost } from './adapters/webhook.ts';
import { post } from '../lib/outbound/http.ts';
import { envelope, TEST_DATA, testPush } from './render.ts';
import { LOCK_WAIT_MS, type NotifyContext } from './sender.ts';
import { endpoint, ntfyConfigured, ntfySettings } from './settings.ts';

/** The most the answer of a test waits for its entry in the audit history. */
export const TEST_ENTRY_MS = 2_000;

export function registerNotifyRoutes(app: Hono, ctx: NotifyContext | null, texts: Texts, log: Log): void {
    const read = <T>(body: (db: Db) => T): T => dbAccess(ctx!.place).read(body);
    // After a test that got through: a write tried as the sender's (lib/db-access.ts, 5 ms a try, the event loop free in
    // between), for up to waitMs: the opening of a target 50 ms, the status of a webhook test, which the page shows
    // next, 2 s (a sign-in's wait, as .NET's save waited for it; nothing holds the stock changes' Gate for this route).
    // When still busy it is left out and logged.
    const write = async (c: Context, what: string, body: (db: Db) => void, waitMs = LOCK_WAIT_MS): Promise<void> => {
        try {
            await dbAccess(ctx!.place).write(whoOf(c), body, { deadlineMs: waitMs });
        } catch (error) {
            log(isBusy(error) ? 'warn' : 'error', `${what} not written`, { event: 'notify-test', error: errorText(error) });
        }
    };
    /** The entry of a test that was answered. */
    const tell = (c: Context, event: Omit<AuditEvent, 'action'>): Promise<boolean> =>
        eventOrWarning(dbAccess(ctx!.place), whoOf(c), { ...event, action: 'TestSent' }, log, TEST_ENTRY_MS);
    const admin = (c: Context): boolean => roles(c)?.includes('Admin') ?? false;

    // As Program.cs answered before 6c: Results.Ok(new { ok, code }), code 0 without a topic or without an answer.
    app.post('/api/ntfy/test', async (c) => {
        if (ctx === null) return empty(c, 503);
        if (!admin(c)) return empty(c, 403);
        const settings = read(ntfySettings);
        if (!ntfyConfigured(settings)) return ok(c, { ok: false, code: 0 });
        const answer = await post(ntfyPost(settings, testPush(texts.translator(settings.language)), ctx.second, ctx.limitMs), ctx.outbound);
        if ('error' in answer) {
            log('warn', 'ntfy test failed', { event: 'notify-test', target: ntfyName(settings), result: answer.error });
            return ok(c, { ok: false, code: 0 });
        }
        if (answer.status < 300) await write(c, 'target state', (db) => void targetUp(db, `ntfy:${NTFY_TARGET}`));
        await tell(c, { values: { channel: 'ntfy', status: answer.status } });
        return ok(c, { ok: answer.status < 300, code: answer.status });
    });

    // As Program.cs and WebhookService.SendTestAsync did before 6c: 404 with the module off (lib/module-guard.ts); the event
    // "test" to the endpoint, enabled or not; LastStatus and LastSentAt written when it answered; { ok, status, error }.
    app.post('/api/webhooks/:id/test', async (c) => {
        if (ctx === null) return empty(c, 503);
        if (!admin(c)) return empty(c, 403);
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const target = read((db) => endpoint(db, id));
        const t = texts.translator(language(c));
        if (target === undefined) return ok(c, { ok: false, status: 0, error: t('Endpoint not found.') });
        const body = envelope('test', ctx.now(), TEST_DATA);
        const answer = await post(webhookPost(target, 'test', body, newKey(), ctx.second, ctx.limitMs), ctx.outbound);
        if ('error' in answer) {
            log('warn', 'webhook test failed', { event: 'notify-test', target: webhookName(target), result: answer.error });
            return ok(c, { ok: false, status: 0, error: answer.error });
        }
        const sentAt = efDate(new Date(ctx.now()));
        await write(c, 'webhook status', (db) => {
            run(db, 'UPDATE WebhookEndpoints SET LastStatus = ?, LastSentAt = ? WHERE Id = ?', String(answer.status), sentAt, int(id));
            if (answer.status < 300) targetUp(db, `webhook:${id}`);
        }, 2_000);
        await tell(c, { about: { type: 'WebhookEndpoint', id }, values: { channel: 'webhook', status: answer.status } });
        return ok(c, { ok: answer.status < 300, status: answer.status, error: null });
    });
}
