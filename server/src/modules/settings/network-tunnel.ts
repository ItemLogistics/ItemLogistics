// The cards of the tunnels on the tab "Network" of the Settings page, and what they save (#65 step 11), a 1:1 port of
// Index.cshtml but for this:
// - The page does not know how the tunnel stands. It is drawn as stopped, its buttons hidden, and settings-network.js asks
//   /api/tunnel/status at once and draws what it hears.
// - Unused fields of the tunnel form are removed, and each form saves only its own fields.
import { setting, setValue } from '../../lib/settings.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { done, failed, textOrNull } from './answer.ts';
import type { Request, Run, View } from './types.ts';

/** The fields of the forms and their settings, in the order they are written */
const FIELDS = [
    ['tunnelToken', 'tunnel.token'], ['tunnelUrl', 'tunnel.url'], ['ltSubdomain', 'tunnel.lt.subdomain'],
    ['autostart', 'tunnel.autostart'], ['serveoSubdomain', 'tunnel.serveo.subdomain'],
] as const;

/** A saved text, null for one that is missing, empty or only blanks. */
function saved({ db }: View, key: string): string | null {
    const value = setting(db, key) ?? null;
    return value === null || isBlank(value) ? null : value;
}

/** The card on the left: how the tunnel stands, its address and QR code, start and stop. */
export function tunnelStatus(v: View): Html {
    const { t } = v.ctx.texts;
    const serveo = saved(v, 'tunnel.serveo.subdomain'), localtunnel = saved(v, 'tunnel.lt.subdomain');
    return html`
        <div class="col-lg-5">
            <div class="card">
                <div class="card-header fw-semibold d-flex align-items-center justify-content-between">
                    <span><i class="bi bi-cloud me-2"></i>${t('Remote Access')}</span>
                    <span id="tunnel-badge" class="badge bg-secondary">${t('Stopped')}</span>
                </div>
                <div class="card-body">

                    <div id="tunnel-url-section" class="d-none mb-3">
                        <div class="fw-semibold small mb-1">${t('Public URL')}</div>
                        <div class="d-flex align-items-center gap-2 mb-2">
                            <a id="tunnel-url-link" target="_blank" class="text-break small"></a>
                            <button class="btn btn-sm btn-outline-secondary flex-shrink-0"
                                    onclick="navigator.clipboard.writeText(document.getElementById('tunnel-url-link').textContent)"
                                    title="${t('Copy URL')}">
                                <i class="bi bi-clipboard"></i>
                            </button>
                        </div>
                        <div id="qr-container" class="text-center"></div>
                    </div>

                    <div id="tunnel-error" class="d-none alert alert-danger small py-2 mb-3"></div>

                    <div id="tunnel-controls"
                         data-lt-subdomain="${localtunnel ?? ''}" data-serveo-subdomain="${serveo ?? ''}">
                        <div class="d-grid gap-2 d-none">
                            <button class="btn btn-sm btn-primary" onclick="startTunnel('quick')">
                                <i class="bi bi-lightning me-1"></i> ${t('Quick Tunnel')}
                                <span class="text-white-50 ms-1 small">${t('random URL')}</span>
                            </button>${serveo === null ? '' : html`
                            <button class="btn btn-sm btn-success" onclick="startTunnel('serveo')">
                                <i class="bi bi-shield-lock me-1"></i> ${serveo}.serveousercontent.com
                            </button>`}${localtunnel === null ? '' : html`
                            <button class="btn btn-sm btn-outline-success" onclick="startTunnel('localtunnel')">
                                <i class="bi bi-link-45deg me-1"></i> ${localtunnel}.loca.lt
                            </button>`}
                        </div>
                    </div>

                    <div class="form-text mt-2">
                        ${t('Tunnels provide HTTPS remote access and enable the camera barcode scanner from any device.')}
                    </div>
                </div>
            </div>
        </div>`;
}

const step = (n: string, title: string): Html => html`
                                <div class="d-flex align-items-center gap-2 mb-2">
                                    <span class="badge bg-primary rounded-pill">${n}</span>
                                    <strong>${title}</strong>
                                </div>`;

function serveoKey({ ctx: { texts: { t } } }: View, publicKey: string | null): Html {
    if (publicKey === null) return html`
                                <p class="text-muted small mb-2">
                                    ${t('The app generates a unique SSH key pair. The private key is stored securely in the app database. You only do this once.')}
                                </p>
                                <button class="btn btn-sm btn-primary" onclick="generateServeoKey(this)">
                                    <i class="bi bi-key me-1"></i> ${t('Generate SSH Key')}
                                </button>
                                <div id="key-gen-status" class="form-text mt-1"></div>`;
    return html`
                                <p class="text-muted small mb-2">${t('SSH key generated. Copy the public key below:')}</p>
                                <div class="input-group input-group-sm mb-1">
                                    <input type="text" class="form-control font-monospace small"
                                           id="serveo-pubkey" value="${publicKey}" readonly />
                                    <button class="btn btn-outline-secondary" type="button"
                                            onclick="copyServeoKey(this)" title="${t('Copy public key')}">
                                        <i class="bi bi-clipboard"></i>
                                    </button>
                                    <button class="btn btn-outline-warning" type="button"
                                            onclick="regenerateServeoKey(this)" title="${t('Generate a new key (you will need to re-add it to Serveo)')}">
                                        <i class="bi bi-arrow-clockwise"></i>
                                    </button>
                                </div>
                                <div class="form-text"><i class="bi bi-check-circle-fill text-success me-1"></i>${t('Key ready (RSA 4096)')}</div>`;
}

function serveoCard(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    const subdomain = setting(v.db, 'tunnel.serveo.subdomain'), named = saved(v, 'tunnel.serveo.subdomain') !== null;
    const publicKey = setting(v.db, 'serveo.ssh.public') ?? null;
    const open = named || publicKey !== null;
    return html`
                <div class="accordion-item">
                    <h2 class="accordion-header">
                        <button class="accordion-button ${open ? '' : 'collapsed'}"
                                type="button" data-bs-toggle="collapse" data-bs-target="#serveo-section">
                            <i class="bi bi-shield-lock me-2 text-success"></i>
                            Serveo <span class="text-muted ms-2 small">${t('free persistent subdomain')}</span>${named ? html`
                            <span class="badge bg-success ms-2">${t('Configured')}</span>` : ''}
                        </button>
                    </h2>
                    <div id="serveo-section" class="accordion-collapse collapse ${open ? 'show' : ''}">
                        <div class="accordion-body">

                            <div class="mb-4">${step('1', t('Generate your SSH key'))}${serveoKey(v, publicKey)}
                            </div>

                            <div class="mb-4">${step('2', t('Create a Serveo account & add your SSH key'))}
                                <ol class="small ps-3 mb-2">
                                    <li>${THtml('Go to {0} and sign up for a free account.', html`<a href="https://serveo.net" target="_blank">serveo.net</a>`)}</li>
                                    <li>${THtml('In the Serveo Console, go to <strong>SSH Keys</strong> and add your public key from Step 1.')}</li>
                                    <li>${t('With a free account your subdomain is persistent. Upgrade to Pro ($6/mo) to remove the interstitial warning page for visitors.')}</li>
                                </ol>
                                <a href="https://console.serveo.net" target="_blank" class="btn btn-sm btn-outline-secondary">
                                    <i class="bi bi-box-arrow-up-right me-1"></i> ${t('Open Serveo Console')}
                                </a>
                            </div>

                            <div>${step('3', t('Choose your subdomain'))}
                                <p class="small text-muted mb-2">
                                    ${t("Pick a name — once your SSH key is registered it's permanently yours:")}
                                    <code>https://yourname.serveousercontent.com</code>
                                </p>
                                <form method="post" action="/Settings?handler=SaveTunnelConfig">
                                    <div class="input-group input-group-sm mb-2">
                                        <span class="input-group-text">https://</span>
                                        <input name="serveoSubdomain" class="form-control"${attrs({ value: subdomain })} placeholder="myinventory" />
                                        <span class="input-group-text">.serveousercontent.com</span>
                                    </div>
                                    <button type="submit" class="btn btn-sm btn-primary">${t('Save Subdomain')}</button>
                                    ${tokenField(v.raw)}
                                </form>
                            </div>

                        </div>
                    </div>
                </div>`;
}

function localtunnelCard(v: View): Html {
    const { t } = v.ctx.texts;
    const subdomain = setting(v.db, 'tunnel.lt.subdomain'), open = saved(v, 'tunnel.lt.subdomain') !== null;
    return html`
                <div class="accordion-item">
                    <h2 class="accordion-header">
                        <button class="accordion-button ${open ? '' : 'collapsed'}"
                                type="button" data-bs-toggle="collapse" data-bs-target="#lt-section">
                            <i class="bi bi-link-45deg me-2 text-success"></i>
                            localtunnel <span class="text-muted ms-2 small">${t('free persistent subdomain')}</span>
                        </button>
                    </h2>
                    <div id="lt-section" class="accordion-collapse collapse ${open ? 'show' : ''}">
                        <div class="accordion-body">
                            <form method="post" action="/Settings?handler=SaveTunnelConfig">
                                <div class="input-group input-group-sm mb-2">
                                    <span class="input-group-text">https://</span>
                                    <input name="ltSubdomain" class="form-control"${attrs({ value: subdomain })} placeholder="InventoryStore" />
                                    <span class="input-group-text">.loca.lt</span>
                                </div>
                                <div class="form-text mb-2">
                                    ${t('No account needed. Subdomain is first-come-first-served.')}<br/>
                                    ${t('First-time visitors need to bypass the loca.lt landing page once.')}
                                </div>
                                <button type="submit" class="btn btn-sm btn-primary">${t('Save')}</button>
                                ${tokenField(v.raw)}
                            </form>
                        </div>
                    </div>
                </div>`;
}

export const tunnelCards = (v: View): Html => html`${serveoCard(v)}${localtunnelCard(v)}`;

/** Which tunnel starts with the server; the last card, below HTTPS. */
export function autostartCard(v: View): Html {
    const { t } = v.ctx.texts;
    const autostart = setting(v.db, 'tunnel.autostart');
    const choices: (readonly [string, string])[] = [
        ['', t('Disabled')], ['quick', t('Quick Tunnel (random URL)')], ['serveo', t('Serveo (recommended)')], ['localtunnel', 'localtunnel (loca.lt)'],
        // Nobody can choose it any more, but where it is saved, saving the form as it is keeps it
        ...(autostart === 'named' ? [['named', t('Tunnel with a token')] as const] : []),
    ];
    return html`
                <div class="accordion-item">
                    <h2 class="accordion-header">
                        <button class="accordion-button collapsed" type="button"
                                data-bs-toggle="collapse" data-bs-target="#autostart-section">
                            <i class="bi bi-play-circle me-2"></i>
                            ${t('Auto-start')}
                        </button>
                    </h2>
                    <div id="autostart-section" class="accordion-collapse collapse">
                        <div class="accordion-body">
                            <form method="post" action="/Settings?handler=SaveTunnelConfig">
                                <select name="autostart" class="form-select form-select-sm mb-2">${join(choices.map(([value, label]) => html`
                                    <option value="${value}"${attrs({ selected: value === (autostart ?? '') ? 'selected' : null })}>${label}</option>`))}
                                </select>
                                <button type="submit" class="btn btn-sm btn-primary">${t('Save')}</button>
                                ${tokenField(v.raw)}
                            </form>
                        </div>
                    </div>
                </div>`;
}

/** The answer of every form of the tab behind a reverse proxy, for a page that is old or a post without one; else null. */
export const lockedByProxy = ({ deps, t }: Request): Response | null => (deps.app.proxy.enabled
    ? failed('network', t('Network settings are disabled when in a hosted environment. The reverse proxy owns the public address and TLS.')) : null);

export const saveTunnelConfig: Run = async (r) => {
    const locked = lockedByProxy(r);
    if (locked !== null) return locked;
    const { deps, form, t, write } = r;
    const sent = FIELDS.filter(([field]) => form(field).length > 0);
    await write((db) => {
        for (const [field, key] of sent) setValue(db, key, textOrNull(form, field), new Date(deps.now()));
    });
    return done('network', t('Tunnel settings saved.'));
};
