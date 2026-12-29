// The tab "Notifications" of the Settings page (#65 step 11): the push messages through an ntfy server, and the way to the mail
// notifications, which are on the screen of the email module (email/panel.ts). The token never reaches the page, only that there is one.
//
// The handlers, for admins only (handlers.ts). Each saves in one transaction:
//   SaveNotifications   ntfyServer (empty: https://ntfy.sh), ntfyTopic (empty: no messages), ntfyToken (empty: the stored one
//                       stays) and the five events, "true" or "false"; ntfyOnSoftware, which has a field only while that module is on
//                       (#459): without one its switch stays as it is; and ntfy.language, that of the page, for the texts of the pushes
//   ClearNtfyToken      deletes the token
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { setSwitch, setting, setValue } from '../../lib/settings.ts';
import { attrs, html, join, localUrl, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { sheet, state } from '../../pages/sheet.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { language } from '../../visitor.ts';
import { isOn } from '../registry.ts';
import { done, flag, textOrNull } from './answer.ts';
import { NTFY_SERVER } from './internet-list.ts';
import type { Run, TabContent, View } from './types.ts';

interface Event {
    /** ntfy.notify.<key> and the id of its switch */
    readonly key: string;
    readonly field: string;
    readonly icon: string;
    readonly label: (t: PageTexts['t']) => string;
}
const EVENTS: readonly Event[] = [
    { key: 'checkout', field: 'ntfyOnCheckout', icon: 'bi-box-arrow-up-right', label: (t) => t('Item checked out') },
    { key: 'checkin', field: 'ntfyOnCheckin', icon: 'bi-box-arrow-in-left', label: (t) => t('Item returned (checked in)') },
    { key: 'lost', field: 'ntfyOnLost', icon: 'bi-x-circle', label: (t) => t('Item marked lost') },
    { key: 'lowstock', field: 'ntfyOnLowStock', icon: 'bi-exclamation-triangle', label: (t) => t('Low stock alert (after consume)') },
    { key: 'login', field: 'ntfyOnLogin', icon: 'bi-key', label: (t) => t('User login') },
];
/** Software and licences (#459): on until it is switched off. The page sends "false" for a box that is not ticked, so that a page without the box changes nothing. */
const SOFTWARE: Event = { key: 'software', field: 'ntfyOnSoftware', icon: 'bi-calendar-event', label: (t) => t('Software or licence due') };
const eventKey = ({ key }: Event): string => `ntfy.notify.${key}`;

const pushCard = ({ ctx: { texts: { t, THtml } }, db }: View): Html => sheet(t('ntfy Push Notifications'), html`
            <p class="il-set-say">
                ${THtml('Send push notifications via <a href="https://ntfy.sh" target="_blank" rel="noopener">ntfy.sh</a> or a self-hosted ntfy server.')}
                ${t('Leave Topic blank to disable all notifications.')}
                ${t('Push messages are in the language the app had when this page was last saved.')}
            </p>
            <div class="il-form">
                <label for="ntfy-server">${t('Server URL')}</label>
                <div>
                    <input type="url" id="ntfy-server" name="ntfyServer" class="form-control"${attrs({ value: setting(db, 'ntfy.server') ?? NTFY_SERVER })} placeholder="https://ntfy.sh" />
                    <div class="form-text">${t('Use https://ntfy.sh or your own server URL.')}</div>
                </div>
                <label for="ntfy-topic">${t('Topic')} <small>${t('(required to enable notifications)')}</small></label>
                <input type="text" id="ntfy-topic" name="ntfyTopic" class="form-control"${attrs({ value: setting(db, 'ntfy.topic') })} placeholder="my-inventory-alerts" />
                <label for="ntfy-token">${t('Auth Token')} <small>${t('(optional)')}</small></label>
                <div>
                    <input type="password" id="ntfy-token" name="ntfyToken" class="form-control" placeholder="${t('Leave blank to keep current token')}" autocomplete="new-password" />${isBlank(setting(db, 'ntfy.token')) ? '' : html`
                    <div class="il-set-under">
                        ${state('ok', 'bi-check-circle', t('Token is set.'))}
                        <button type="button" class="btn il-btn il-btn-quiet il-btn-risk" onclick="clearToken()">${t('Clear token')}</button>
                    </div>`}
                </div>
            </div>`);

const eventRow = (t: PageTexts['t'], event: Event, isTicked: boolean, unticked: Html | '' = ''): Html => html`
            <div class="form-check form-switch">
                <input class="form-check-input" type="checkbox" id="ntfy-${event.key}" name="${event.field}" value="true"${attrs({ checked: isTicked })} />${unticked}
                <label class="form-check-label" for="ntfy-${event.key}"><i class="bi ${event.icon}" aria-hidden="true"></i>${event.label(t)}</label>
            </div>`;

const eventsCard = ({ ctx: { modules, texts: { t } }, db }: View): Html => sheet(t('Events'), html`
            <p class="il-set-say">${t('Choose which events send a notification.')}</p>${join(EVENTS.map((event) => eventRow(t, event, setting(db, eventKey(event)) === 'true')))}${modules['software'] !== true ? '' : eventRow(t, SOFTWARE,
        setting(db, eventKey(SOFTWARE)) !== 'false', html`<input type="hidden" name="${SOFTWARE.field}" value="false" />`)}`);

export const notificationsTab: TabContent = {
    body: (v) => {
        const { ctx, raw } = v;
        const { t, THtml } = ctx.texts;
        // While the module is off its screen says only that; the list has its switch
        const mails = `/Settings?tab=modules${ctx.modules['email'] === true ? '&section=email' : ''}`;
        return html`
    <form method="post" action="/Settings?handler=SaveNotifications">${pushCard(v)}${eventsCard(v)}
        <div class="il-set-go">
            <button type="submit" class="btn il-btn il-btn-go"><i class="bi bi-floppy" aria-hidden="true"></i>${t('Save')}</button>
            <button type="button" class="btn il-btn" id="btn-test-ntfy" onclick="testNtfy()">
                <i class="bi bi-send" aria-hidden="true"></i>${t('Send Test')}
            </button>
            <span id="ntfy-test-result" class="small" role="status"></span>
        </div>
    ${tokenField(raw)}</form>
    <p class="il-set-say">${THtml('Who gets emails about what is set in the module {0}.', html`<a href="${localUrl(mails)}">${t('Email Delivery')}</a>`)}</p>
    <script src="${ctx.assets.asset('/js/notifications.js')}"></script>`;
    },
};

export const saveNotifications: Run = async ({ c, form, t, deps, write }) => {
    const [server, topic, token] = ['ntfyServer', 'ntfyTopic', 'ntfyToken'].map((name) => {
        const value = textOrNull(form, name);
        return value === null ? null : trimNet(value);
    }) as [string | null, string | null, string | null];
    const software = flag(form, SOFTWARE.field);
    const events = EVENTS.map((event) => [eventKey(event), flag(form, event.field) === true] as const);
    await write((d) => {
        const now = new Date(deps.now());
        setValue(d, 'ntfy.server', server ?? NTFY_SERVER, now);
        setValue(d, 'ntfy.topic', topic, now);
        if (token !== null) setValue(d, 'ntfy.token', token, now);
        setValue(d, 'ntfy.language', language(c), now);
        for (const [key, on] of events) setSwitch(d, key, on, now);
        if (software !== null && isOn(d, 'software')) setSwitch(d, eventKey(SOFTWARE), software, now);
    });
    return done('notifications', t('Notification settings saved.'));
};

export const clearNtfyToken: Run = async ({ t, deps, write }) => {
    await write((d) => setValue(d, 'ntfy.token', null, new Date(deps.now())));
    return done('notifications', t('Token cleared.'));
};
