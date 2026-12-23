// The webhook endpoints of the Settings page (#65 step 6d): GET /api/webhooks, POST /api/webhooks and
// POST /api/webhooks/{id}/delete, answered as the .NET handlers answered them (Program.cs before 6d; the answers are
// recorded in tests/contract/expected). The .NET app forwards them (NodeHostRules) after its sign-in, Admin role and
// token checks, and Node checks the role again (403). Since 6d Node is the only writer of WebhookEndpoints; the table
// keeps its shape (current.sql), so the release before reads and writes it as before.
//   - The list: 404 with the module off; every endpoint by id, LastSentAt in the API's date form, never the secret.
//   - A create binds its body as the minimal API bound WebhookInput(Url, Events, Secret), before the module check: a
//     request without a body 400, a content type that is not JSON 415, a body that does not bind 400, all empty; the
//     body read in the charset of the content type as .NET read it (one .NET does not have fails, 500). Then 404 with
//     the module off; an address that cannot be saved 400 {error} in the visitor's language (webhook-url.ts); else
//     the row is inserted as EF inserted it and the answer is {success, id}.
//   - A delete: 404 with the module off; the row is deleted, its open deliveries are dropped (endpoint-gone) and its
//     target state goes, in one transaction; {success: true}, also for an id that does not exist. A delivery being sent
//     right then is left to the sender, which writes how that send went but no target state for the gone endpoint.
// Without the queue tables (no --db) every route answers 503.
import type { Context, Hono } from 'hono';
import { dropTarget, targetUp } from '../db/notify-queue.ts';
import { all, efDate, int, type Db } from '../db/sqlite.ts';
import { apiDate, empty, ok, routeInt } from '../lib/answers.ts';
import { dbAccess } from '../lib/db-access.ts';
import { bindBody } from '../lib/json-body.ts';
import { moduleOn } from '../lib/settings.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import type { Log } from '../signin/store.ts';
import { language, roles } from '../visitor.ts';
import { isBlank, trimNet } from './render.ts';
import { maxLeaseMs } from './rules.ts';
import type { NotifyContext } from './sender.ts';
import { urlRefusal } from './webhook-url.ts';

/** WebhookInput(Url, Events, Secret): three strings, each null when missing, bound by lib/json-body.ts. */
const WEBHOOK_INPUT = { url: 'string?', events: 'string?', secret: 'string?' } as const;

export function registerEndpointRoutes(app: Hono, ctx: NotifyContext | null, texts: Texts, log: Log): void {
    // A create or delete waits up to 12 s for the write lock (lib/db-access.ts): EF waited 30 s (SharedDatabase.BusyTimeoutMs,
    // long enough for a restore), the forwarder gives Node 15 s (NodeForwarding)
    const read = <T>(body: (db: Db) => T): T => dbAccess(ctx!.file).read(body);
    const write = <T>(body: (db: Db) => T): Promise<T> => dbAccess(ctx!.file).write(body);
    const refused = (c: Context): Response | null =>
        ctx === null ? empty(c, 503) : (roles(c)?.includes('Admin') ?? false) ? null : empty(c, 403);
    const moduleOff = (): boolean => !read((db) => moduleOn(db, 'webhooks'));

    app.get('/api/webhooks', (c) => {
        const no = refused(c);
        if (no !== null) return no;
        if (moduleOff()) return empty(c, 404);
        const rows = read((db) => all(db, 'SELECT Id, Url, Events, Secret, Enabled, LastStatus, LastSentAt FROM WebhookEndpoints ORDER BY Id'));
        return ok(c, rows.map((r) => ({
            id: Number(r['Id']), url: String(r['Url']), events: String(r['Events']), enabled: Number(r['Enabled']) !== 0,
            lastStatus: r['LastStatus'] === null ? null : String(r['LastStatus']), lastSentAt: apiDate(r['LastSentAt']),
            signed: !isBlank(r['Secret'] === null ? null : String(r['Secret'])),
        })));
    });

    app.post('/api/webhooks', async (c) => {
        const no = refused(c);
        if (no !== null) return no;
        const t = texts.translator(language(c));
        const input = await bindBody(c, { fields: WEBHOOK_INPUT, phase: 'binding', onError: 'aspnet' }, t, () => (moduleOff() ? empty(c, 404) : null));
        if (input instanceof Response) return input;
        const refusal = urlRefusal(input.url);
        if (refusal === 'not-absolute') return ok(c, { error: t('A valid absolute URL is required.') }, 400);
        if (refusal === 'not-http') return ok(c, { error: t('The URL must start with http:// or https://.') }, 400);
        const id = await write((db) => Number(db.prepare(`INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt, LastStatus,
            LastSentAt) VALUES (?, ?, ?, ?, ?, NULL, NULL)`).run(trimNet(input.url!), isBlank(input.events) ? 'all' : trimNet(input.events!),
        isBlank(input.secret) ? null : trimNet(input.secret!), int(1), efDate(new Date(ctx!.now()))).lastInsertRowid));
        return ok(c, { success: true, id });
    });

    app.post('/api/webhooks/:id/delete', async (c) => {
        const no = refused(c);
        if (no !== null) return no;
        const id = routeInt(c.req.param('id'));
        if (id === null || moduleOff()) return empty(c, 404);
        const dropped = await write((db) => {
            db.prepare('DELETE FROM WebhookEndpoints WHERE Id = ?').run(int(id));
            const count = dropTarget(db, { now: ctx!.now(), leaseMaxMs: maxLeaseMs(ctx!.second, ctx!.limitMs) }, 'webhook', String(id), 'endpoint-gone');
            targetUp(db, `webhook:${id}`);
            return count;
        });
        if (dropped > 0) log('info', 'notify-dropped', { event: 'notify-dropped', reason: 'endpoint-gone', count: dropped });
        return ok(c, { success: true });
    });
}
