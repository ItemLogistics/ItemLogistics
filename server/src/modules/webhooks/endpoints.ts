// The webhook endpoints of the Settings page (#65 step 6d): GET /api/webhooks, POST /api/webhooks, POST /api/webhooks/{id}
// and POST /api/webhooks/{id}/delete; all but the change of one are answered as the .NET handlers answered them (the
// answers are recorded in tests/contract/expected). The front passes them on after its sign-in, Admin role and
// token checks, and Node checks the role again (403). Since 6d Node is the only writer of WebhookEndpoints; the table
// keeps its shape (current.sql), so the release before reads and writes it as before.
//   - While the module webhooks is off each answers 404 without a body, before a body is read (lib/module-guard.ts).
//   - The list: every endpoint by id, LastSentAt in the API's date form, never the secret.
//   - A create binds its body as the minimal API bound WebhookInput(Url, Events, Secret): a request without a body 400,
//     a content type that is not JSON 415, a body that does not bind 400, all empty; the body read in the charset of the
//     content type as .NET read it (one .NET does not have fails, 500). An address that cannot be saved 400 {error} in the
//     visitor's language (notify/webhook-url.ts); else the row is inserted as EF inserted it and the answer is {success, id}.
//   - A change (POST /api/webhooks/{id}) binds the same body and Enabled: a field that is missing or null stays as it is,
//     blank events become "all", a blank secret removes the signature. Refused as a create, 404 {error} without the row.
//     A new address forgets the last status. Switched off, the open deliveries are dropped as with a delete; else a new
//     address or secret lets the waiting ones go at once, in their order (db/notify-queue.ts webhookUp), and the
//     one being sent right then, too, if it did not arrive (notify/outcome.ts asOfNow). One transaction.
//   - A delete: the row is deleted, its open deliveries are dropped (endpoint-gone) and its target state goes, in one
//     transaction; {success: true}, also for an id that does not exist. A delivery being sent right then is left to the
//     sender, which writes how that send went but no target state for the gone endpoint.
// Without the queue tables (no --db) every route answers 503.
import type { Context, Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import { dropTarget, targetUp, webhookUp } from '../../db/notify-queue.ts';
import { all, efDate, insert, int, run, type Db } from '../../db/db.ts';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { dbAccess } from '../../lib/db-access.ts';
import { bindBody } from '../../lib/json-body.ts';
import type { Texts, Translate } from '../texts/catalog.ts';
import type { Log } from '../../signin/store.ts';
import { language, roles } from '../../visitor.ts';
import { isBlank, trimNet } from '../../notify/render.ts';
import { maxLeaseMs } from '../../notify/rules.ts';
import type { NotifyContext } from '../../notify/sender.ts';
import { endpoint } from '../../notify/settings.ts';
import { urlRefusal } from '../../notify/webhook-url.ts';

/** WebhookInput(Url, Events, Secret): three strings, each null when missing, bound by lib/json-body.ts. */
const WEBHOOK_INPUT = { url: 'string?', events: 'string?', secret: 'string?' } as const;
/** A change: what is missing or null stays as it is. */
const WEBHOOK_CHANGE = { ...WEBHOOK_INPUT, enabled: 'bool?' } as const;

/** Why an address cannot be saved, in the visitor's language; null when it can. */
function addressError(t: Translate, url: string | null): string | null {
    const refusal = urlRefusal(url);
    if (refusal === null) return null;
    return refusal === 'not-absolute' ? t('A valid absolute URL is required.') : t('The URL must start with http:// or https://.');
}
const eventsOf = (events: string | null): string => (isBlank(events) ? 'all' : trimNet(events!));
const secretOf = (secret: string | null): string | null => (isBlank(secret) ? null : trimNet(secret!));

export function registerEndpointRoutes(app: Hono, ctx: NotifyContext | null, texts: Texts, log: Log): void {
    // A create, change or delete waits up to 12 s for the write lock (lib/db-access.ts), then it answers 503
    const read = <T>(body: (db: Db) => T): T => dbAccess(ctx!.place).read(body);
    const write = <T>(c: Context, body: (db: Db) => T): Promise<T> => dbAccess(ctx!.place).write(whoOf(c), body);
    const refused = (c: Context): Response | null =>
        ctx === null ? empty(c, 503) : (roles(c)?.includes('Admin') ?? false) ? null : empty(c, 403);

    // The target's open deliveries and its state go, in the caller's transaction; how many were dropped
    const drop = (db: Db, id: number): number => {
        const count = dropTarget(db, { now: ctx!.now(), leaseMaxMs: maxLeaseMs(ctx!.second, ctx!.limitMs) }, 'webhook', String(id), 'endpoint-gone');
        targetUp(db, `webhook:${id}`);
        return count;
    };
    const tellDropped = (count: number): void => {
        if (count > 0) log('info', 'notify-dropped', { event: 'notify-dropped', reason: 'endpoint-gone', count });
    };

    app.get('/api/webhooks', (c) => {
        const no = refused(c);
        if (no !== null) return no;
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
        const input = await bindBody(c, { fields: WEBHOOK_INPUT, onError: 'aspnet' }, t);
        if (input instanceof Response) return input;
        const error = addressError(t, input.url);
        if (error !== null) return ok(c, { error }, 400);
        const id = await write(c, (db) => insert(db, `INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt, LastStatus,
            LastSentAt) VALUES (?, ?, ?, ?, ?, NULL, NULL)`, trimNet(input.url!), eventsOf(input.events),
        secretOf(input.secret), int(1), efDate(new Date(ctx!.now()))));
        return ok(c, { success: true, id });
    });

    app.post('/api/webhooks/:id', async (c) => {
        const no = refused(c);
        if (no !== null) return no;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const t = texts.translator(language(c));
        const input = await bindBody(c, { fields: WEBHOOK_CHANGE, onError: 'aspnet' }, t);
        if (input instanceof Response) return input;
        const error = input.url === null ? null : addressError(t, input.url);
        if (error !== null) return ok(c, { error }, 400);
        const dropped = await write(c, (db) => {
            const old = endpoint(db, id);
            if (old === undefined) return null;
            const url = input.url === null ? old.url : trimNet(input.url), secret = input.secret === null ? old.secret : secretOf(input.secret);
            const enabled = input.enabled ?? old.enabled;
            run(db, `UPDATE WebhookEndpoints SET LastStatus = CASE WHEN Url = ? THEN LastStatus END, LastSentAt = CASE WHEN Url = ? THEN LastSentAt END,
                Url = ?, Events = ?, Secret = ?, Enabled = ? WHERE Id = ?`, url, url, url, input.events === null ? old.events : eventsOf(input.events), secret,
            int(enabled ? 1 : 0), int(id));
            if (!enabled) return drop(db, id);
            webhookUp(db, id, ctx!.now(), url !== old.url || secret !== old.secret);
            return 0;
        });
        if (dropped === null) return ok(c, { error: t('Endpoint not found.') }, 404);
        tellDropped(dropped);
        return ok(c, { success: true });
    });

    app.post('/api/webhooks/:id/delete', async (c) => {
        const no = refused(c);
        if (no !== null) return no;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const dropped = await write(c, (db) => {
            db.prepare('DELETE FROM WebhookEndpoints WHERE Id = ?').run(int(id));
            return drop(db, id);
        });
        tellDropped(dropped);
        return ok(c, { success: true });
    });
}
