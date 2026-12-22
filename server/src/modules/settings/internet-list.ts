// The card "Connections to the internet" on the tab "General" of the Settings page (#65 step 11), a 1:1 port of
// _InternetConnections.cshtml: everything that contacts another server, each with whether it is on. Three of them are switched
// here (general.ts saveInternet), the four lookup services below them by wwwroot/js/lookup-sources.js, and the rows at the end link to where
// theirs is. Whoever adds a connection adds it here; test/internet-hosts.test.ts looks for the ones that are missing.
import { httpsSettings } from '../../hosting/settings.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { TUNNELS_KEY } from '../../lib/reload.ts';
import { setting, switchOn } from '../../lib/settings.ts';
import { UPDATES_KEY, updatesConfigured } from '../../lib/update-check.ts';
import { attrs, html, join, localUrl, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { serviceOn } from '../lookup/switches.ts';
import type { View } from './types.ts';

/** InternetSwitches.Maps, on until it is switched off; the update check's key is in lib/update-check.ts, the tunnels' in lib/reload.ts */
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

function others({ ctx: { texts: { t }, modules }, db, deps }: View): Row[] {
    const on = (module: string): boolean => modules[module] === true;
    const list = '/Settings?tab=modules';
    // Behind a proxy the certificate is the proxy's
    const https = httpsSettings(db);
    const letsEncrypt = !deps.app.proxy.enabled && https.enabled && https.mode === 'letsencrypt';
    return [
        // On while its module and one of its services are; stored pictures load as long as the module is on
        { name: t('Online Product Lookup'), servers: 'Open Library, UPC Item DB, Open Food Facts', link: list,
            on: on('lookup') && (['openlibrary', 'upcitemdb', 'openfoodfacts'] as const).some((service) => serviceOn(db, service)) },
        { name: t('Product pictures'), servers: t('picture servers'), link: list, on: on('lookup') },
        { name: t('Safety Data Sheets'), servers: 'PubChem', link: list, on: on('sds') && serviceOn(db, 'pubchem') },
        { name: t('Email Delivery'), servers: t('the mail server entered there'), link: list, on: on('email') },
        { name: t('Webhooks & Integrations'), servers: t('addresses entered there'), link: list, on: on('webhooks') },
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
                    <p class="text-muted small mb-3">${t('The app works without internet. Only these functions contact other servers.')}</p>
                    <form method="post" action="/Settings?handler=SaveInternet">${switchRow({
                        name: 'maps', on: switchOn(db, MAPS_KEY), label: t('Map links'), margin: 'mb-2',
                        hint: t("Opens a client's address in Google Maps. When off, the address is plain text."),
                    })}${switchRow({
                        name: 'updates', on: switchOn(db, UPDATES_KEY), label: t('Update check'), margin: 'mb-2',
                        hint: t('Asks GitHub once a day for a newer version.'),
                        ...(updatesConfigured(deps.app) ? {} : { more: t('Not used in this version.') }),
                    })}${switchRow({
                        name: 'tunnels', on: switchOn(db, TUNNELS_KEY), label: t('Tunnels'), margin: 'mb-3',
                        hint: t('Remote access through Cloudflare, localtunnel or Serveo. Turning this off stops a running tunnel.'),
                    })}
                        <button type="submit" class="btn btn-primary">${t('Save')}</button>
                    ${tokenField(raw)}</form>
                    <div id="lookup-sources" class="border-top mt-3 pt-3"></div>
                </div>
                <ul class="list-group list-group-flush border-top small">${join(others(v).map(({ name, servers, link, on }) => html`
                    <li class="list-group-item d-flex justify-content-between align-items-center gap-2">
                        <span class="text-break"><a href="${localUrl(link)}">${name}</a><span class="text-muted d-block">${servers}</span></span>
                        <span class="badge ${on ? 'bg-success' : 'bg-secondary'}">${on ? t('On') : t('Off')}</span>
                    </li>`))}
                </ul>
            </div>
            <script src="${ctx.assets.asset('/js/lookup-sources.js')}"></script>`;
}
