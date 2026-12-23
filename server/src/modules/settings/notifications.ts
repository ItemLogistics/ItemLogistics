// The tab "Notifications" of the Settings page (#65 step 11): the push messages through an ntfy server, and the way to the mail
// notifications, which are on the screen of the email module (email/panel.ts). The token never reaches the page, only that there is one.
//
// The handlers, for admins only (handlers.ts). Each saves in one transaction:
//   SaveNotifications   ntfyServer (empty: https://ntfy.sh), ntfyTopic (empty: no messages), ntfyToken (empty: the stored one
//                       stays) and the five events, "true" or "false"
//   ClearNtfyToken      deletes the token
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { setSwitch, setting, setValue } from '../../lib/settings.ts';
import { attrs, html, join, localUrl, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import type { PageTexts } from '../../pages/texts.ts';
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
    { key: 'checkout', field: 'ntfyOnCheckout', icon: 'bi-box-arrow-up-right text-success', label: (t) => t('Item checked out') },
    { key: 'checkin', field: 'ntfyOnCheckin', icon: 'bi-box-arrow-in-left text-info', label: (t) => t('Item returned (checked in)') },
    { key: 'lost', field: 'ntfyOnLost', icon: 'bi-x-circle text-danger', label: (t) => t('Item marked lost') },
    { key: 'lowstock', field: 'ntfyOnLowStock', icon: 'bi-exclamation-triangle text-warning', label: (t) => t('Low stock alert (after consume)') },
    { key: 'login', field: 'ntfyOnLogin', icon: 'bi-key text-muted', label: (t) => t('User login') },
];
const eventKey = ({ key }: Event): string => `ntfy.notify.${key}`;

function pushCard({ ctx: { texts: { t, THtml } }, db }: View): Html {
    return html`
        <div class="card mb-3" style="max-width:560px">
            <div class="card-header fw-semibold"><i class="bi bi-bell me-2"></i>${t('ntfy Push Notifications')}</div>
            <div class="card-body">
                <p class="text-muted small mb-3">
                    ${THtml('Send push notifications via <a href="https://ntfy.sh" target="_blank" rel="noopener">ntfy.sh</a> or a self-hosted ntfy server.')}
                    ${t('Leave Topic blank to disable all notifications.')}
                </p>
                <div class="row g-3">
                    <div class="col-12">
                        <label class="form-label">${t('Server URL')}</label>
                        <input type="url" name="ntfyServer" class="form-control"${attrs({ value: setting(db, 'ntfy.server') ?? NTFY_SERVER })} placeholder="https://ntfy.sh" />
                        <div class="form-text">${t('Use https://ntfy.sh or your own server URL.')}</div>
                    </div>
                    <div class="col-12">
                        <label class="form-label">${t('Topic')} <span class="text-muted small">${t('(required to enable notifications)')}</span></label>
                        <input type="text" name="ntfyTopic" class="form-control"${attrs({ value: setting(db, 'ntfy.topic') })} placeholder="my-inventory-alerts" />
                    </div>
                    <div class="col-12">
                        <label class="form-label">${t('Auth Token')} <span class="text-muted small">${t('(optional)')}</span></label>
                        <input type="password" name="ntfyToken" class="form-control" placeholder="${t('Leave blank to keep current token')}" autocomplete="new-password" />${isBlank(setting(db, 'ntfy.token')) ? '' : html`
                        <div class="form-text d-flex align-items-center gap-2">
                            <span class="text-success"><i class="bi bi-check-circle me-1"></i>${t('Token is set.')}</span>
                            <button type="button" class="btn btn-link btn-sm p-0 text-danger"
                                    onclick="clearToken()">${t('Clear token')}</button>
                        </div>`}
                    </div>
                </div>
            </div>
        </div>`;
}

function eventsCard({ ctx: { texts: { t } }, db }: View): Html {
    return html`
        <div class="card mb-3" style="max-width:560px">
            <div class="card-header fw-semibold">${t('Events')}</div>
            <div class="card-body">
                <p class="text-muted small mb-3">${t('Choose which events send a notification.')}</p>
                <div class="d-flex flex-column gap-2">${join(EVENTS.map((event) => html`
                    <div class="form-check form-switch">
                        <input class="form-check-input" type="checkbox" id="ntfy-${event.key}" name="${event.field}" value="true"${attrs({ checked: setting(db, eventKey(event)) === 'true' })} />
                        <label class="form-check-label" for="ntfy-${event.key}">
                            <i class="bi ${event.icon} me-1"></i>
                            ${event.label(t)}
                        </label>
                    </div>`))}
                </div>
            </div>
        </div>`;
}

export const notificationsTab: TabContent = {
    body: (v) => {
        const { ctx, raw } = v;
        const { t, THtml } = ctx.texts;
        // While the module is off its screen says only that; the list has its switch
        const mails = `/Settings?tab=modules${ctx.modules['email'] === true ? '&section=email' : ''}`;
        return html`
    <form method="post" action="/Settings?handler=SaveNotifications">${pushCard(v)}
${eventsCard(v)}

        <div class="d-flex gap-2">
            <button type="submit" class="btn btn-primary"><i class="bi bi-floppy me-1"></i>${t('Save')}</button>
            <button type="button" class="btn btn-outline-secondary" id="btn-test-ntfy" onclick="testNtfy()">
                <i class="bi bi-send me-1"></i>${t('Send Test')}
            </button>
            <span id="ntfy-test-result" class="ms-1 small align-self-center"></span>
        </div>
    ${tokenField(raw)}</form>
    <p class="text-muted small mt-4" style="max-width:560px">${THtml('Who gets emails about what is set in the module {0}.', html`<a href="${localUrl(mails)}">${t('Email Delivery')}</a>`)}</p>
    <script src="${ctx.assets.asset('/js/notifications.js')}"></script>`;
    },
};

export const saveNotifications: Run = async ({ form, t, deps, write }) => {
    const [server, topic, token] = ['ntfyServer', 'ntfyTopic', 'ntfyToken'].map((name) => {
        const value = textOrNull(form, name);
        return value === null ? null : trimNet(value);
    }) as [string | null, string | null, string | null];
    const events = EVENTS.map((event) => [eventKey(event), flag(form, event.field) === true] as const);
    await write((d) => {
        const now = new Date(deps.now());
        setValue(d, 'ntfy.server', server ?? NTFY_SERVER, now);
        setValue(d, 'ntfy.topic', topic, now);
        if (token !== null) setValue(d, 'ntfy.token', token, now);
        for (const [key, on] of events) setSwitch(d, key, on, now);
    });
    return done('notifications', t('Notification settings saved.'));
};

export const clearNtfyToken: Run = async ({ t, deps, write }) => {
    await write((d) => setValue(d, 'ntfy.token', null, new Date(deps.now())));
    return done('notifications', t('Token cleared.'));
};
