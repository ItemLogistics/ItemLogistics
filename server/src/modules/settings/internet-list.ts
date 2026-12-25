// The card "Connections to the internet" on the tab "General" of the Settings page (#65 step 11): everything that contacts
// another server, each with whether it is on. Two of them are switched here (general.ts saveInternet), the rows below them link
// to where theirs is. Those of the modules come from the manifests (connections) and link to the module's screen, or while the
// module is off to the list of the modules; the others are written here. Whoever adds a connection adds it to one of the two;
// test/internet-hosts.test.ts looks for the ones that are missing.
import { httpsSettings } from '../../hosting/settings.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { setting, switchOn } from '../../lib/settings.ts';
import { UPDATES_KEY, updatesConfigured } from '../../lib/update-check.ts';
import { mailReady } from '../../notify/adapters/mail/index.ts';
import { enabledEndpoints, mailSettings } from '../../notify/settings.ts';
import { attrs, html, join, localUrl, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { onOff, sheet, state } from '../../pages/sheet.ts';
import { read, type Connection, type Module } from '../manifest.ts';
import { MODULES } from '../registry.ts';
import type { View } from './types.ts';

/** InternetSwitches.Maps, on until it is switched off; the update check's key is in lib/update-check.ts */
export const MAPS_KEY = 'privacy.maps';
/** ntfy.server without a row */
export const NTFY_SERVER = 'https://ntfy.sh';

interface Row {
    readonly name: string;
    /** Which servers it contacts */
    readonly servers: string;
    /** Where it is switched */
    readonly link: string;
    readonly on: boolean;
    /** What is missing while it is on, in place of "On" */
    readonly lacks?: string | undefined;
}

/** Whether a connection can be used: its module is on, and its own switch, when it has one. */
function connected({ ctx: { modules }, db }: View, module: Module, { switch: name }: Connection): boolean {
    if (modules[module.key] !== true) return false;
    const setting = name === undefined ? undefined : module.form?.[name];
    return setting === undefined || read(db, setting) === true;
}

function rows(v: View): Row[] {
    const { ctx: { texts: { t }, modules }, db, deps } = v;
    // Behind a proxy the certificate is the proxy's
    const https = httpsSettings(db);
    const letsEncrypt = !deps.app.proxy.enabled && https.enabled && https.mode === 'letsencrypt';
    const lacks: Readonly<Record<string, string | undefined>> = {
        email: mailReady(mailSettings(db)) ? undefined : t('On, no mail server set'),
        webhooks: enabledEndpoints(db).length > 0 ? undefined : t('On, no address entered'),
    };
    return [
        ...MODULES.flatMap((module) => (module.connections ?? []).map((connection) => ({
            name: t(connection.name), servers: t(connection.servers), on: connected(v, module, connection),
            lacks: lacks[module.key],
            link: modules[module.key] === true ? `/Settings?tab=modules&section=${module.key}` : '/Settings?tab=modules',
        }))),
        { name: t('Notifications'), servers: setting(db, 'ntfy.server') ?? NTFY_SERVER, link: '/Settings?tab=notifications', on: !isBlank(setting(db, 'ntfy.topic')) },
        { name: t("Automatic certificate (Let's Encrypt)"), servers: "Let's Encrypt", link: '/Settings?tab=network', on: letsEncrypt },
    ];
}

interface Switch {
    /** The field of the form */
    readonly name: string;
    readonly on: boolean;
    readonly label: string;
    readonly hint: string;
    readonly more?: string;
}

const switchRow = ({ name, on, label, hint, more }: Switch): Html => html`
                <div class="form-check form-switch">
                    <input class="form-check-input" type="checkbox" id="inet-${name}" name="${name}" value="true"${attrs({ checked: on ? 'checked' : null })} aria-describedby="inet-${name}-hint" />
                    <div>
                        <label class="form-check-label" for="inet-${name}">${label}</label>
                        <div class="form-text" id="inet-${name}-hint">${hint}${more === undefined ? '' : ` ${more}`}</div>
                    </div>
                </div>`;

export function internetList(v: View): Html {
    const { ctx, db, raw, deps } = v;
    const { t } = ctx.texts;
    return sheet(t('Connections to the internet'), html`
            <p class="il-set-say">
                ${t('The app works without internet. Only these functions contact other servers.')}
                ${t('Map links and the update check are switched here, the others where their name leads.')}
            </p>
            <form method="post" action="/Settings?handler=SaveInternet">${switchRow({
                name: 'maps', on: switchOn(db, MAPS_KEY), label: t('Map links'),
                hint: t("Opens a client's address in Google Maps. When off, the address is plain text."),
            })}${switchRow({
                name: 'updates', on: switchOn(db, UPDATES_KEY), label: t('Update check'),
                hint: t('Asks GitHub once a day for a newer version.'),
                ...(updatesConfigured(deps.app) ? {} : { more: t('Not used in this version.') }),
            })}
                <div class="il-set-go"><button type="submit" class="btn il-btn il-btn-go">${t('Save')}</button></div>
            ${tokenField(raw)}</form>
            <ul class="il-set-rows" id="connections">${join(rows(v).map(({ name, servers, link, on, lacks }) => html`
                <li class="il-line">
                    <span><a href="${localUrl(link)}">${name}</a><small>${servers}</small></span>
                    ${on && lacks !== undefined ? state('warn', 'bi-exclamation-triangle', lacks) : onOff(on, on ? t('On') : t('Off'))}
                </li>`))}
            </ul>`);
}
