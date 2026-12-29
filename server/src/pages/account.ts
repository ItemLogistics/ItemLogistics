// GET and POST /Account, "My Account" of the user menu (#13), for every role: which of the mails the admin has switched on
// (Settings > Modules > Email Delivery) this person gets, the accent colour of the app (accent.ts, saved with
// ?handler=Accent), and the own password (#200): the form and the change of the tab in the Settings (modules/settings/account.ts),
// saved with ?handler=ChangePassword, as Staff may not open the Settings. Plain forms, no script file. The address says with a
// word what came of a save, never with a sentence, so no link can put a text of its own here.
//
// The person is the account behind the session (signin/logout.ts sessionUser), never an id of the request, so nobody can
// change what another one chose; without one: 403. The form of the mails lists the events and the summary that are on for
// the site, for a person with a ticked role and an address, while mail is set up; else one sentence says why there is nothing. An
// address that is also one of "More addresses" gets everything (mailRecipients), so it has no switches either.
// `shown` names what the form listed: the POST changes only what it listed and is still on, so an event switched on
// meanwhile stays as it is. Stored is what is off (email.off.<id>, notify/mail-options.ts). The front checks the token.
import type { Context, Hono } from 'hono';
import { accentNamed, saveAccent } from '../accounts/accent.ts';
import { whoOf } from '../audit/who.ts';
import { get, int, run, type Db } from '../db/db.ts';
import { empty } from '../lib/answers.ts';
import { queryValues } from '../lib/aspnet-query.ts';
import { refused, SIGNED_IN } from '../lib/guard.ts';
import { setValue } from '../lib/settings.ts';
import { changedText, changeOwn, passwordSheet, refusalText, signInWithNew } from '../modules/settings/account.ts';
import { answer } from '../modules/settings/index.ts';
import type { Handler, SettingsDeps } from '../modules/settings/types.ts';
import { extraAddresses, mailEvents, mailOff, mailOffKey, MAIL_TOPICS, summaryMode, type MailTopic, type SummaryMode } from '../notify/mail-options.ts';
import { isMailAddress, mailRoles, mailUsers } from '../notify/mail-people.ts';
import { canSend } from '../notify/mail-write.ts';
import { requestRaw } from '../signin/csrf.ts';
import { readForm, sessionUser } from '../signin/logout.ts';
import { roles, user as visitor } from '../visitor.ts';
import { accentCard } from './accent.ts';
import { pageContext, type PageContext } from './context.ts';
import { markPage } from './error-page.ts';
import { pageHandler } from './handlers.ts';
import { tokenHeaders } from './headers.ts';
import { attrs, html, join, pageResponse, type Html } from './html.ts';
import { layout } from './layout/index.ts';
import { tokenField } from './layout/nav.ts';
import { settingsStyle, sheet } from './sheet.ts';
import type { PageTexts } from './texts.ts';

const ACCOUNT_PATH = '/Account';

/** The own password. Every role may change it, with the present one. */
const CHANGE_PASSWORD: Handler = {
    roles: ['Admin', 'Manager', 'Staff', 'Viewer'],
    run: async (r) => {
        const result = await changeOwn(r);
        if (result === 'sign-in') return signInWithNew(r);
        return empty(r.c, 302, { Location: `${ACCOUNT_PATH}?${result === 'changed' ? 'success=password' : `error=${result}`}` });
    },
};

export interface MyMails {
    /** What the person can turn off, in the order of MAIL_TOPICS; none: no mails come at all. */
    readonly topics: readonly { readonly topic: MailTopic; readonly on: boolean }[];
    readonly summary: SummaryMode;
    /**
     * Without topics why: 'none' no mails come, 'no-address' they would, but the account has no usable address, 'extra' its
     * address is one of "More addresses" and gets all of them. With topics 'shared': another account that gets mails has
     * the same address, so a mail arrives as long as one of them wants it.
     */
    readonly note: 'none' | 'no-address' | 'extra' | 'shared' | null;
}

/** The mails of one account; null when it is gone or suspended. */
export function myMails(db: Db, userId: number): MyMails | null {
    const user = get(db, 'SELECT Role, Email FROM Users WHERE Id = ? AND IsActive = 1', int(userId));
    if (user === undefined) return null;
    const events = mailEvents(db), summary = summaryMode(db), off = mailOff(db, userId);
    const sent = canSend(db) ? MAIL_TOPICS.filter((topic) => (topic === 'summary' ? summary !== 'off' : events.has(topic))) : [];
    const address = user['Email'] !== null && isMailAddress(String(user['Email'])) ? String(user['Email']).toLowerCase() : null;
    const nothing = (note: MyMails['note']): MyMails => ({ topics: [], summary, note });
    if (sent.length === 0) return nothing('none');
    if (address !== null && extraAddresses(db).some((extra) => extra.toLowerCase() === address)) return nothing('extra');
    if (!mailRoles(db).includes(Number(user['Role']))) return nothing('none');
    if (address === null) return nothing('no-address');
    const shared = mailUsers(db).some((other) => other.id !== userId && other.address.toLowerCase() === address);
    return { topics: sent.map((topic) => ({ topic, on: !off.has(topic) })), summary, note: shared ? 'shared' : null };
}

/** Writes what this person wants of the topics shown and still on, in the caller's transaction; false without the account. */
function saveMine(db: Db, userId: number, shown: readonly MailTopic[], wanted: ReadonlySet<MailTopic>, now: Date): boolean {
    const mine = myMails(db, userId);
    if (mine === null) return false;
    const off = new Set(mailOff(db, userId));
    for (const { topic } of mine.topics.filter((t) => shown.includes(t.topic))) {
        if (wanted.has(topic)) off.delete(topic);
        else off.add(topic);
    }
    const text = MAIL_TOPICS.filter((topic) => off.has(topic)).join(',');
    if (text === '') run(db, 'DELETE FROM AppSettings WHERE Key = ?', mailOffKey(userId));
    else setValue(db, mailOffKey(userId), text, now);
    return true;
}

// The events as the switches of Settings > Modules > Email Delivery name them
function label({ t }: PageTexts, topic: MailTopic, summary: SummaryMode): string {
    switch (topic) {
        case 'checkout': return t('Item checked out');
        case 'checkin': return t('Item returned (checked in)');
        case 'lost': return t('Item marked lost');
        case 'lowstock': return t('Low stock alert (after consume)');
        case 'login': return t('User login');
        case 'software': return t('Software or licence due');
        case 'summary': return summary === 'weekly' ? t('Summary, Mondays at 07:00') : t('Summary, daily at 07:00');
    }
}

function mails(ctx: PageContext, mine: MyMails, raw: Uint8Array | null): Html {
    const { t } = ctx.texts;
    if (mine.topics.length === 0) {
        return html`<p class="il-set-say mb-0">${mine.note === 'extra' ? t('The address of this account is listed under More addresses in the settings, so it gets all emails.')
            : mine.note === 'no-address' ? t('No email address is stored for this account. An admin can add it.')
            : t('This account gets no emails at the moment.')}</p>`;
    }
    return html`
            <p class="il-set-say">${t('Only what is switched on here arrives by email.')}${mine.note === 'shared'
                ? ` ${t('Another account has the same email address: an email arrives as long as it is switched on for one of them.')}` : ''}</p>
            <form method="post" action="/Account" id="account-mails">
                <input type="hidden" name="shown" value="${mine.topics.map((m) => m.topic).join(',')}">
                ${join(mine.topics.map(({ topic, on }) => html`
                <div class="form-check form-switch">
                    <input class="form-check-input" type="checkbox" role="switch" id="mail-${topic}" name="${topic}" value="true"${attrs({ checked: on })}>
                    <label class="form-check-label" for="mail-${topic}">${label(ctx.texts, topic, mine.summary)}</label>
                </div>`))}
                <div class="il-set-go"><button type="submit" class="btn il-btn il-btn-go">${t('Save')}</button></div>
                ${tokenField(raw)}
            </form>`;
}

/** What the address says about the save before: the word of `success` and of `error`. */
export interface Said {
    readonly success?: string | undefined;
    readonly error?: string | undefined;
}
function message({ texts }: PageContext, { success, error }: Said): Html {
    const good = success === 'saved' ? texts.t('Changes saved.') : success === 'password' ? changedText(texts.t) : null;
    if (good !== null) return html`<div class="alert alert-success" role="status"><i class="bi bi-check-circle" aria-hidden="true"></i>${good}</div>`;
    const bad = error === undefined ? null : refusalText(texts, error);
    return bad === null ? html`` : html`<div class="alert alert-danger" role="alert"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>${bad}</div>`;
}

export function accountPage(ctx: PageContext, mine: MyMails, raw: Uint8Array | null, said: Said): Html {
    const { t } = ctx.texts;
    const body = html`${settingsStyle(ctx)}
<div class="il-rep il-set il-set-own">
    <div class="il-inv-head"><h1 class="mb-0">${t('My Account')}</h1></div>
    ${message(ctx, said)}${sheet(t('My emails'), mails(ctx, mine, raw))}${accentCard(ctx, raw)}${passwordSheet(ctx, raw, `${ACCOUNT_PATH}?handler=ChangePassword`)}
</div>
`;
    return layout(ctx, { title: t('My Account'), active: null, body });
}

/** The answer to a save; false: the account is gone or suspended. */
const done = (c: Context, saved: boolean): Response =>
    (saved ? empty(c, 302, { Location: `${ACCOUNT_PATH}?success=saved` }) : empty(c, 403));

export function registerAccountPage(app: Hono, deps: SettingsDeps): void {
    const { sessions, now } = deps;
    const userOf = (c: Context): number | null => (sessions === null ? null : sessionUser(c.req.header('Cookie'), sessions));

    app.get(ACCOUNT_PATH, (c) => {
        const no = refused(c, deps.db, SIGNED_IN);
        if (no !== null) return no;
        const user = userOf(c);
        const mine = user === null ? null : deps.db!.read((d) => myMails(d, user));
        if (mine === null) return empty(c, 403);
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        const page = accountPage(ctx, mine, requestRaw(c, ctx.shell), { success: queryValues(c.req.url, 'success')[0], error: queryValues(c.req.url, 'error')[0] });
        tokenHeaders(c);
        return pageResponse(c, page);
    });

    app.post(ACCOUNT_PATH, async (c) => {
        const no = refused(c, deps.db, SIGNED_IN);
        if (no !== null) return no;
        const user = userOf(c);
        if (user === null) return empty(c, 403);
        const handler = pageHandler(c, ['Accent', 'ChangePassword']);
        if (handler === 'ChangePassword') {
            const account = visitor(c);
            if (account === null || account.id !== user) return empty(c, 403);
            return answer(c, deps, deps.db!, { ...account, roles: roles(c) ?? [] }, handler, CHANGE_PASSWORD);
        }
        const form = await readForm(c);
        if (form === null) return empty(c, 413);
        if (handler === 'Accent') {
            const accent = accentNamed(form('accent')[0]);
            if (accent === null) return empty(c, 400);
            return done(c, await deps.db!.write(whoOf(c), (d) => saveAccent(d, user, accent)));
        }
        // Only the fixed topics are looked up: each look walks the whole form, so names from the request would let a small
        // body keep the one thread busy for long
        const listed = new Set((form('shown')[0] ?? '').split(','));
        const shown = MAIL_TOPICS.filter((topic) => listed.has(topic));
        const wanted = new Set(shown.filter((topic) => form(topic)[0] === 'true'));
        const saved = await deps.db!.write(whoOf(c), (d) => saveMine(d, user, shown, wanted, new Date(now())));
        return done(c, saved);
    });
}
