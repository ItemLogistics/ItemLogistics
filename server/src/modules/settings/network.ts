// The tab "Network" of the Settings page (#65 step 11), a 1:1 port of Index.cshtml: behind a reverse proxy only how the
// server is set up, as the proxy has the public address and TLS; else the tunnels (network-tunnel.ts), HTTPS
// (network-https.ts) and the restart. Tunnels that are switched off (tab "General") are not shown at all.
import { TUNNELS_KEY } from '../../hosting/settings.ts';
import { switchOn } from '../../lib/settings.ts';
import { html, type Html } from '../../pages/html.ts';
import { httpsCards } from './network-https.ts';
import { autostartCard, tunnelCards, tunnelStatus } from './network-tunnel.ts';
import type { TabContent, View } from './types.ts';

function behindProxy({ ctx, deps }: View): Html {
    const { t, THtml } = ctx.texts;
    return html`
    <div class="row g-4">
        <div class="col-lg-7">
            <div class="card">
                <div class="card-header fw-semibold">
                    <i class="bi bi-diagram-3 me-2"></i>${t('Network')}
                </div>
                <div class="card-body">
                    <div class="alert alert-info d-flex align-items-start mb-3">
                        <i class="bi bi-info-circle me-2 mt-1"></i>
                        <div>
                            <strong>${t('Network settings are disabled when in a hosted environment.')}</strong>
                            <div class="small mt-1">
                                ${t('This instance runs behind a reverse proxy, which owns the public address and terminates TLS.')}
                                ${t('Remote access, HTTPS and certificates are configured on the proxy, not here.')}
                            </div>
                        </div>
                    </div>
                    <dl class="row mb-0 small">
                        <dt class="col-5">${t('Listening port')}</dt>
                        <dd class="col-7">${deps.app.httpPort} <span class="text-muted">${t('(plain HTTP, from the proxy)')}</span></dd>
                        <dt class="col-5">${t('Redirect to TLS')}</dt>
                        <dd class="col-7">${deps.app.proxy.redirectToTls ? t('Enabled') : t('Disabled')}</dd>
                        <dt class="col-5">${t('Configured in')}</dt>
                        <dd class="col-7 text-break">
                            ${THtml('<code>Environment=Proxy__Port</code> / <code>Proxy__RedirectToTls</code> in the systemd unit')}
                        </dd>
                    </dl>
                </div>
            </div>
        </div>
    </div>`;
}

function direct(v: View): Html {
    const tunnels = switchOn(v.db, TUNNELS_KEY);
    return html`
    <div class="row g-4">
        ${tunnels ? tunnelStatus(v) : ''}
        <div class="col-lg-7">
            <div class="accordion" id="tunnelAccordion">
                ${tunnels ? tunnelCards(v) : ''}
                ${httpsCards(v)}
                ${tunnels ? autostartCard(v) : ''}
            </div>
        </div>
    </div>`;
}

export const networkTab: TabContent = {
    body: (v) => (v.deps.app.proxy.enabled ? behindProxy(v) : direct(v)),
    scripts: ['/lib/qrcode/qrcode.js', '/js/settings-network.js'],
};
