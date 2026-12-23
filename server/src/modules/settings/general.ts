// The tab "General" of the Settings page (#65 step 11), a 1:1 port of its part of Index.cshtml: the time zone of the site, its
// public address, and the card of everything that goes online (internet-list.ts).
//
// The handlers, for admins only (handlers.ts). Each saves in one transaction:
//   SaveGeneral         timeZoneId: an id of the list (lib/time-zones.ts), the stored one as it is, or nothing for each viewer's
//                       device zone. The .NET app keeps the zone in memory, so it is told to read it again (lib/reload.ts)
//   SavePublicBaseUrl   publicBaseUrl: an absolute http or https address without the slashes at its end, or nothing. One of the
//                       protected settings: accounts/protected.ts says who may change it
//   SaveInternet        maps, updates, tunnels: the three switches of the card, all of them on every save. Tunnels off stops a
//                       running one before the answer
import { mayManageProtected } from '../../accounts/protected.ts';
import { trimEnds, trimNet } from '../../lib/dotnet-case.ts';
import { askReload, TUNNELS_KEY } from '../../lib/reload.ts';
import { setSwitch, setting, setValue } from '../../lib/settings.ts';
import { UPDATES_KEY } from '../../lib/update-check.ts';
import { urlRefusal } from '../../notify/webhook-url.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { ZONE_SETTING } from '../../signin/pages/setup.ts';
import { PUBLIC_BASE_URL_KEY } from '../../signin/reset-mail.ts';
import { done, failed, flag, forbidden, textOrNull } from './answer.ts';
import { internetList, MAPS_KEY } from './internet-list.ts';
import type { Run, TabContent, View } from './types.ts';

function timeZone({ ctx: { texts: { t } }, db, raw, deps }: View): Html {
    const stored = setting(db, ZONE_SETTING) ?? '';
    // A stored id that is not in the list (which is empty when its file could not be read) stays in the choice. Without it the
    // browser would choose the first option, and the next save would clear the zone
    const { options } = deps.zones;
    const zones = stored.trim() === '' || deps.zones.has(stored) ? options : [{ id: stored, display: stored }, ...options];
    return html`
            <div class="card">
                <div class="card-header fw-semibold">${t('Time Zone')}</div>
                <div class="card-body">
                    <p class="text-muted small mb-3">
                        ${t('Times are stored in UTC and shown in the time zone you pick here — the time zone of your location.')}
                        ${t('This keeps everyone on the same clock no matter where the server runs or which device people use.')}
                        ${t("If left unset, each person sees times in their own device's time zone.")}
                    </p>
                    <form method="post" action="/Settings?handler=SaveGeneral">
                        <div class="mb-3">
                            <label class="form-label">${t('Time zone')}</label>
                            <select name="timeZoneId" class="form-select">
                                <option value=""${attrs({ selected: stored === '' ? 'selected' : null })}>
                                    ${t("Use each viewer's device time zone")}
                                </option>${join(zones.map(({ id, display }) => html`
                                <option value="${id}"${attrs({ selected: id === stored ? 'selected' : null })}>${display}</option>`))}
                            </select>
                        </div>
                        <button type="submit" class="btn btn-primary">${t('Save')}</button>
                    ${tokenField(raw)}</form>
                </div>
            </div>`;
}

function publicBaseUrl({ ctx: { texts: { t, THtml } }, db, visitor, raw }: View): Html {
    if (!mayManageProtected(db, visitor.id)) return html`
            <div class="card">
                <div class="card-header fw-semibold">${t('Public Base URL')}</div>
                <div class="card-body">
                    <p class="text-muted small mb-0">
                        <i class="bi bi-lock me-1"></i>${t('Managed by the system administrator on this hosted instance.')}
                    </p>
                </div>
            </div>`;
    return html`
            <div class="card">
                <div class="card-header fw-semibold">${t('Public Base URL')}</div>
                <div class="card-body">
                    <p class="text-muted small mb-3">
                        ${t('The address people use to reach this app from outside — used wherever the app needs to build an absolute link back to itself server-side (currently: password-reset emails and the link to My Account in other emails).')}
                        ${THtml('<strong>Set this if the app is reachable over the internet</strong> (including via a tunnel) or through a proxy. Without it, password-reset emails are only sent if the app was opened with the name or IP address of this computer, and other emails come without the link.')}
                    </p>
                    <form method="post" action="/Settings?handler=SavePublicBaseUrl">
                        <div class="mb-3">
                            <label class="form-label">${t('Public base URL')}</label>
                            <input type="url" name="publicBaseUrl" class="form-control" style="max-width:420px"${attrs({ value: setting(db, PUBLIC_BASE_URL_KEY) })} placeholder="https://inventory.example.com" />
                        </div>
                        <button type="submit" class="btn btn-primary">${t('Save')}</button>
                    ${tokenField(raw)}</form>
                </div>
            </div>`;
}

export const generalTab: TabContent = {
    body: (v) => html`
    <div class="row g-4" style="max-width: 640px;">
        <div class="col-12">${timeZone(v)}
        </div>

        <div class="col-12">${publicBaseUrl(v)}
        </div>

        <div class="col-12">${internetList(v)}
        </div>
    </div>`,
};

/** A text field without the blanks around it; null when nothing is left. */
const trimmed = (value: string | null): string | null => (value === null ? null : trimNet(value));

export const saveGeneral: Run = async ({ db, form, t, deps, write }) => {
    const zone = trimmed(textOrNull(form, 'timeZoneId'));
    if (zone !== null && !deps.zones.has(zone) && zone !== setting(db, ZONE_SETTING)) return failed('general', t('Please choose a valid time zone.'));
    await write((d) => setValue(d, ZONE_SETTING, zone, new Date(deps.now())));
    askReload('timezone');
    return done('general', zone === null ? t("Time zone cleared. Times now follow each viewer's device.")
        : t('Time zone saved. Times now display in the selected zone.'));
};

export const savePublicBaseUrl: Run = async ({ db, visitor, form, t, deps, write }) => {
    if (!mayManageProtected(db, visitor.id)) return forbidden();
    const url = trimmed(textOrNull(form, 'publicBaseUrl'));
    if (url !== null && urlRefusal(url) !== null)
        return failed('general', t('Public base URL must be a valid http(s) URL, e.g. https://inventory.example.com.'));
    // It starts with its scheme, so the only slashes at an end are the last ones
    await write((d) => setValue(d, PUBLIC_BASE_URL_KEY, url === null ? null : trimEnds(url, /\//), new Date(deps.now())));
    return done('general', t('Public base URL saved.'));
};

export const saveInternet: Run = async ({ form, t, deps, write }) => {
    const [maps, updates, tunnels] = ['maps', 'updates', 'tunnels'].map((name) => flag(form, name) === true) as [boolean, boolean, boolean];
    await write((d) => {
        const now = new Date(deps.now());
        setSwitch(d, MAPS_KEY, maps, now);
        setSwitch(d, UPDATES_KEY, updates, now);
        setSwitch(d, TUNNELS_KEY, tunnels, now);
    });
    if (!updates) askReload('updates');
    if (!tunnels) await deps.host.stopTunnel();
    return done('general', t('Connections saved.'));
};
