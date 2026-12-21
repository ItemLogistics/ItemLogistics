// The head of every framed page (_Layout.cshtml up to <body>), and the two pieces other pages take too: the scripts of
// the translations (_LanguageScripts.cshtml) and the service worker's script (_PwaScript.cshtml).
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';

/** Before every other script of a page: the translations of a language other than English, then i18n.js. */
export function languageScripts(ctx: PageContext): Html {
    const own = ctx.lang === 'en' ? '' : html`<script src="/i18n/${ctx.lang}.js?v=${ctx.textsVersion}"></script>`;
    return html`${own}<script src="${ctx.assets.asset('/js/i18n.js')}"></script>`;
}

/** The service worker and "Install as app"; the worker's address carries the .NET app's build (shell context). */
export const pwaScript = (ctx: PageContext): Html =>
    html`<script src="${ctx.assets.asset('/js/pwa.js')}" data-sw="${ctx.shell.sw}"></script>`;

/** From <!DOCTYPE html> to <body>: title "{title} - Inventory Store", theme.js before the style sheets. */
export function head(ctx: PageContext, title: string | null): Html {
    const a = ctx.assets;
    return html`<!DOCTYPE html>
<html lang="${ctx.lang}">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>${title ?? ''} - Inventory Store</title>
    <script src="${a.asset('/js/theme.js')}"></script>
    ${languageScripts(ctx)}
    <link rel="icon" type="image/svg+xml" href="/favicon.svg">
    <link rel="alternate icon" href="/favicon.ico">
    <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
    <meta name="theme-color" content="#2563eb">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="default">
    <meta name="apple-mobile-web-app-title" content="Inventory Store">
    <link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
    <link rel="stylesheet" href="/lib/bootstrap/css/bootstrap.min.css" />
    <link rel="stylesheet" href="/lib/bootstrap-icons/font/bootstrap-icons.min.css" />
    <link rel="stylesheet" href="${a.asset('/css/site.css')}" />
    <link rel="stylesheet" href="${a.asset('/css/phone.css')}" />
</head>
<body>
`;
}
