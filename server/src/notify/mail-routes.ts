// The routes of the card "Email Delivery" (#12, wwwroot/js/mail-settings.js), all Admin, never cached:
//   GET /api/mail/settings    the settings without the password (mail-config.ts mailCard)
//   POST /api/mail/settings   every field, each time: {success: true}, or 400 {error} and nothing written
//   POST /api/mail/test       {to}: one test mail with the saved settings, sent at once and never stored; always 200
//                             {ok, message}. At most 12 s, as the .NET app gives a forwarded request up after 15 s
// On a provider-hosted site (PROFESSIONAL_SERVICES_HOSTED=true) only the first admin may use them, as the Settings page
// shows the card only to that one: the others could else send the reset links through a server of their own. While the
// email module is off, all three answer 404 (#85). The .NET app checks the sign-in, the role and the token first. Saved settings, and a test mail that got through, open the mail server for the queue (mailUp).
import type { Context, Hono } from 'hono';
import { mayManageProtected } from '../accounts/protected.ts';
import { isHosted } from '../activity/recent.ts';
import { mailUp } from '../db/notify-queue.ts';
import { empty, jsonError, ok } from '../lib/answers.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { trimNet } from '../lib/dotnet-case.ts';
import { refused } from '../lib/guard.ts';
import { bindBody } from '../lib/json-body.ts';
import { stripHtml } from '../lib/net-html.ts';
import { moduleOn } from '../lib/settings.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { sessionUser } from '../signin/logout.ts';
import { isBusy, type Log, type SessionStore } from '../signin/store.ts';
import { language } from '../visitor.ts';
import { mailCard, saveMail, type MailForm } from './mail-config.ts';
import { testText } from './mail-errors.ts';
import { sendOne } from './send-one.ts';
import { LOCK_WAIT_MS, type NotifyContext } from './sender.ts';
import { mailSettings } from './settings.ts';

const ADMIN = ['Admin'];
/** The most a test mail may take. */
export const TEST_LIMIT_MS = 12_000;

const TEXT = { type: 'string', required: true } as const;
const FORM = {
    fields: { host: TEXT, port: { type: 'int', required: true }, security: TEXT, user: TEXT, password: TEXT, fromAddress: TEXT, fromName: TEXT },
    phase: 'binding', onError: 'json',
} as const;
const TEST = { fields: { to: TEXT }, phase: 'binding', onError: 'json' } as const;

export interface MailRouteOptions {
    readonly db: DbAccess | null;
    readonly notify: NotifyContext | null;
    readonly sessions: SessionStore | null;
    readonly texts: Texts;
    readonly log: Log;
    readonly now: () => number;
}

export function registerMailRoutes(app: Hono, o: MailRouteOptions): void {
    const { db, notify, sessions, texts, log, now } = o;
    /** null to go on; else 503 without the database, 403 for another role, or on a hosted site for all but the first admin; 404 while the module is off. */
    const stopped = (c: Context): Response | null => {
        c.header('Cache-Control', 'no-store');
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        if (isHosted()) {
            const user = sessions === null ? null : sessionUser(c.req.header('Cookie'), sessions);
            if (!db!.read((d) => mayManageProtected(d, user))) return empty(c, 403);
        }
        return db!.read((d) => moduleOn(d, 'email')) ? null : empty(c, 404);
    };

    app.get('/api/mail/settings', (c) => stopped(c) ?? ok(c, db!.read(mailCard)));

    app.post('/api/mail/settings', async (c) => {
        const stop = stopped(c);
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        const form = await bindBody(c, FORM, t, () => null);
        if (form instanceof Response) return form;
        const error = await db!.write((d) => saveMail(d, form as MailForm, t, now()));
        return error === null ? ok(c, { success: true }) : jsonError(c, 400, error);
    });

    app.post('/api/mail/test', async (c) => {
        const stop = stopped(c) ?? (notify === null ? empty(c, 503) : null);
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        const body = await bindBody(c, TEST, t, () => null);
        if (body instanceof Response) return body;
        const to = trimNet(body.to!);
        if (to === '') return ok(c, { ok: false, message: t('Enter an address to send the test email to.') });
        const settings = db!.read(mailSettings);
        const html = `<p>${t('This is a test email from your Inventory Store instance. If you received this, email delivery is working.')}</p>`;
        const result = await sendOne(notify!, settings, { to, subject: t('Inventory Store test email'), html, text: stripHtml(html) }, log, TEST_LIMIT_MS);
        if (result.reason !== 'sent') return ok(c, { ok: false, message: testText(t, result, settings) });
        try {
            await db!.write((d) => mailUp(d, now()), { deadlineMs: LOCK_WAIT_MS });
        } catch (error) {
            log(isBusy(error) ? 'warn' : 'error', 'target state not written', { event: 'notify-test', error: errorText(error) });
        }
        return ok(c, { ok: true, message: t('Test email sent to {0}.', to) });
    });
}
