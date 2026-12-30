// The Terminal, a touch-first page for front-desk and shop-floor use, of its own (no frame). All three roles reach it from the main bar, and
// its home button leads them back; only Admins and Managers may restock from here. terminal.ts and its parts (terminal-*.ts) fill it;
// the scripts keep their order. Its style sheet (css/terminal.css) comes first in the body, after those of every page.
import { accentAttribute, favicon } from '../../pages/accent.ts';
import { APP_NAME, THEME_COLOR } from '../../pages/brand.ts';
import { isInRole, type PageContext } from '../../pages/context.ts';
import { attrs, html, join, jsonData, type Html } from '../../pages/html.ts';
import { scanKeepKey } from '../../pages/layout/flags.ts';
import { languageScripts, pwaScript, styleSheets } from '../../pages/layout/head.ts';
import { languageLinks, tokenField } from '../../pages/layout/nav.ts';
import { serviceField } from '../../pages/layout/service-field.ts';
import { assetNumberValue, servicesValue } from '../../pages/layout/tail.ts';
import { kept, slot, slotInline } from '../../pages/parts.ts';
import { decodeRaw } from '../../signin/csrf.ts';
import { cardBack, scanViewPicker } from '../scan-views/view.ts';

type T = PageContext['texts']['t'];

const icon = (name: string, look?: string): Html => html`<i class="bi bi-${name}${look === undefined ? '' : ` ${look}`}"></i>`;
/** What a button with only a picture is called, for the mouse and for screen readers. */
const called = (name: string): Html => attrs({ title: name, 'aria-label': name });

/** One of the large cards below each other. Those a script fills stay hidden until then. */
const card = (id: string | null, inside: Html, { look = 'mb-3', later = true, body = '' } = {}): Html => html`
        <div${attrs({ id, class: ['card term-card shadow-sm', look, later && 'd-none'].filter(Boolean).join(' ') })}>
            <div class="${`card-body ${body}`.trimEnd()}">${inside}</div>
        </div>`;

/** Leads to the next item: all is empty again, and the cursor is in the field. */
const again = (label: string | Html, look = ' w-100 mt-3'): Html => html`
                <button class="btn btn-outline-secondary term-btn${look}" onclick="termReset()">${label}</button>`;
const nextItem = (t: T): Html => again(html`${icon('arrow-left', 'me-1')} ${t('Next item')}`);

/** How many: the field between its two buttons. name: what a screen reader calls it where no label of the page does. */
const quantity = (id: string, width: number, less: Html, more: Html | string, name: string | null = null): Html => html`<div class="input-group" style="max-width:${width}px">${less}
                            <input${attrs({ type: 'number', id, class: 'form-control term-step-input', value: 1, min: 1, 'aria-label': name })}>${more}
                        </div>`;

const jobField = (id: string, t: T): Html =>
    html`<input${attrs({ type: 'text', id, class: 'form-control term-input mb-2', maxlength: 50, placeholder: t('Job number (optional)'), 'aria-label': t('Job number'), autocomplete: 'off' })}>`;

/** Who is signed in as what, and the ways out: light and dark, the main app, signing out, which forgets the bookings kept here. */
function topRow(ctx: PageContext, role: string, keep: string): Html {
    const { t } = ctx.texts, user = ctx.shell.user!, group = 'd-flex align-items-center gap-2';
    return html`<div class="d-flex align-items-center justify-content-between mb-3">
            <div class="${group}">${icon('upc-scan', 'fs-3 text-primary')}
                <div>
                    <div class="term-head fs-5 lh-1">${t('Terminal')}</div>
                    <div class="text-muted small">${user.name} · ${role}</div>
                    ${languageLinks(ctx, 'text-muted small text-decoration-none')}
                </div>
            </div>
            <div class="${group}">
                <button class="btn btn-outline-secondary term-btn px-3" onclick="termToggleTheme()"${called(t('Toggle theme'))}><i id="term-theme-icon" class="bi bi-moon"></i></button>
                <a href="/" class="btn btn-outline-primary term-btn px-3"${called(t('Go to main app'))}>${icon('house')}</a>
                <form method="post" action="/Auth/Logout" class="m-0" data-forget="${keep}">
                    <input${attrs({ type: 'hidden', name: 'returnUrl', value: '/Terminal' })} />
                    <button type="submit" class="btn btn-outline-danger term-btn px-3"${called(t('Log out'))}>${icon('box-arrow-left')}</button>
                ${tokenField(decodeRaw(user.csrf))}</form>
            </div>
        </div>`;
}

/** The one field for every code and name, whom everything is for, and the switch to "Scan several". */
const searchCard = (t: T): Html => card(null, html`
                <div class="d-flex gap-2">
                    <input type="text" id="term-search-input" class="form-control term-input" placeholder="${t('Scan or type SKU or name…')}" autocomplete="off" autofocus />
                    <button class="btn btn-outline-primary term-btn px-4" id="term-scan-btn" onclick="termStartScan()"${called(t('Scan with camera'))}>${icon('camera')}</button>
                    <button class="btn btn-primary term-btn px-4" onclick="termSearch()"${called(t('Search'))}>${icon('search')}</button>
                </div>
                ${slot('term-for', 'mt-2')}
                <button type="button" id="term-list-btn" class="btn btn-outline-primary term-btn w-100 mt-2" aria-pressed="false" onclick="termToggleList()">
                    ${icon('list-check')} <span id="term-list-text">${t('Scan several')}</span>
                </button>`, { later: false });

const cameraCard = (t: T): Html => card('term-scan-wrap', html`<video${attrs({ id: 'term-scan-video', autoplay: true, muted: true, playsinline: true })}></video>
                <button id="term-scan-stop" class="btn btn-danger term-btn w-100 mt-2" onclick="termStopScan()" title="${t('Stop camera')}">${icon('stop-circle', 'me-1')} <span>${t('Stop camera')}</span></button>
                <div id="term-scan-hint" class="text-muted mt-1">${t('Hold the labels in front of the camera one after the other. Each counts once while it stays in the picture. For one more piece, take it out of the picture briefly.')}</div>
            `);

/** What to know before the item is handed out: the id of each, its text, colour, size and picture. */
const WARNINGS = [
    ['term-stock-warning', 'term-stock-warning-text', 'danger', 'py-3 px-3 fs-5 fw-semibold', 'exclamation-octagon-fill'],
    ['term-warning', 'term-warning-text', 'warning', 'py-2 px-3 fs-6', 'exclamation-triangle-fill'],
    ['term-maintenance-warning', 'term-maintenance-text', 'warning', 'py-2 px-3 fs-6', 'tools'],
] as const;
const warnings = (): Html => join(WARNINGS.map(([id, text, tone, look, picture]) => html`
                <div id="${id}" class="alert alert-${tone} d-none ${look}">${icon(picture, 'me-1')}${slotInline(text)}</div>`));

/** A reusable item: to whom and how many, and below it who has some. */
const checkOut = (ctx: PageContext, jobs: boolean, { t } = ctx.texts): Html => html`<div id="term-reusable" class="d-none">
                    <div id="term-checkout-box">
                        <div id="term-client">
                            <label class="form-label fs-6 fw-semibold mb-1" for="term-client-input">${t('Borrower')}</label>
                            <div class="position-relative mb-2">
                                <input type="text" id="term-client-input" class="form-control term-input" placeholder="${t('Search name…')}" autocomplete="off" />
                                ${kept('term-client-id')}${slot('term-client-dd', 'client-list d-none')}
                            </div>
                        </div>${serviceField(ctx, 'term-service', { box: 'mb-2', label: 'form-label fs-6 fw-semibold mb-1', select: 'form-select term-input' })}
                        <div class="d-flex align-items-center gap-2 mb-2">${quantity('term-co-qty', 230,
                            html`<button type="button" class="btn btn-outline-secondary term-step-btn" onclick="termStep('term-co-qty',-1)">−</button>`,
                            html`<button type="button" class="btn btn-outline-secondary term-step-btn" onclick="termStep('term-co-qty',1)">+</button>`, t('Qty'))}</div>
                        ${jobs ? jobField('term-co-job', t) : ''}
                        <button id="term-checkout-btn" class="btn btn-primary term-btn term-btn-lg w-100" onclick="termCheckout()">
                            ${icon('box-arrow-up-right', 'me-1')} <span id="term-checkout-text" class="text-break">${t('Check Out')}</span></button>
                    </div>
                    <div id="term-active" class="mt-3 d-none"><div class="term-head fs-6 mb-1">${t('Currently out')}</div>${slot('term-active-list')}</div>
                </div>`;

/** A consumable: − uses some, + adds some, for those who may. */
const adjust = ({ t, THtml }: PageContext['texts'], jobs: boolean, canRestock: boolean): Html => html`<div id="term-consumable" class="d-none">
                    ${jobs ? jobField('term-adjust-job', t) : ''}
                    <label class="form-label fs-6 fw-semibold mb-1" for="term-adjust-qty">${t('Adjust stock')}</label>
                    ${quantity('term-adjust-qty', 300,
                        html`<button type="button" id="term-consume-btn" class="btn btn-danger term-step-btn" onclick="termConsume()"${called(t('Consume (use stock)'))}>${icon('dash-lg')}</button>`,
                        canRestock ? html`<button type="button" id="term-restock-btn" class="btn btn-success term-step-btn" onclick="termRestock()"${called(t('Restock (add stock)'))}>${icon('plus-lg')}</button>` : '')}
                    <div class="form-text">${canRestock
                        ? THtml("Tap <span class='text-danger fw-semibold'>−</span> to use stock, + to add stock.")
                        : THtml("Tap <span class='text-danger fw-semibold'>−</span> to use stock.")}</div>
                </div>`;

/** The item that was found: loadItem in terminal-item.ts shows the part for its kind. That of a kit is made by terminal-kits.ts. */
const itemCard = (ctx: PageContext, canRestock: boolean): Html => {
    const { t } = ctx.texts, jobs = ctx.modules['jobs'] === true;
    return card('term-result', html`
                <div class="d-flex align-items-start justify-content-between mb-2">
                    <div>${slot('term-item-name', 'term-head fs-3 lh-1')}${slot('term-item-meta', 'text-muted')}</div>
                    ${slotInline('term-stock-badge', 'badge fs-6 d-none')}
                </div>${warnings()}
                ${slot('term-stats', 'row g-2 text-center mb-3')}
                ${checkOut(ctx, jobs)}
                ${adjust(ctx.texts, jobs, canRestock)}
                ${slot('term-kit', 'd-none', { 'data-can-restock': canRestock ? '1' : '0' })}${nextItem(t)}
            `, { look: '' });
};

const notFoundCard = (t: T): Html => card('term-notfound', html`${icon('question-circle', 'fs-1 text-muted d-block mb-2')}
                <div class="fs-5 mb-3">${t('No item found.')}</div>${again(html`${icon('arrow-left', 'me-1')} ${t('Try again')}`, '')}
            `, { look: '', body: 'text-center py-4' });

const pickerCard = (t: T): Html => card('term-picker', html`<div id="term-picker-title" class="term-head fs-5 mb-2">${t('Select an item')}</div>
                ${slot('term-picker-list', 'd-grid gap-2')}${again(t('Cancel'), ' w-100 mt-2')}
            `, { look: '' });

/** Opened from the home screen of a tablet or a phone it has the screen for itself. */
const INSTALLED = [['mobile-web-app-capable', 'yes'], ['apple-mobile-web-app-capable', 'yes'], ['apple-mobile-web-app-status-bar-style', 'default']] as const;

export function terminalPage(ctx: PageContext): Html {
    const { t } = ctx.texts;
    const a = ctx.assets;
    const user = ctx.shell.user!;
    const role = isInRole(ctx, 'Admin') ? t('Admin') : isInRole(ctx, 'Manager') ? t('Manager') : t('Staff');
    // Restock adds stock, so it stays an ability of Admin and Manager at the Terminal too
    const canRestock = isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager');
    // Where this device keeps the account's open "Scan several" bookings; signing out forgets them
    const keep = scanKeepKey(user.account);
    return html`<!DOCTYPE html>
<html lang="${ctx.lang}"${accentAttribute(ctx)}>
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
    <title>${t('Terminal')} - ${APP_NAME}</title>
    <script src="${a.asset('/js/theme.js')}"></script>
    ${languageScripts(ctx)}
    <link rel="icon" type="image/svg+xml" href="${favicon(ctx)}">
    <link rel="manifest" href="/terminal.webmanifest" crossorigin="use-credentials">
    <meta name="theme-color" content="${THEME_COLOR}">
    ${INSTALLED.map(([name, content]) => html`<meta${attrs({ name, content })}>`)}
    <meta name="apple-mobile-web-app-title" content="${t('Terminal')}">
    <link rel="apple-touch-icon" href="${a.asset('/img/apple-touch-icon.png')}">
    <link rel="stylesheet" href="/lib/bootstrap/css/bootstrap.min.css" />
    <link rel="stylesheet" href="/lib/bootstrap-icons/font/bootstrap-icons.min.css" />
    ${styleSheets(ctx)}
</head>
<body class="bg-body-tertiary">
    <link rel="stylesheet" href="${a.asset('/css/terminal.css')}" />
    <div id="term-app">
        ${topRow(ctx, role, keep)}${scanViewPicker(ctx, true)}
        ${searchCard(t)}${cameraCard(t)}
        ${slot('term-alert', 'alert d-none term-card fs-5 py-3', { role: 'alert' })}${cardBack(ctx, 'btn btn-outline-primary term-btn w-100 mb-3')}

        <!-- Scan several: filled by scan-list.js -->
        <div id="term-list" class="card term-card shadow-sm mb-3 d-none">
            <div id="term-list-box" class="card-body" data-keep="${keep}" data-account="${user.account}" data-name="${user.name}"></div>
        </div>
        ${itemCard(ctx, canRestock)}
        <!-- A scanned location label: filled by location-card.js -->${card('term-location', html`${slot('term-location-box')}${nextItem(t)}
            `, { look: '' })}${notFoundCard(t)}${pickerCard(t)}
    </div>

    <div id="toast-container" class="position-fixed bottom-0 end-0 p-3" style="z-index:1200"></div>
    ${jsonData('app-config', { tz: ctx.shell.tz, modules: { ...ctx.modules }, ...assetNumberValue(ctx), ...servicesValue(ctx) })}
    <script src="/lib/bootstrap/js/bootstrap.bundle.min.js"></script>
    <script src="${a.asset('/js/app-config.js')}"></script>
    <script src="${a.asset('/js/barcode-scanner.js')}"></script>
    <script src="${a.asset('/js/site.js')}"></script>
    <script src="${a.asset('/js/tag-input.js')}"></script>
    <script src="${a.asset('/js/location-card.js')}"></script>
    <script src="${a.asset('/js/parts-card.js')}"></script>
    <script src="${a.asset('/js/box-card.js')}"></script>
    <script src="${a.asset('/js/unit-card.js')}"></script>${ctx.modules['software'] === true ? html`
    <script src="${a.asset('/js/unit-software.js')}"></script>` : ''}${ctx.modules['seals'] === true ? html`
    <script src="${a.asset('/js/seal-ask.js')}"></script>
    <script src="${a.asset('/js/unit-seal.js')}"></script>` : ''}
    <script src="${a.asset('/js/write-off.js')}"></script>
    <script src="${a.asset('/js/item-level.js')}"></script>
    <script src="${a.asset('/js/check-in-undo.js')}"></script>
    <script src="${a.asset('/js/client-pick.js')}"></script>${ctx.services === null ? '' : html`
    <script src="${a.asset('/js/service-pick.js')}"></script>`}
    <script src="${a.asset('/js/scan-pieces.js')}"></script>
    <script src="${a.asset('/js/scan-machines.js')}"></script>
    <script src="${a.asset('/js/scan-list-core.js')}"></script>
    <script src="${a.asset('/js/scan-sending.js')}"></script>
    <script src="${a.asset('/js/scan-list.js')}"></script>
    <script src="${a.asset('/js/scan-keys.js')}"></script>
    <script src="${a.asset('/js/scan-feedback.js')}"></script>
    <script src="${a.asset('/js/scan-messages.js')}"></script>
    <script src="${a.asset('/js/scan-camera.js')}"></script>
    <script src="${a.asset('/js/scan-several.js')}"></script>${ctx.modules['machines'] === true ? html`
    <script src="${a.asset('/js/install.js')}"></script>
    <script src="${a.asset('/js/machine-form.js')}"></script>` : ''}${ctx.modules['scan-views'] === true ? html`
    <script src="${a.asset('/js/scan-views.js')}"></script>
    <script src="${a.asset('/js/scan-lines.js')}"></script>
    <script src="${a.asset('/js/scan-out.js')}"></script>
    <script src="${a.asset('/js/scan-in.js')}"></script>
    <script src="${a.asset('/js/scan-review.js')}"></script>
    <script src="${a.asset('/js/scan-parts.js')}"></script>
    <script src="${a.asset('/js/scan-switch.js')}"></script>` : ''}${ctx.modules['seals'] === true ? html`
    <script src="${a.asset('/js/scan-seal.js')}"></script>` : ''}
    <script src="${a.asset('/js/terminal-item.js')}"></script>
    <script src="${a.asset('/js/terminal-kits.js')}"></script>
    <script src="${a.asset('/js/terminal-book.js')}"></script>
    <script src="${a.asset('/js/terminal.js')}"></script>
    ${pwaScript(ctx)}
</body>
</html>
`;
}
