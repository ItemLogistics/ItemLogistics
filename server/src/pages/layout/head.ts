// The head of every framed page (_Layout.cshtml up to <body>), and the two pieces other pages take too: the scripts of
// the translations and the service worker's script.
import { html, type Html } from '../html.ts';
import { accentAttribute, favicon } from '../accent.ts';
import { APP_NAME, THEME_COLOR } from '../brand.ts';
import type { PageContext } from '../context.ts';

/** Before every other script of a page: the translations of a language other than English, then i18n.js. */
export function languageScripts(ctx: PageContext): Html {
    const own = ctx.lang === 'en' ? '' : html`<script src="/i18n/${ctx.lang}.js?v=${ctx.textsVersion}"></script>`;
    return html`${own}<script src="${ctx.assets.asset('/js/i18n.js')}"></script>`;
}

/** The service worker and "Install as app"; the worker's address carries the build (shell context). */
export const pwaScript = (ctx: PageContext): Html =>
    html`<script src="${ctx.assets.asset('/js/pwa.js')}" data-sw="${ctx.shell.sw}"></script>`;

/**
 * The app's own style sheets, after Bootstrap: here and on the Terminal. The order counts: a rule of a later file wins over
 * an equal one before it, and phone.css stays last. The font of the text is asked for at once, not only when site.css is read.
 */
export function styleSheets(ctx: PageContext): Html {
    const a = ctx.assets;
    return html`<link rel="preload" href="/fonts/Inter-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="${a.asset('/css/site.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/accents.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/frame.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/parts.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/print.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/windows.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/ui.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/desk.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/item.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/phone.css')}" />`;
}

/** From <!DOCTYPE html> to <body>: title "{title} - ItemLogistics", theme.js before the style sheets. */
export function head(ctx: PageContext, title: string | null): Html {
    const a = ctx.assets;
    return html`<!DOCTYPE html>
<html lang="${ctx.lang}"${accentAttribute(ctx)}>
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>${title ?? ''} - ${APP_NAME}</title>
    <script src="${a.asset('/js/theme.js')}"></script>
    ${languageScripts(ctx)}
    <link rel="icon" type="image/svg+xml" href="${favicon(ctx)}">
    <link rel="alternate icon" href="${a.asset('/favicon.ico')}">
    <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
    <meta name="theme-color" content="${THEME_COLOR}">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="default">
    <meta name="apple-mobile-web-app-title" content="${APP_NAME}">
    <link rel="apple-touch-icon" href="${a.asset('/img/apple-touch-icon.png')}">
    <link rel="stylesheet" href="/lib/bootstrap/css/bootstrap.min.css" />
    <link rel="stylesheet" href="/lib/bootstrap-icons/font/bootstrap-icons.min.css" />
    ${styleSheets(ctx)}
</head>
<body>
`;
}
