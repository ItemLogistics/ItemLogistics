// What can be done on the tab "Certificates" of the Settings page (#103, docs/https-local-ca.md, "Names from the browser"), while the
// certificate comes from the server's own authority: another one with other names, chosen from those root names for it, and the
// certificate of the next authority for the devices, while that one waits. wwwroot/js/settings-certificates.js asks the server
// first how a request stands, so the form is hidden until then.
import type { X509Certificate } from 'node:crypto';
import { caAddress, certNames, NEXT_CA_FILE } from '../../hosting/ca-file.ts';
import { commonName } from '../../hosting/certificate.ts';
import { secureEnough } from '../../hosting/updater.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { sheet, windowFoot, windowHead } from '../../pages/sheet.ts';
import { hasUpdater, updatesFor } from './info-update.ts';
import type { Script, View } from './types.ts';

const command = (text: string): Html => html`
            <code class="il-upd-cmd">sudo itemlogistics-cert ${text}</code>`;
const say = (text: string): Html => html`
            <p class="il-set-say mb-1">${text}</p>`;

/** The names that can be chosen: none where the form is not shown, also where nobody may ask for a certificate. */
function offered(v: View): readonly (readonly ['dns' | 'ips', string])[] {
    const { host, app } = v.deps, names = host.certificates?.()?.names;
    if (names === undefined || updatesFor(v, 'cert') !== 'ready' || !secureEnough(v.ctx.shell, app)) return [];
    return [...names.dns.map((name) => ['dns', name] as const), ...names.ips.map((ip) => ['ips', ip] as const)];
}

function form(v: View, served: X509Certificate, names: ReturnType<typeof offered>): Html {
    const { t } = v.ctx.texts, now = certNames(served);
    return html`
            <div id="cert-say" role="status"></div>
            <form id="cert-form" hidden>
                <div class="il-cert-names">${join(names.map(([list, name], i) => html`
                    <div class="form-check">
                        <input type="checkbox" class="form-check-input" id="cert-name-${i}" name="${list}" value="${name}"${attrs({ checked: now.includes(name) })} />
                        <label class="form-check-label" for="cert-name-${i}">${name}</label>
                    </div>`))}
                </div>
                <div class="il-set-go mb-3">
                    <button type="submit" class="btn il-btn il-btn-go"><i class="bi bi-shield-lock" aria-hidden="true"></i>${t('Issue certificate')}</button>
                </div>
            </form>${say(t('Another DNS name is issued once at the server. After that it can be chosen here:'))}${command('issue --dns <name>')}`;
}

/** The question before it, with the addresses that lead here when the one of this page goes. */
const question = ({ ctx: { texts } }: View): Html => html`
    <div class="modal fade il-win" id="certModal" tabindex="-1" aria-labelledby="cert-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'cert-title', texts.t('Issue certificate'))}
                <form id="cert-ask">
                    <div class="modal-body">
                        <p class="mb-0">${texts.t('Issue a new certificate now? The app restarts and is away for a moment.')}</p>
                        <div id="cert-leaving"></div>
                    </div>${windowFoot(texts, texts.t('Issue certificate'))}
                </form>
            </div>
        </div>
    </div>`;

/** Why there is no form, and the way that is always there. `use` takes the last one issued, and that has only the names given for it. */
function atServer(v: View): Html {
    const { t } = v.ctx.texts, state = updatesFor(v, 'cert');
    const why = state === 'restart' ? t('After the next restart of the service, the certificate can be changed here.')
        : state === 'ready' && !secureEnough(v.ctx.shell, v.deps.app) ? t('The certificate can only be changed over HTTPS, or in a browser on the server itself.') : null;
    return html`${why === null ? '' : say(why)}${say(t("The certificate is changed at the server. Without options, the new one has the server's own names and addresses:"))}${command('issue')}${say(t('For others, give every name and address it should have, also the ones from before:'))}${command('issue --dns <name> --ip <address>')}${say(t('Then put the new certificate into the app:'))}${command('use')}`;
}

/** Another certificate; nothing where no updater of this server is, or for somebody who may not ask for one. */
export function namesSheet(v: View, served: X509Certificate): Html | '' {
    if (!hasUpdater(updatesFor(v, 'cert'))) return '';
    const names = offered(v), { t } = v.ctx.texts;
    return html`${sheet(t('Names and addresses under which the app is opened'), names.length === 0 ? atServer(v) : form(v, served, names))}${names.length === 0 ? '' : question(v)}`;
}

export const nameScripts = (v: View): readonly Script[] =>
    (offered(v).length === 0 ? [] : ['/js/update-notice.js', '/js/update-wait.js']);

/** The certificate of the authority that waits, which devices need beside the one of today before the change. */
export function nextSheet(v: View, served: X509Certificate, until: (cert: X509Certificate) => string): Html | '' {
    const next = v.deps.host.nextCa?.() ?? null, { t } = v.ctx.texts;
    if (next === null) return '';
    const address = caAddress(served, v.ctx.shell.host, NEXT_CA_FILE);
    return sheet(t('New certificate authority'), html`${say(t('Put this certificate on every device beside the old one. When all have it, at the server:'))}${command('rollover --activate')}${address === null ? '' : html`
            <div class="il-ca-code mt-3">
                <p>${t('Scan this code with the device.')}</p>
                <canvas id="ca-new-code" width="180" height="180" role="img" aria-label="${t('QR code of this address')}" data-address="${address}"></canvas>
                <code id="ca-new-address">${address}</code>
            </div>`}
            <p class="il-set-say"><strong>${t('Compare the fingerprint on the device with the one here before trusting it.')}</strong></p>
            <dl class="il-kv">
                <dt>${t('Name')}</dt>
                <dd>${commonName(next.subject)}</dd>
                <dt>${t('Valid until')}</dt>
                <dd>${until(next)}</dd>
                <dt>${t('Fingerprint (SHA-256)')}</dt>
                <dd><code id="ca-new-fingerprint">${next.fingerprint256}</code></dd>
            </dl>
            <div class="il-set-go">
                <a class="btn il-btn" href="/ca-new.crt" download="ca-new.crt"><i class="bi bi-download" aria-hidden="true"></i>${t('Download as .crt')}</a>
            </div>`);
}
