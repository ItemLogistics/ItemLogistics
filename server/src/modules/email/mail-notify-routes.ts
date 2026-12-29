// The routes of the card "Email notifications" (#13, Settings > Modules > Email Delivery, js/mail-notify.ts), all Admin,
// never cached, and 404 while the email module is off, as those of "Email Delivery" (mail-routes.ts, lib/module-guard.ts):
//   GET /api/mail/notify     who gets mails about what, and how the last one did (mail-notify.ts notifyCard)
//   POST /api/mail/notify    every setting, each time (software only while its module is on): {success: true}, or {error} and nothing written
//   POST /api/mail/summary   queues the summary now, with the saved settings, for everybody who would get it: {sent}, 0
//                            with nothing to report; at most once a minute (kept in memory), else 429 {error}
// On a provider-hosted site (PROFESSIONAL_SERVICES_HOSTED=true) every admin may choose roles, events and the summary, but
// only the first one the extra addresses: the others could else send through the provider's mail account to anybody. The
// front checks the sign-in, the role and the token first.
import type { Context, Hono } from 'hono';
import { firstAdmin, isHosted } from '../../activity/recent.ts';
import { whoOf } from '../../audit/who.ts';
import type { Db } from '../../db/db.ts';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import { refused } from '../../lib/guard.ts';
import { bindBody } from '../../lib/json-body.ts';
import { sessionUser } from '../../signin/logout.ts';
import { language } from '../../visitor.ts';
import { mailReady } from '../../notify/adapters/mail/index.ts';
import { notifyCard, saveNotify, type NotifyForm } from './mail-notify.ts';
import type { MailRouteOptions } from './mail-routes.ts';
import { summaryNow } from '../../notify/mail-write.ts';
import { since } from '../../notify/rules.ts';
import { mailSettings } from '../../notify/settings.ts';

const TEXT = { type: 'string', required: true } as const;
const SWITCH = { type: 'bool', required: true } as const;
const FORM = {
    fields: { roles: TEXT, recipients: TEXT, checkout: SWITCH, checkin: SWITCH, lost: SWITCH, lowstock: SWITCH, login: SWITCH, software: 'bool?', summary: TEXT },
    onError: 'json',
} as const;
/** "Send summary now" works once in this time. */
export const SUMMARY_EVERY_MS = 60_000;

export function registerMailNotifyRoutes(app: Hono, o: MailRouteOptions): void {
    const { db, notify, sessions, texts, now } = o;
    /** null to go on; else 503 without the database, 403 for another role. */
    const stopped = (c: Context): Response | null => {
        c.header('Cache-Control', 'no-store');
        return refused(c, db, ['Admin']);
    };
    /** Whether the visitor may not change the extra addresses: on a hosted site, everybody but the first admin. */
    const lockedFor = (c: Context): ((d: Db) => boolean) => {
        if (!isHosted()) return () => false;
        const user = sessions === null ? null : sessionUser(c.req.header('Cookie'), sessions);
        return (d) => user === null || user !== firstAdmin(d);
    };

    app.get('/api/mail/notify', (c) => {
        const stop = stopped(c);
        if (stop !== null) return stop;
        const locked = lockedFor(c), t = texts.translator(language(c));
        return ok(c, db!.read((d) => notifyCard(d, t, locked(d), now())));
    });

    app.post('/api/mail/notify', async (c) => {
        const stop = stopped(c);
        if (stop !== null) return stop;
        const lang = language(c), t = texts.translator(lang);
        const form = await bindBody(c, FORM, t);
        if (form instanceof Response) return form;
        const locked = lockedFor(c);
        const refusal = await db!.write(whoOf(c), (d) => saveNotify(d, form as NotifyForm, locked(d), lang, t, now()));
        return refusal === null ? ok(c, { success: true }) : jsonError(c, refusal.status, refusal.error);
    });

    let last = -Infinity;
    app.post('/api/mail/summary', async (c) => {
        const stop = stopped(c) ?? (notify === null ? empty(c, 503) : null);
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        if (!db!.read((d) => mailReady(mailSettings(d)))) return jsonError(c, 400, t('Email is not set up yet.'));
        const at = now(), before = last, ago = since(before, at);
        if (ago < SUMMARY_EVERY_MS) {
            c.header('Retry-After', String(Math.ceil((SUMMARY_EVERY_MS - ago) / 1000)));
            return jsonError(c, 429, t('The summary can be sent once a minute.'));
        }
        last = at; // before the first wait, so a second request meanwhile is refused
        let sent: number | null = null;
        try {
            sent = await summaryNow(db!, whoOf(c), texts, at, notify!.second);
        } finally {
            if (sent === null) last = before; // it failed, or nobody would get it: that does not count
        }
        return sent === null ? jsonError(c, 400, t('Nobody gets the summary yet. Tick a role or enter an address, then save.')) : ok(c, { sent });
    });
}
