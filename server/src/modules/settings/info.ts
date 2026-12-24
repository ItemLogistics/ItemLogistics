// The tab "App Info" of the Settings page (#65 step 11): the version, the addresses of the app, for an
// admin the database file, and the button of the update check (lib/update-check.ts), which wwwroot/js/settings-info.js asks. Whether
// there is a newer version is not known here, so nothing says it beside the version. The database file is the one that is open;
// the .NET page wrote a fixed path.
import { localAddress, serverUrl } from '../../lib/local-address.ts';
import { updatesAllowed } from '../../lib/update-check.ts';
import { html } from '../../pages/html.ts';
import { sheet } from '../../pages/sheet.ts';
import { isAdmin } from './roles.ts';
import type { TabContent } from './types.ts';

export const infoTab: TabContent = {
    scripts: ['/js/settings-info.js'],
    body: async ({ ctx, db, visitor, deps }) => {
        const { t } = ctx.texts;
        const { version, httpPort } = deps.app;
        const allowed = updatesAllowed(db, deps.app);
        const network = await localAddress();
        return sheet(t('Application Info'), html`
            <dl class="il-kv">
                <dt>${t('Version')}</dt>
                <dd>v${version}</dd>
                <dt>${t('Local URL')}</dt>
                <dd><a href="${serverUrl('localhost', httpPort)}" target="_blank">${serverUrl('localhost', httpPort)}</a></dd>
                <dt>${t('Network URL')}</dt>
                <dd><a href="${serverUrl(network, httpPort)}" target="_blank">${serverUrl(network, httpPort)}</a></dd>${isAdmin(visitor) ? html`
                <dt>${t('Database')}</dt>
                <dd>${deps.db!.file}</dd>` : ''}
            </dl>${allowed ? html`
            <div class="il-set-go">
                <button type="button" id="btn-check-updates" class="btn il-btn" onclick="checkForUpdates()">
                    <i class="bi bi-arrow-repeat" aria-hidden="true"></i>${t('Check for Updates')}
                </button>
                <span id="update-check-result" class="small" role="status"></span>
            </div>` : ''}`);
    },
};
