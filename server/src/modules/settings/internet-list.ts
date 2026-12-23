// The card "Connections to the internet" on the tab "General" of the Settings page (#65 step 11): everything that contacts
// another server, each with whether it is on. Two of them are switched here (general.ts saveInternet), the rows below them link
// to where theirs is. Those of the modules come from the manifests (connections) and link to the module's screen, or while the
// module is off to the list of the modules; the others are written here. Whoever adds a connection adds it to one of the two;
// test/internet-hosts.test.ts looks for the ones that are missing.
import { httpsSettings } from '../../hosting/settings.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { setting, switchOn } from '../../lib/settings.ts';
import { UPDATES_KEY, updatesConfigured } from '../../lib/update-check.ts';
import { attrs, html, join, localUrl, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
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
    return [
        ...MODULES.flatMap((module) => (module.connections ?? []).map((connection) => ({
            name: t(connection.name), servers: t(connection.servers), on: connected(v, module, connection),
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
    readonly margin: 'mb-2' | 'mb-3';
}

const switchRow = ({ name, on, label, hint, more, margin }: Switch): Html => html`
                        <div class="form-check form-switch ${margin}">
                            <input class="form-check-input" type="checkbox" id="inet-${name}" name="${name}" value="true"${attrs({ checked: on ? 'checked' : null })} />
                            <label class="form-check-label" for="inet-${name}">${label}</label>
                            <div class="form-text mt-0">${hint}${more === undefined ? '' : ` ${more}`}</div>
                        </div>`;

export function internetList(v: View): Html {
    const { ctx, db, raw, deps } = v;
    const { t } = ctx.texts;
    return html`
            <div class="card">
                <div class="card-header fw-semibold">${t('Connections to the internet')}</div>
                <div class="card-body">
                    <p class="text-muted small mb-3">
                        ${t('The app works without internet. Only these functions contact other servers.')}
                        ${t('Map links and the update check are switched here, the others where their name leads.')}
                    </p>
                    <form method="post" action="/Settings?handler=SaveInternet">${switchRow({
                        name: 'maps', on: switchOn(db, MAPS_KEY), label: t('Map links'), margin: 'mb-2',
                        hint: t("Opens a client's address in Google Maps. When off, the address is plain text."),
                    })}${switchRow({
                        name: 'updates', on: switchOn(db, UPDATES_KEY), label: t('Update check'), margin: 'mb-3',
                        hint: t('Asks GitHub once a day for a newer version.'),
                        ...(updatesConfigured(deps.app) ? {} : { more: t('Not used in this version.') }),
                    })}
                        <button type="submit" class="btn btn-primary">${t('Save')}</button>
                    ${tokenField(raw)}</form>
                </div>
                <ul class="list-group list-group-flush border-top small">${join(rows(v).map(({ name, servers, link, on }) => html`
                    <li class="list-group-item d-flex justify-content-between align-items-center gap-2">
                        <span class="text-break"><a href="${localUrl(link)}">${name}</a><span class="text-muted d-block">${servers}</span></span>
                        <span class="badge ${on ? 'bg-success' : 'bg-secondary'}">${on ? t('On') : t('Off')}</span>
                    </li>`))}
                </ul>
            </div>`;
}
