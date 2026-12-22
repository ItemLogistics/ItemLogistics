// The tab "App Info" of the Settings page (#65 step 11), a 1:1 port of Index.cshtml: the version, the addresses of the app, for an
// admin the database file, and the button of the update check (lib/update-check.ts), which wwwroot/js/settings-info.js asks. Whether
// there is a newer version is not known here, so nothing says it beside the version. The database file is the one that is open;
// the .NET page wrote a fixed path.
import { localAddress, serverUrl } from '../../lib/local-address.ts';
import { updatesAllowed } from '../../lib/update-check.ts';
import { html } from '../../pages/html.ts';
import { isAdmin } from './roles.ts';
import type { TabContent } from './types.ts';

export const infoTab: TabContent = {
    scripts: ['/js/settings-info.js'],
    body: async ({ ctx, db, visitor, deps }) => {
        const { t } = ctx.texts;
        const { version, httpPort } = deps.app;
        const allowed = updatesAllowed(db, deps.app);
        const network = await localAddress();
        return html`
    <div class="card" style="max-width: 520px;">
        <div class="card-header fw-semibold">${t('Application Info')}</div>
        <div class="card-body">
            <dl class="row mb-3">
                <dt class="col-5">${t('Version')}</dt>
                <dd class="col-7">v${version}</dd>
                <dt class="col-5">${t('Local URL')}</dt>
                <dd class="col-7">
                    <a href="${serverUrl('localhost', httpPort)}" target="_blank">${serverUrl('localhost', httpPort)}</a>
                </dd>
                <dt class="col-5">${t('Network URL')}</dt>
                <dd class="col-7">
                    <a href="${serverUrl(network, httpPort)}" target="_blank">${serverUrl(network, httpPort)}</a>
                </dd>${isAdmin(visitor) ? html`
                <dt class="col-5">${t('Database')}</dt>
                <dd class="col-7 text-break small">${deps.db!.file}</dd>` : ''}
            </dl>${allowed ? html`
            <button id="btn-check-updates" class="btn btn-sm btn-outline-secondary" onclick="checkForUpdates()">
                <i class="bi bi-arrow-repeat me-1"></i> ${t('Check for Updates')}
            </button>
            <span id="update-check-result" class="ms-2 small"></span>` : ''}
        </div>
    </div>`;
    },
};
