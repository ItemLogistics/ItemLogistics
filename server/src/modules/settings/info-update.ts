// An update from files in the tab "App Info" of the Settings page (#103, docs/offline-updates.md, section 4.3), for an admin who may
// install one: two sheets, the form and "Last update". The markup holds every step, all hidden: browser/settings-update.ts asks
// GET /api/updates/status first and shows the one the update is at, so a page opened in the middle goes on there. Without the
// script nothing of it is there.
import { mayManageProtected } from '../../accounts/protected.ts';
import { DATABASE } from '../../db/place.ts';
import { secureEnough, type RequestKind, type UpdaterState } from '../../hosting/updater.ts';
import { html, type Html } from '../../pages/html.ts';
import { sheet, windowFoot, windowHead } from '../../pages/sheet.ts';
import { isAdmin } from './roles.ts';
import type { Script, View } from './types.ts';

/**
 * Where updates are installed, for the admin who asks; "dev" for everybody else, who reads nothing of it. On a site run by a provider
 * only the first admin may ask for one (modules/updates/gate.ts): for the others that is done where the server is managed.
 * kind 'cert': the same for a certificate with other names (certificates-names.ts).
 */
export function updatesFor(v: View, kind: RequestKind = 'update'): UpdaterState {
    if (!isAdmin(v.visitor)) return 'dev';
    const state = v.deps.host.updates?.(kind) ?? 'dev';
    return state === 'dev' || mayManageProtected(v.db, v.visitor.id) ? state : 'none';
}

export const hasUpdater = (state: UpdaterState): boolean => state !== 'dev' && state !== 'none';

export const updateScripts = (state: UpdaterState): readonly Script[] =>
    (hasUpdater(state) ? ['/js/update-notice.js', '/js/update-wait.js', '/js/settings-update.js'] : []);

/** With PostgreSQL the data is in no backup set of an update (update/database.ts), which has to be said before somebody confirms. */
const usesPostgres = (env: NodeJS.ProcessEnv = process.env): boolean => (env[DATABASE] ?? '').trim() !== '';

/** Choosing the two files; the second one is open once the first was accepted. */
const files = (t: View['ctx']['texts']['t']): Html => html`
            <form id="update-form" hidden>
                <div class="il-form">
                    <label for="update-signature">${t('Signature file (.sig.json)')}</label>
                    <input type="file" id="update-signature" class="form-control" accept=".json,application/json" />
                    <label for="update-package">${t('Package (.tar.gz)')}</label>
                    <div>
                        <input type="file" id="update-package" class="form-control" accept=".gz,application/gzip" aria-describedby="update-package-hint" disabled />
                        <div class="form-text" id="update-package-hint">${t('Choose the signature file first.')}</div>
                    </div>
                </div>
            </form>`;

/** In the place of the form where the connection is not secure enough. */
const blocked = (t: View['ctx']['texts']['t']): Html => html`
            <div id="update-blocked" hidden>
                <p class="il-set-say">${t('Updates can only be installed over HTTPS, or in a browser on the server itself.')}</p>
                <p class="il-set-say">${t('Updates are installed at the server:')} <code>sudo itemlogistics-update apply &lt;file&gt;</code></p>
            </div>`;

function installSheet(v: View): Html {
    const { ctx, deps } = v, { texts } = ctx, { t } = texts;
    return html`<div id="update-sheet">${sheet(t('Install update from file'), html`
            <div id="update-say" role="status"></div>${secureEnough(ctx.shell, deps.app) ? files(t) : blocked(t)}
            <div id="update-about" class="il-upd-about" hidden>
                <dl class="il-kv">
                    <dt>${t('Installed version')}</dt>
                    <dd id="update-from"></dd>
                    <dt>${t('New version')}</dt>
                    <dd id="update-to"></dd>
                    <dt>${t('Size')}</dt>
                    <dd id="update-size"></dd>
                    <dt>${t('What is new')}</dt>
                    <dd id="update-notes" class="il-upd-notes"></dd>
                </dl>
                <p class="il-set-say" id="update-by"></p>
                <p class="il-set-say">${usesPostgres()
        ? t('The app is away for about a minute. A backup is taken first, but the data in the PostgreSQL database is not in it. If the new version does not start, the old one comes back by itself, but the data does not go back: the old version then works on it as the new one left it. If the new version made a copy of the data before it changed the tables, the copy is in the data folder under backups.')
        : t('The app is away for about a minute. A backup is taken first. If the new version does not start, the old one comes back by itself.')}</p>
            </div>
            <div id="update-sending" hidden>
                <label for="update-sent" id="update-sent-text"></label>
                <progress id="update-sent" class="il-upd-bar" max="100" value="0"></progress>
                <div class="il-set-go"><button type="button" class="btn il-btn" id="update-cancel">${t('Cancel')}</button></div>
            </div>
            <div class="il-set-go" id="update-go" hidden>
                <button type="button" class="btn il-btn il-btn-go" data-bs-toggle="modal" data-bs-target="#updateModal"><i class="bi bi-box-arrow-in-down" aria-hidden="true"></i>${t('Install update')}</button>
                <button type="button" class="btn il-btn" id="update-discard">${t('Discard')}</button>
            </div>`)}
    <div class="modal fade il-win" id="updateModal" tabindex="-1" aria-labelledby="update-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'update-title', t('Install update'))}
                <form id="update-ask">
                    <div class="modal-body"><p class="mb-0" id="update-question"></p></div>${windowFoot(texts, t('Install update'))}
                </form>
            </div>
        </div>
    </div></div>`;
}

/** Nothing where no updater is, or where another one brings the versions. */
export const updateSheets = (v: View, state: UpdaterState): Html | '' => (!hasUpdater(state) ? '' : html`${state === 'ready' ? installSheet(v) : ''}
    <div id="update-last" hidden>${sheet(v.ctx.texts.t('Last update'), html`
            <dl class="il-kv">
                <dt>${v.ctx.texts.t('Date')}</dt>
                <dd id="update-last-date"></dd>
                <dt>${v.ctx.texts.t('Version')}</dt>
                <dd id="update-last-versions"></dd>
            </dl>
            <div id="update-last-result"></div>`)}</div>`);
