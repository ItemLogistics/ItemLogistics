// The tab "Network" of the Settings page (#65 step 11): behind a reverse proxy only how the
// server is set up, as the proxy has the public address and TLS; else HTTPS and the restart
// (network-https.ts).
import { html, type Html } from '../../pages/html.ts';
import { sheet } from '../../pages/sheet.ts';
import { httpsCard } from './network-https.ts';
import type { TabContent, View } from './types.ts';

function behindProxy({ ctx, deps }: View): Html {
    const { t, THtml } = ctx.texts;
    return sheet(t('Network'), html`
            <div class="il-note">
                <i class="bi bi-info-circle" aria-hidden="true"></i>
                <div>
                    <strong>${t('Network settings are disabled when in a hosted environment.')}</strong><br />
                    ${t('This instance runs behind a reverse proxy, which owns the public address and terminates TLS.')}
                    ${t('Remote access, HTTPS and certificates are configured on the proxy, not here.')}
                </div>
            </div>
            <dl class="il-kv">
                <dt>${t('Listening port')}</dt>
                <dd>${deps.app.httpPort} <span class="text-muted">${t('(plain HTTP, from the proxy)')}</span></dd>
                <dt>${t('Redirect to TLS')}</dt>
                <dd>${deps.app.proxy.redirectToTls ? t('Enabled') : t('Disabled')}</dd>
                <dt>${t('Configured in')}</dt>
                <dd>${THtml('<code>Environment=ITEMLOGISTICS_PROXY_PORT</code> / <code>ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS</code> in the systemd unit')}</dd>
            </dl>`);
}

export const networkTab: TabContent = {
    body: (v) => (v.deps.app.proxy.enabled ? behindProxy(v) : httpsCard(v)),
    scripts: ['/js/settings-network.js'],
};
