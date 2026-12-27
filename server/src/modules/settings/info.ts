// The tab "App Info" of the Settings page (#65 step 11): the version, the addresses of the app and, for an admin, the database
// file, which is the one that is open. Whether there is a newer version is not known here, and nobody is asked. An admin also
// reads where updates are installed (hosting/updater.ts), with the button of the tab "Network" and its script when only a restart
// is missing for updates in the browser, and installs one here (info-update.ts). Below it the addresses of the project: plain
// links, which only the browser opens on a click.
import { hostText, type Place } from '../../db/place.ts';
import type { UpdaterState } from '../../hosting/updater.ts';
import { localAddress, serverUrl } from '../../lib/local-address.ts';
import { html, type Html } from '../../pages/html.ts';
import { sheet } from '../../pages/sheet.ts';
import { updateScripts, updateSheets, updatesFor } from './info-update.ts';
import { restartButton } from './network-https.ts';
import { isAdmin } from './roles.ts';
import type { TabContent, View } from './types.ts';

/** Without a word between the two, so that it reads the same in every language */
const databaseText = (place: Place): string => (place.kind === 'sqlite' ? place.file : `PostgreSQL: ${place.database} (${hostText(place)})`);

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

/**
 * Where the program comes from: GitHub has the releases and takes the reports, the source is worked on at the other address and
 * can be read there. The addresses are written out: a site without internet can open them on another device.
 */
function projectSheet({ t }: View['ctx']['texts']): Html {
    return sheet(t('Project'), html`
            <dl class="il-kv">
                <dt>${t('Project page')}</dt>
                <dd><a href="https://github.com/ItemLogistics/ItemLogistics" target="_blank" rel="noopener">github.com/ItemLogistics/ItemLogistics</a></dd>
                <dt>${t('Releases')}</dt>
                <dd><a href="https://github.com/ItemLogistics/ItemLogistics/releases" target="_blank" rel="noopener">github.com/ItemLogistics/ItemLogistics/releases</a></dd>
                <dt>${t('Report a problem or ask')}</dt>
                <dd><a href="https://github.com/ItemLogistics/ItemLogistics/issues/new/choose" target="_blank" rel="noopener">github.com/ItemLogistics/ItemLogistics/issues/new/choose</a></dd>
                <dt>${t('Source code')}</dt>
                <dd><a href="https://forgejo.skyfar.de/SkyfaR/ItemLogistics" target="_blank" rel="noopener">forgejo.skyfar.de/SkyfaR/ItemLogistics</a></dd>
                <dt>${t('Licence (MIT)')}</dt>
                <dd><a href="https://github.com/ItemLogistics/ItemLogistics/blob/master/LICENSE" target="_blank" rel="noopener">github.com/ItemLogistics/ItemLogistics/blob/master/LICENSE</a></dd>
                <dt>${t('Third-party software')}</dt>
                <dd><a href="https://github.com/ItemLogistics/ItemLogistics/blob/master/NOTICES.md" target="_blank" rel="noopener">github.com/ItemLogistics/ItemLogistics/blob/master/NOTICES.md</a></dd>
            </dl>
            <p class="il-set-say mt-3 mb-0">${t('These pages are on the internet. The app loads nothing from there and works without them. The licences are also in the file NOTICES.md of the package.')}</p>`);
}

export const infoTab: TabContent = {
    scripts: (v) => {
        const state = updatesFor(v);
        return [...(state === 'restart' && v.deps.app.supervised ? ['/js/settings-network.js'] as const : []), ...updateScripts(state)];
    },
    body: async (v) => {
        const { ctx, visitor, deps } = v;
        const { t } = ctx.texts;
        const { version, httpPort } = deps.app;
        const state = updatesFor(v);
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
                <dd>${databaseText(deps.db!.place)}</dd>` : ''}
            </dl>${updatesLine(v, state)}`)}${updateSheets(v, state)}${projectSheet(ctx.texts)}`;
    },
};
