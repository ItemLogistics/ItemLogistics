// The Terminal, a 1:1 port of Terminal/Index.cshtml (#65 step 10f): a stripped-down, touch-first screen for front-desk and
// shop-floor use, a page of its own (no frame). Staff accounts are limited to it; Admins and Managers can also reach it
// from the main bar and, unlike Staff, may restock from here. terminal.js and its parts (terminal-*.js) fill it; the scripts keep
// their order.
import { accentAttribute, favicon } from '../../pages/accent.ts';
import { APP_NAME, THEME_COLOR } from '../../pages/brand.ts';
import { isInRole, type PageContext } from '../../pages/context.ts';
import { html, jsonData, type Html } from '../../pages/html.ts';
import { scanKeepKey } from '../../pages/layout/flags.ts';
import { languageScripts, pwaScript, styleSheets } from '../../pages/layout/head.ts';
import { languageLinks, tokenField } from '../../pages/layout/nav.ts';
import { decodeRaw } from '../../signin/csrf.ts';

const STYLE = html`<style>
        /* Touch-first sizing: everything here is built for a finger on a tablet. */
        html, body { height: 100%; }
        body { overflow-x: hidden; }
        #term-app { max-width: 720px; margin: 0 auto; padding: 1rem; }
        .term-input { font-size: 1.4rem; padding: .75rem 1rem; height: auto; }
        .term-btn { min-height: 64px; font-size: 1.2rem; font-weight: 600; border-radius: 14px; padding: .5rem 1rem;
                    display: inline-flex; align-items: center; justify-content: center; gap: .4rem; }
        /* Picker rows opt out of centering so their item text stays left-aligned. */
        .term-btn.text-start { justify-content: flex-start; }
        .term-btn-lg { min-height: 84px; font-size: 1.5rem; }
        .term-stat { border-radius: 14px; padding: .75rem .5rem; }
        .term-stat-value { font-size: 2rem; font-weight: 700; line-height: 1; }
        .term-stat-label { font-size: .85rem; text-transform: uppercase; letter-spacing: .03em; }
        .term-step-input { font-size: 2rem; font-weight: 700; text-align: center; height: 84px; }
        .term-step-btn { min-width: 84px; min-height: 84px; font-size: 2rem; }
        .term-card { border-radius: 18px; }
        #term-scan-video { width: 100%; max-height: 320px; background: #000; border-radius: 14px; object-fit: cover; }
        /* Scanning several, the camera stays on: the newest row of the list and its status line stay in sight below it, also
           on a phone (360x640). The parts above it are closer together, the heading of the list is one line, a message takes
           the place of the hint, and on a low phone screen the picture is lower and shows the whole frame. The stop button is a small one in the corner of
           the picture, so that its middle, where the labels are aimed, stays free. The hint says how a label counts. */
        #term-scan-hint { display: none; font-size: .85rem; line-height: 1.3; }
        .term-listing #term-scan-hint { display: block; }
        .term-listing #term-scan-wrap { margin-bottom: .5rem !important; }
        .term-listing #term-scan-wrap .card-body { position: relative; padding: .5rem; }
        .term-listing #term-scan-video { max-height: min(320px, 20vh); display: block; }
        .term-listing #term-scan-stop { position: absolute; top: .5rem; right: .5rem; width: 52px !important; min-height: 52px; padding: 0;
                                        margin: 0 !important; border-radius: 0 14px 0 14px; font-size: 1.5rem; }
        .term-listing #term-scan-stop i { margin: 0 !important; }
        .term-listing #term-scan-stop span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
        .term-camera.term-listing > .card, .term-camera.term-listing > .alert { margin-bottom: .5rem !important; }
        .term-camera.term-listing > .card > .card-body { padding: .5rem .75rem; }
        .term-camera.term-listing #term-alert { font-size: 1rem !important; padding: .5rem .75rem !important; }
        .term-camera.term-listing #term-scan-wrap:has(~ #term-alert:not(.d-none)) #term-scan-hint { display: none; }
        .term-camera.term-listing #term-list-box > :first-child { margin-bottom: .25rem !important; }
        .term-camera.term-listing #term-list-box > :first-child > :first-child { font-size: 1.1rem !important; }
        .term-camera.term-listing #term-list-box [data-act=clear] { min-height: 44px; font-size: 1rem; padding: .25rem .75rem; white-space: nowrap; }
        @media (max-height: 720px) and (pointer: coarse) { .term-listing #term-scan-video { max-height: 15vh; object-fit: contain; } }
        /* A very low window on a computer: a lower band of the picture. The scans the list did not take scroll in their box,
           which is lower on a low screen, and lower still on a low window on a computer (the newest row stays in sight). */
        @media (max-height: 600px) and (pointer: fine) { .term-listing #term-scan-video { max-height: 10vh; } }
        .term-listing #term-alert { max-height: 12rem; overflow-y: auto; }
        @media (max-height: 720px) { .term-listing #term-alert { max-height: 6rem; } }
        /* The kit named in a message, with its button beside it: one line where it fits */
        .term-listing #term-alert .scan-kit-line .term-btn { min-height: 48px; font-size: 1rem; padding: .25rem .75rem; }
        @media (max-height: 720px) and (pointer: fine) {
            .term-listing #term-alert { max-height: 4rem; }
            .term-listing #term-alert .scan-kit-line .term-btn { min-height: 32px; padding: 0 .75rem; }
        }
        .term-co-item { font-size: 1.05rem; }
        .client-list { max-height: 240px; }
        .client-row { padding: .65rem .9rem; font-size: 1.1rem; }
    </style>`;

export function terminalPage(ctx: PageContext): Html {
    const { t, THtml } = ctx.texts;
    const a = ctx.assets;
    const user = ctx.shell.user!;
    const role = isInRole(ctx, 'Admin') ? t('Admin') : isInRole(ctx, 'Manager') ? t('Manager') : t('Staff');
    // Restock adds stock, so it stays an ability of Admin and Manager at the Terminal too
    const canRestock = isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager');
    // Where this device keeps the account's open "Scan several" bookings; signing out forgets them
    const keep = scanKeepKey(user.account);
    const jobs = ctx.modules['jobs'] === true;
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
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="default">
    <meta name="apple-mobile-web-app-title" content="${t('Terminal')}">
    <link rel="apple-touch-icon" href="${a.asset('/img/apple-touch-icon.png')}">
    <link rel="stylesheet" href="/lib/bootstrap/css/bootstrap.min.css" />
    <link rel="stylesheet" href="/lib/bootstrap-icons/font/bootstrap-icons.min.css" />
    ${styleSheets(ctx)}
    ${STYLE}
</head>
<body class="bg-body-tertiary">
    <div id="term-app">

        <!-- Header -->
        <div class="d-flex align-items-center justify-content-between mb-3">
            <div class="d-flex align-items-center gap-2">
                <i class="bi bi-upc-scan fs-3 text-primary"></i>
                <div>
                    <div class="fw-bold fs-5 lh-1">${t('Terminal')}</div>
                    <div class="text-muted small">${user.name} · ${role}</div>
                    ${languageLinks(ctx, 'text-muted small text-decoration-none')}
                </div>
            </div>
            <div class="d-flex align-items-center gap-2">
                <button class="btn btn-outline-secondary term-btn px-3" onclick="termToggleTheme()" title="${t('Toggle theme')}">
                    <i id="term-theme-icon" class="bi bi-moon"></i>
                </button>
                <a href="/" class="btn btn-outline-primary term-btn px-3" title="${t('Go to main app')}">
                    <i class="bi bi-house"></i>
                </a>
                <form method="post" action="/Auth/Logout" class="m-0" data-forget="${keep}">
                    <input type="hidden" name="returnUrl" value="/Terminal" />
                    <button type="submit" class="btn btn-outline-danger term-btn px-3" title="${t('Log out')}">
                        <i class="bi bi-box-arrow-left"></i>
                    </button>
                ${tokenField(decodeRaw(user.csrf))}</form>
            </div>
        </div>

        <!-- Search / scan bar -->
        <div class="card term-card shadow-sm mb-3">
            <div class="card-body">
                <div class="d-flex gap-2">
                    <input type="text" id="term-search-input" class="form-control term-input" placeholder="${t('Scan or type SKU or name…')}" autocomplete="off" autofocus />
                    <button class="btn btn-success term-btn px-4" id="term-scan-btn" onclick="termStartScan()" title="${t('Scan with camera')}"><i class="bi bi-camera"></i></button>
                    <button class="btn btn-primary term-btn px-4" onclick="termSearch()" title="${t('Search')}"><i class="bi bi-search"></i></button>
                </div>
                <div id="term-for" class="mt-2"></div>
                <button type="button" id="term-list-btn" class="btn btn-outline-primary term-btn w-100 mt-2" aria-pressed="false" onclick="termToggleList()">
                    <i class="bi bi-list-check"></i> <span id="term-list-text">${t('Scan several')}</span>
                </button>
            </div>
        </div>

        <!-- Live camera -->
        <div id="term-scan-wrap" class="card term-card shadow-sm mb-3 d-none">
            <div class="card-body">
                <video id="term-scan-video" autoplay muted playsinline></video>
                <button id="term-scan-stop" class="btn btn-danger term-btn w-100 mt-2" onclick="termStopScan()" title="${t('Stop camera')}">
                    <i class="bi bi-stop-circle me-1"></i> <span>${t('Stop camera')}</span>
                </button>
                <div id="term-scan-hint" class="text-muted mt-1">${t('Hold the labels in front of the camera one after the other. Each counts once while it stays in the picture. For one more piece, take it out of the picture briefly.')}</div>
            </div>
        </div>

        <!-- Status / feedback -->
        <div id="term-alert" class="alert d-none term-card fs-5 py-3" role="alert"></div>

        <!-- Scan several: filled by scan-list.js -->
        <div id="term-list" class="card term-card shadow-sm mb-3 d-none">
            <div id="term-list-box" class="card-body" data-keep="${keep}" data-account="${user.account}" data-name="${user.name}"></div>
        </div>

        <!-- Result card -->
        <div id="term-result" class="card term-card shadow-sm d-none">
            <div class="card-body">
                <div class="d-flex align-items-start justify-content-between mb-2">
                    <div>
                        <div id="term-item-name" class="fw-bold fs-3 lh-1"></div>
                        <div id="term-item-meta" class="text-muted"></div>
                    </div>
                    <span id="term-stock-badge" class="badge fs-6 d-none"></span>
                </div>

                <div id="term-stock-warning" class="alert alert-danger d-none py-3 px-3 fs-5 fw-semibold">
                    <i class="bi bi-exclamation-octagon-fill me-1"></i><span id="term-stock-warning-text"></span>
                </div>

                <div id="term-warning" class="alert alert-warning d-none py-2 px-3 fs-6">
                    <i class="bi bi-exclamation-triangle-fill me-1"></i><span id="term-warning-text"></span>
                </div>

                <div id="term-maintenance-warning" class="alert alert-warning d-none py-2 px-3 fs-6">
                    <i class="bi bi-tools me-1"></i><span id="term-maintenance-text"></span>
                </div>

                <div id="term-stats" class="row g-2 text-center mb-3"></div>

                <!-- Reusable: checkout + active checkouts -->
                <div id="term-reusable" class="d-none">
                    <div id="term-checkout-box">
                        <div id="term-client">
                            <label class="form-label fs-6 fw-semibold mb-1">${t('Borrower')}</label>
                            <div class="position-relative mb-2">
                                <input type="text" id="term-client-input" class="form-control term-input" placeholder="${t('Search name…')}" autocomplete="off" />
                                <input type="hidden" id="term-client-id" />
                                <div id="term-client-dd" class="client-list d-none"></div>
                            </div>
                        </div>
                        <div class="d-flex align-items-center gap-2 mb-2">
                            <div class="input-group" style="max-width:230px">
                                <button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termStep('term-co-qty',-1)">−</button>
                                <input type="number" id="term-co-qty" class="form-control term-step-input" value="1" min="1">
                                <button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termStep('term-co-qty',1)">+</button>
                            </div>
                        </div>
                        ${jobs ? html`<input type="text" id="term-co-job" class="form-control term-input mb-2" maxlength="50" placeholder="${t('Job number (optional)')}" aria-label="${t('Job number')}" autocomplete="off">` : ''}
                        <button class="btn btn-primary term-btn term-btn-lg w-100" id="term-checkout-btn" onclick="termCheckout()">
                            <i class="bi bi-box-arrow-up-right me-1"></i> <span id="term-checkout-text" class="text-break">${t('Check Out')}</span>
                        </button>
                    </div>
                    <div id="term-active" class="mt-3 d-none">
                        <div class="fw-semibold fs-6 mb-1">${t('Currently out')}</div>
                        <div id="term-active-list"></div>
                    </div>
                </div>

                <!-- Consumable: consume / restock stepper -->
                <div id="term-consumable" class="d-none">
                    ${jobs ? html`<input type="text" id="term-adjust-job" class="form-control term-input mb-2" maxlength="50" placeholder="${t('Job number (optional)')}" aria-label="${t('Job number')}" autocomplete="off">` : ''}
                    <label class="form-label fs-6 fw-semibold mb-1">${t('Adjust stock')}</label>
                    <div class="input-group" style="max-width:300px">
                        <button id="term-consume-btn" class="btn btn-danger term-step-btn" type="button" onclick="termConsume()" title="${t('Consume (use stock)')}">
                            <i class="bi bi-dash-lg"></i>
                        </button>
                        <input type="number" id="term-adjust-qty" class="form-control term-step-input" value="1" min="1">
                        ${canRestock ? html`
                            <button class="btn btn-success term-step-btn" type="button" id="term-restock-btn" onclick="termRestock()" title="${t('Restock (add stock)')}">
                                <i class="bi bi-plus-lg"></i>
                            </button>` : ''}
                    </div>
                    <div class="form-text">${canRestock
                        ? THtml("Tap <span class='text-danger fw-semibold'>−</span> to use stock, + to add stock.")
                        : THtml("Tap <span class='text-danger fw-semibold'>−</span> to use stock.")}</div>
                </div>

                <!-- Kit: built dynamically by terminal-kits.js (renderKitTerminal). -->
                <div id="term-kit" class="d-none" data-can-restock="${canRestock ? '1' : '0'}"></div>

                <button class="btn btn-outline-secondary term-btn w-100 mt-3" onclick="termReset()">
                    <i class="bi bi-arrow-left me-1"></i> ${t('Next item')}
                </button>
            </div>
        </div>

        <!-- A scanned location label: filled by location-card.js -->
        <div id="term-location" class="card term-card shadow-sm d-none">
            <div class="card-body">
                <div id="term-location-box"></div>
                <button class="btn btn-outline-secondary term-btn w-100 mt-3" onclick="termReset()">
                    <i class="bi bi-arrow-left me-1"></i> ${t('Next item')}
                </button>
            </div>
        </div>

        <!-- Not found -->
        <div id="term-notfound" class="card term-card shadow-sm d-none">
            <div class="card-body text-center py-4">
                <i class="bi bi-question-circle fs-1 text-muted d-block mb-2"></i>
                <div class="fs-5 mb-3">${t('No item found.')}</div>
                <button class="btn btn-outline-secondary term-btn" onclick="termReset()">
                    <i class="bi bi-arrow-left me-1"></i> ${t('Try again')}
                </button>
            </div>
        </div>

        <!-- Multiple matches picker -->
        <div id="term-picker" class="card term-card shadow-sm d-none">
            <div class="card-body">
                <div class="fw-semibold fs-5 mb-2">${t('Select an item')}</div>
                <div id="term-picker-list" class="d-grid gap-2"></div>
                <button class="btn btn-outline-secondary term-btn w-100 mt-2" onclick="termReset()">${t('Cancel')}</button>
            </div>
        </div>

    </div>

    <div id="toast-container" class="position-fixed bottom-0 end-0 p-3" style="z-index:1200"></div>
    ${jsonData('app-config', { tz: ctx.shell.tz, modules: { ...ctx.modules } })}
    <script src="/lib/bootstrap/js/bootstrap.bundle.min.js"></script>
    <script src="${a.asset('/js/app-config.js')}"></script>
    <script src="${a.asset('/js/barcode-scanner.js')}"></script>
    <script src="${a.asset('/js/site.js')}"></script>
    <script src="${a.asset('/js/tag-input.js')}"></script>
    <script src="${a.asset('/js/location-card.js')}"></script>
    <script src="${a.asset('/js/unit-card.js')}"></script>
    <script src="${a.asset('/js/check-in-undo.js')}"></script>
    <script src="${a.asset('/js/client-pick.js')}"></script>
    <script src="${a.asset('/js/scan-pieces.js')}"></script>
    <script src="${a.asset('/js/scan-list-core.js')}"></script>
    <script src="${a.asset('/js/scan-list.js')}"></script>
    <script src="${a.asset('/js/scan-keys.js')}"></script>
    <script src="${a.asset('/js/scan-feedback.js')}"></script>
    <script src="${a.asset('/js/scan-several.js')}"></script>
    <script src="${a.asset('/js/terminal-item.js')}"></script>
    <script src="${a.asset('/js/terminal-kits.js')}"></script>
    <script src="${a.asset('/js/terminal.js')}"></script>
    ${pwaScript(ctx)}
</body>
</html>
`;
}
