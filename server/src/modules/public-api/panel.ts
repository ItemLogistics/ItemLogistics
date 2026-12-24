// The hand-written part of the module's screen in the settings: the way to the documentation, a new key, the place where a new
// key is shown once, and the table of the keys, which js/settings-apikeys.js fills from /api/apikeys. No key is ever in
// this markup.
import { html, type Html } from '../../pages/html.ts';
import { listSheet, sheet } from '../../pages/sheet.ts';
import type { View } from '../settings/types.ts';

export function apiPanel(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    return html`${sheet(t('Public API'), html`
            <p class="il-set-say">
                ${t('Other systems can read consumable stock and record usage.')}
                ${THtml('Send a key in the <code>X-Api-Key</code> header (or as a Bearer token).')}
                ${t('Reusable items and kits are not available.')}
            </p>
            <p>${t('Base address:')} <code id="ak-base"></code></p>
            <a href="/api/docs" target="_blank" rel="noopener" class="btn il-btn"><i class="bi bi-book" aria-hidden="true"></i>${t('Open API documentation')}</a>`)}${sheet(t('Create key'), html`
            <div class="il-form">
                <label for="ak-name">${t('Name')}</label>
                <input type="text" id="ak-name" class="form-control" maxlength="60" placeholder="${t('What is this key for? e.g. Kitchen scale')}" />
            </div>
            <div class="il-set-go">
                <button type="button" class="btn il-btn il-btn-go" onclick="createApiKey()"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Create')}</button>
                <span id="ak-add-status" class="small" role="status"></span>
            </div>`)}
    <div id="ak-reveal" class="alert alert-success d-none">
        <div class="fw-semibold"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i><span id="ak-reveal-title">${t('New key')}</span></div>
        <p>${t('Copy it now. For security it is not stored in a readable form and will not be shown again.')}</p>
        <div class="il-set-add">
            <input type="text" id="ak-reveal-key" class="form-control font-monospace" aria-label="${t('New key')}" readonly onclick="this.select()" />
            <button type="button" class="btn il-btn" onclick="copyApiKey()"><i class="bi bi-clipboard" aria-hidden="true"></i><span id="ak-copy-label">${t('Copy')}</span></button>
        </div>
        <div id="ak-reveal-note"></div>
    </div>${listSheet(t('Keys'), html`
        <div id="ak-error" class="alert alert-danger d-none" role="alert"></div>
        <div id="ak-empty" class="il-inv-none d-none">${t('No keys yet.')}</div>
        <div class="table-responsive">
            <table class="table">
                <thead><tr><th>${t('Name')}</th><th class="d-none d-sm-table-cell">${t('Key')}</th><th class="d-none d-md-table-cell">${t('Created')}</th><th class="d-none d-md-table-cell">${t('Last used')}</th><th>${t('Status')}</th><th></th></tr></thead>
                <tbody id="ak-tbody"></tbody>
            </table>
        </div>`, html`<button type="button" class="btn il-btn il-btn-quiet il-btn-sq" onclick="loadApiKeys()" title="${t('Reload')}"><i class="bi bi-arrow-repeat" aria-hidden="true"></i></button>`)}`;
}
