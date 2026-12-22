// The section "Public API" of the tab "Modules" of the Settings page (#65 step 11), a 1:1 port of its part of Index.cshtml: the
// way to the documentation, a new key, the place where a new key is shown once, and the table of the keys, which
// wwwroot/js/settings-apikeys.js fills from /api/apikeys. No key is ever in this markup.
import { html, type Html } from '../../pages/html.ts';
import { section } from './module-sections.ts';
import type { View } from './types.ts';

export function apiSection(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    return section(v, 'api', t('Public API'), () => html`
    <div class="card mb-3" style="max-width: 820px;">
        <div class="card-header fw-semibold"><i class="bi bi-key me-2"></i>${t('Public API')}</div>
        <div class="card-body small">
            <p class="mb-2">
                ${t('Other systems can read consumable stock and record usage.')}
                ${THtml('Send a key in the <code>X-Api-Key</code> header (or as a Bearer token).')}
                ${t('Reusable items and kits are not available.')}
            </p>
            <div class="mb-2">${t('Base address:')} <code id="ak-base"></code></div>
            <a href="/api/docs" target="_blank" rel="noopener" class="btn btn-sm btn-outline-primary">
                <i class="bi bi-book me-1"></i>${t('Open API documentation')}
            </a>
        </div>
    </div>

    <div class="card mb-3" style="max-width: 820px;">
        <div class="card-header fw-semibold">${t('Create key')}</div>
        <div class="card-body">
            <div class="input-group" style="max-width: 460px;">
                <input type="text" id="ak-name" class="form-control" maxlength="60" placeholder="${t('What is this key for? e.g. Kitchen scale')}" />
                <button type="button" class="btn btn-primary" onclick="createApiKey()"><i class="bi bi-plus-lg me-1"></i>${t('Create')}</button>
            </div>
            <span id="ak-add-status" class="small"></span>
        </div>
    </div>

    <div id="ak-reveal" class="alert alert-success d-none" style="max-width: 1080px;">
        <div class="fw-semibold mb-1"><i class="bi bi-exclamation-triangle me-1"></i><span id="ak-reveal-title">${t('New key')}</span></div>
        <div class="small mb-2">${t('Copy it now. For security it is not stored in a readable form and will not be shown again.')}</div>
        <div class="input-group">
            <input type="text" id="ak-reveal-key" class="form-control font-monospace" readonly onclick="this.select()" />
            <button type="button" class="btn btn-outline-secondary" onclick="copyApiKey()"><i class="bi bi-clipboard me-1"></i><span id="ak-copy-label">${t('Copy')}</span></button>
        </div>
        <div id="ak-reveal-note" class="small mt-2"></div>
    </div>

    <div class="card" style="max-width: 1080px;">
        <div class="card-header d-flex align-items-center justify-content-between">
            <span class="fw-semibold">${t('Keys')}</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" onclick="loadApiKeys()" title="${t('Reload')}"><i class="bi bi-arrow-repeat"></i></button>
        </div>
        <div class="card-body">
            <div id="ak-error" class="alert alert-danger d-none"></div>
            <div id="ak-empty" class="text-center text-muted py-3 d-none">${t('No keys yet.')}</div>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead><tr><th>${t('Name')}</th><th>${t('Key')}</th><th>${t('Created')}</th><th>${t('Last used')}</th><th>${t('Status')}</th><th></th></tr></thead>
                    <tbody id="ak-tbody"></tbody>
                </table>
            </div>
        </div>
    </div>`);
}
