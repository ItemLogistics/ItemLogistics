// The tab "App Info" of the Settings page (#65 step 11): the version, the addresses of the app, for an
// admin the database file, and the button of the update check (lib/update-check.ts), which wwwroot/js/settings-info.js asks. Whether
// there is a newer version is not known here, so nothing says it beside the version. The database file is the one that is open;
// the .NET page wrote a fixed path. An admin also reads where updates are installed (hosting/updater.ts), with the button of the
// tab "Network" and its script when only a restart is missing for updates in the browser, and installs one here (info-update.ts).
import type { UpdaterState } from '../../hosting/updater.ts';
import { localAddress, serverUrl } from '../../lib/local-address.ts';
import { updatesAllowed } from '../../lib/update-check.ts';
import { html, type Html } from '../../pages/html.ts';
import { sheet } from '../../pages/sheet.ts';
import { updateScripts, updateSheets, updatesFor } from './info-update.ts';
import { restartButton } from './network-https.ts';
import { isAdmin } from './roles.ts';
import type { TabContent, View } from './types.ts';

/** Where updates are installed; nothing in a development tree, and nothing where they can be installed here. */
function updatesLine(v: View, state: UpdaterState): Html | '' {
    const { t } = v.ctx.texts;
    const line = (text: Html | string, more: Html | '' = ''): Html => html`
            <div class="il-set-go"><span class="text-muted">${text}</span>${more}</div>`;
    switch (state) {
        case 'none': return line(t('Updates are not installed here but where this server is managed.'));
        case 'terminal': return line(html`${t('Updates are installed at the server:')} <code>sudo itemlogistics-update apply &lt;file&gt;</code>`);
        case 'restart': return line(t('After the next restart of the service, updates can be installed here.'),
            v.deps.app.supervised ? html`
                ${restartButton(t)}` : '');
        case 'dev': case 'ready': return '';
    }
}

export const infoTab: TabContent = {
    scripts: (v) => {
        const state = updatesFor(v);
        return ['/js/settings-info.js', ...(state === 'restart' && v.deps.app.supervised ? ['/js/settings-network.js'] as const : []), ...updateScripts(state)];
    },
    body: async (v) => {
        const { ctx, db, visitor, deps } = v;
        const { t } = ctx.texts;
        const { version, httpPort } = deps.app;
        const allowed = updatesAllowed(db, deps.app), state = updatesFor(v);
        const network = await localAddress();
        return html`${sheet(t('Application Info'), html`
            <dl class="il-kv">
                <dt>${t('Version')}</dt>
                <dd>v${version}</dd>
                <dt>${t('Local URL')}</dt>
                <dd><a href="${serverUrl('localhost', httpPort)}" target="_blank">${serverUrl('localhost', httpPort)}</a></dd>
                <dt>${t('Network URL')}</dt>
                <dd><a href="${serverUrl(network, httpPort)}" target="_blank">${serverUrl(network, httpPort)}</a></dd>${isAdmin(visitor) ? html`
                <dt>${t('Database')}</dt>
                <dd>${deps.db!.file}</dd>` : ''}
            </dl>${updatesLine(v, state)}${allowed ? html`
            <div class="il-set-go">
                <button type="button" id="btn-check-updates" class="btn il-btn" onclick="checkForUpdates()">
                    <i class="bi bi-arrow-repeat" aria-hidden="true"></i>${t('Check for Updates')}
                </button>
                <span id="update-check-result" class="small" role="status"></span>
            </div>` : ''}`)}${updateSheets(v, state)}`;
    },
};
