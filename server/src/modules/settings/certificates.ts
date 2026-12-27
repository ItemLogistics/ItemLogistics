// The tab "Certificates" of the Settings page (#103, docs/https-local-ca.md): what this server serves over HTTPS, and the
// certificate every device needs once when it comes from the server's own authority, with the QR code that leads to it and the
// steps for each kind of device; above it what is wrong with the certificate (updates/cert-notice.ts), and what can be changed here
// (certificates-names.ts). What is shown is what the server has loaded at its start, not what is saved for the next one, and the
// fingerprint is that of the file the server gives out (hosting/ca-file.ts).
import type { X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CA_FILE, caAddress, certNames, fromLocalCa } from '../../hosting/ca-file.ts';
import { commonName } from '../../hosting/certificate.ts';
import { shortDate } from '../../pages/dates.ts';
import { html, join as joined, type Html } from '../../pages/html.ts';
import { sheet } from '../../pages/sheet.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { certificateWarnings } from '../updates/cert-notice.ts';
import { nameScripts, namesSheet, nextSheet } from './certificates-names.ts';
import { hasUpdater, updatesFor } from './info-update.ts';
import type { TabContent, View } from './types.ts';

const DAY = 86_400_000;

const say = (text: string | Html): Html => html`
            <p class="il-set-say">${text}</p>`;

const note = (text: string): Html => html`
            <div class="il-note">
                <i class="bi bi-info-circle" aria-hidden="true"></i>
                <div>${text}</div>
            </div>`;

const alarm = (text: string): Html => html`
            <div class="il-note il-note-alarm">
                <i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
                <div>${text}</div>
            </div>`;

function until({ ctx: { texts }, now }: View, { validToDate }: X509Certificate): string {
    const day = shortDate(texts, validToDate.toISOString().slice(0, 10)), left = Math.floor((validToDate.getTime() - now) / DAY);
    if (left < 0) return texts.t('{0} (expired)', day);
    return left === 0 ? texts.t('{0} (less than a day left)', day) : texts.tn(left, '{1} ({0} day left)', '{1} ({0} days left)', day);
}

function servedSheet(v: View, cert: X509Certificate, automatic: boolean): Html {
    const { t } = v.ctx.texts;
    const local = fromLocalCa(cert), issuer = commonName(cert.issuer);
    return sheet(t('Served certificate'), html`
            <dl class="il-kv">
                <dt>${t('Names and addresses')}</dt>
                <dd>${certNames(cert).join(', ')}</dd>
                <dt>${t('Issued by')}</dt>
                <dd>${local ? t("the server's own certificate authority") : issuer}</dd>
                <dt>${t('Valid until')}</dt>
                <dd>${until(v, cert)}</dd>
                <dt>${t('Fingerprint (SHA-256)')}</dt>
                <dd><code>${cert.fingerprint256}</code></dd>
            </dl>${automatic ? html`
            <p class="il-set-say mt-3 mb-0">${cert.subject === cert.issuer // The server's own, until the first one was ordered (hosting/acme/service.ts)
        ? t("There is no certificate from Let's Encrypt yet. Until then the server uses one of its own, and every browser warns about it. The server's log names the reason.")
        : t("HTTPS uses Let's Encrypt. The certificate is renewed automatically, and the devices need nothing.")}</p>` : local ? '' : html`
            <p class="il-set-say mt-3 mb-0">${t('This certificate comes from {0} and is not renewed here.', issuer)}</p>`}`);
}

/** The steps for each kind of device, from docs/https-local-ca.md. */
function steps({ t }: PageTexts): Html {
    const kinds: [string, string[]][] = [
        ['iPhone, iPad', [
            t('Scan the code with the camera and open the address in Safari.'),
            t('Under Settings > General > VPN & Device Management, open the downloaded profile and install it.'),
            t('Under Settings > General > About > Certificate Trust Settings, switch on full trust for the certificate. Without this step Safari still shows the warning.'),
        ]],
        ['Android', [
            t('Scan the code with the camera and save the file.'),
            t('Under Settings > Security > More security settings > Encryption & credentials > Install a certificate > CA certificate, choose the file.'),
            t('Android can ask for a screen lock, and says afterwards that the network may be monitored.'),
        ]],
        ['Windows', [
            t('Download the .crt file, open it with a double-click and choose "Install Certificate".'),
            t('Choose "Local Machine" and the store "Trusted Root Certification Authorities".'),
            t('Edge and Chrome use it, and so do recent versions of Firefox.'),
        ]],
        ['macOS', [
            t('Download the .crt file and open it with a double-click: Keychain Access takes it into the keychain "System".'),
            t('Open the certificate there and choose "Always Trust" under "Trust".'),
        ]],
        ['Linux', [
            t('Chrome: under Settings > Privacy and security > Security > Manage certificates > Authorities, import the .crt file and trust it for websites.'),
            t('Firefox: under Settings > Privacy & Security > Certificates > View Certificates > Authorities, import the .crt file and trust it for websites.'),
        ]],
    ];
    return joined(kinds.map(([name, list]) => html`
            <details class="il-more">
                <summary><i class="bi bi-chevron-right" aria-hidden="true"></i>${name}</summary>
                <ol>${joined(list.map((step) => html`
                    <li>${step}</li>`))}
                </ol>
            </details>`));
}

function devicesSheet(v: View, ca: X509Certificate, served: X509Certificate): Html {
    const { t } = v.ctx.texts;
    const address = caAddress(served, v.ctx.shell.host);
    return sheet(t('Certificate for the devices'), html`${say(t('Every phone, tablet and computer needs this certificate once. After that it opens the app without a warning.'))}${address === null ? '' : html`
            <div class="il-ca-code">
                <p>${t('Scan this code with the device.')}</p>
                <canvas id="ca-code" width="180" height="180" role="img" aria-label="${t('QR code of this address')}" data-address="${address}"></canvas>
                <code id="ca-address">${address}</code>
            </div>`}${say(html`<strong>${t('Compare the fingerprint on the device with the one here before trusting it.')}</strong>`)}
            <dl class="il-kv">
                <dt>${t('Name')}</dt>
                <dd>${commonName(ca.subject)}</dd>
                <dt>${t('Valid until')}</dt>
                <dd>${until(v, ca)}</dd>
                <dt>${t('Fingerprint (SHA-256)')}</dt>
                <dd><code id="ca-fingerprint">${ca.fingerprint256}</code></dd>
            </dl>
            <div class="il-set-go mb-3">
                <a class="btn il-btn" href="/ca.crt" download="ca.crt"><i class="bi bi-download" aria-hidden="true"></i>${t('Download as .crt')}</a>
                <a class="btn il-btn" href="/ca.pem" download="ca.pem"><i class="bi bi-download" aria-hidden="true"></i>${t('Download as .pem')}</a>
            </div>${steps(v.ctx.texts)}
            <p class="il-set-say mt-3 mb-0">${t('The menus can have other names on some devices.')}</p>`);
}

/**
 * While HTTPS is off: how the server becomes its own authority, where its tool is installed and none was in use here so far. One
 * that was made but never used is only known to root, so the page does not say that there is none.
 */
function makeOne(v: View): Html | '' {
    const { t } = v.ctx.texts;
    if (!hasUpdater(updatesFor(v)) || existsSync(join(v.deps.db!.dataDir, CA_FILE))) return '';
    return html`
            <p class="il-set-say mt-3 mb-1">${t('The server can issue its certificate itself, with a certificate authority of its own. At the server:')}</p>${joined(['init', 'issue', 'use'].map((command) => html`
            <code class="il-upd-cmd">sudo itemlogistics-cert ${command}</code>`))}
            <p class="il-set-say mt-1 mb-0">${t('"init" is only needed once: if the server has such an authority already, begin with "issue".')}</p>`;
}

function body(v: View): Html {
    const { t } = v.ctx.texts, { app, host } = v.deps;
    if (app.proxy.enabled) return sheet(t('Certificates'), note(t('The proxy in front of the app handles HTTPS. Its certificate is managed there.')));
    const https = host.https ?? null, served = https?.chain()[0];
    if (https === null || served === undefined) return sheet(t('Certificates'), html`${note(t('HTTPS is off.'))}${makeOne(v)}`);
    const ca = host.ca?.() ?? null;
    const own = https.mode === 'manual' && fromLocalCa(served);
    return html`${joined(certificateWarnings(v.ctx.texts, host, v.now, true).map(alarm))}${servedSheet(v, served, https.mode === 'letsencrypt')}${own ? namesSheet(v, served) : ''}${ca === null ? '' : devicesSheet(v, ca, served)}${own ? nextSheet(v, served, (cert) => until(v, cert)) : ''}`;
}

export const certificatesTab: TabContent = {
    body,
    scripts: (v) => {
        const { app, host } = v.deps, served = host.https?.chain()[0];
        if (app.proxy.enabled || served === undefined) return [];
        const own = host.https?.mode === 'manual' && fromLocalCa(served), names = own ? nameScripts(v) : [];
        const codes = (host.ca?.() ?? null) !== null || (own && (host.nextCa?.() ?? null) !== null);
        return [...(codes ? ['/lib/qrcode/qrcode.js'] as const : []), ...names, ...(codes || names.length > 0 ? ['/js/settings-certificates.js'] as const : [])];
    },
};
