// GET /Offline, a 1:1 port of Offline.cshtml (#65 step 8f): the page the service worker keeps and shows in place of any
// page while the server cannot be reached. It cannot know the visitor's language, so it carries every language and the
// browser picks one; everything it needs is inside it. Open to everyone, also before the first-run setup; it reads no
// context and no database, so it is rendered once at start and served from memory, with no token and no cache headers.
import type { Hono } from 'hono';
import type { Texts } from '../modules/texts/catalog.ts';
import { LANGUAGES } from '../modules/texts/catalog.ts';
import { APP_NAME, THEME_COLOR } from './brand.ts';
import { html, join, pageResponse, type Html } from './html.ts';

// Texts.N: the literal itself, marked for the gate (test/texts-used.test.ts); translated per language below
const N = (text: string): string => text;
const TEXTS = [
    N('No connection'),
    N('The server cannot be reached right now. This page continues by itself as soon as the connection is back.'),
    N('Nothing is booked while there is no connection.'),
    N('Try again'),
    N('The connection is back.'),
    N('Open the start page'),
] as const;

const ICON = 'M10.706 3.294A12.6 12.6 0 0 0 8 3C5.259 3 2.723 3.882.663 5.379a.485.485 0 0 0-.048.736.52.52 0 0 0 .668.05A11.45 11.45 0 0 1 8 4q.946 0 1.852.148zM8 6c-1.905 0-3.68.56-5.166 1.526a.48.48 0 0 0-.063.745.525.525 0 0 0 .652.065 8.45 8.45 0 0 1 3.51-1.27zm2.596 1.404.785-.785q.947.362 1.785.907a.482.482 0 0 1 .063.745.525.525 0 0 1-.652.065 8.5 8.5 0 0 0-1.98-.932zM8 10l.933-.933a6.5 6.5 0 0 1 2.013.637c.285.145.326.524.1.75l-.015.015a.53.53 0 0 1-.611.09A5.5 5.5 0 0 0 8 10m4.905-4.905.747-.747q.886.451 1.685 1.03a.485.485 0 0 1 .047.737.52.52 0 0 1-.668.05 11.5 11.5 0 0 0-1.811-1.07M9.02 11.78c.238.14.236.464.04.66l-.707.706a.5.5 0 0 1-.707 0l-.707-.707c-.195-.195-.197-.518.04-.66A2 2 0 0 1 8 11.5c.374 0 .723.102 1.021.28zm4.355-9.905a.53.53 0 0 1 .75.75l-10.75 10.75a.53.53 0 0 1-.75-.75z';

function language(texts: Texts, code: string): Html {
    const t = texts.translator(code);
    const [none, unreachable, nothingBooked, again, back, start] = TEXTS.map((text) => t(text));
    return html`
    <main lang="${code}" hidden>
        <p class="name">${APP_NAME}</p>
        <div class="sheet" data-state="offline">
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="${ICON}"/></svg>
            <h1>${none}</h1>
            <p>${unreachable}</p>
            <p class="muted">${nothingBooked}</p>
            <button type="button">${again}</button>
        </div>
        <div class="sheet" data-state="back" hidden>
            <h1>${back}</h1>
            <a class="button" href="/">${start}</a>
        </div>
    </main>
`;
}

export function offlinePage(texts: Texts): Html {
    return html`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="${THEME_COLOR}">
    <meta name="robots" content="noindex">
    <title>${APP_NAME}</title>
    <style>
        /* The colours of css/site.css, written here as nothing else is loaded; test/brand.test.ts compares them */
        :root { color-scheme: light dark; --ground: #f4f6f9; --sheet: #ffffff; --line: #dbe1e6; --ink: #1e2530; --mute: #4b5563; --button: #0f5561; --button-hover: #0b4550; --ring: #0f5561; }
        @media (prefers-color-scheme: dark) { :root:not([data-theme=light]) { --ground: #171c24; --sheet: #1e2530; --line: #343f4c; --ink: #f4f6f9; --mute: #b9c3cc; --button: #1f7a8a; --button-hover: #196775; --ring: #7dbbc6; } }
        :root[data-theme=light] { color-scheme: light; }
        :root[data-theme=dark] { color-scheme: dark; --ground: #171c24; --sheet: #1e2530; --line: #343f4c; --ink: #f4f6f9; --mute: #b9c3cc; --button: #1f7a8a; --button-hover: #196775; --ring: #7dbbc6; }
        html, body { margin: 0; min-height: 100%; background: var(--ground); color: var(--ink); font: 15px/1.45 system-ui, sans-serif; }
        body { display: flex; align-items: center; justify-content: center; min-height: 100vh; min-height: 100dvh;
               padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
               box-sizing: border-box; }
        main { width: 400px; max-width: 100%; box-sizing: border-box; padding: 24px 16px; text-align: center; }
        .name { margin: 0 0 20px; font-size: 24px; font-weight: 750; line-height: 1.2; }
        .sheet { background: var(--sheet); border: 1px solid var(--line); border-radius: 10px; padding: 28px 24px; }
        svg { width: 40px; height: 40px; color: var(--mute); }
        h1 { font-size: 24px; font-weight: 750; line-height: 1.2; margin: 0 0 8px; }
        svg + h1 { margin-top: 12px; }
        p { margin: 0 0 12px; }
        .muted { color: var(--mute); }
        button, a.button { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
                 font: inherit; font-weight: 600; min-height: 44px; padding: 0 20px; margin-top: 8px; border: 0; border-radius: 6px;
                 background: var(--button); color: #fff; cursor: pointer; text-decoration: none; }
        :is(button, a.button):hover { background: var(--button-hover); }
        :focus-visible { outline: 3px solid var(--ring); outline-offset: 2px; }
        [hidden] { display: none !important; }
    </style>
</head>
<body>
${join(LANGUAGES.map((code) => language(texts, code)))}<script>
(function () {
    // The language the app was last used in (pwa.js keeps it), else the one of the browser, else English.
    var stored = null, theme = null;
    try { stored = localStorage.getItem('it-lang'); theme = localStorage.getItem('it-theme'); } catch (e) { }
    if (theme) document.documentElement.setAttribute('data-theme', theme);
    var wanted = [stored].concat(navigator.languages || [navigator.language]);
    var pages = document.querySelectorAll('main[lang]');
    var page = pages[0];
    for (var i = 0; i < wanted.length && page === pages[0]; i++) {
        var code = String(wanted[i] || '').split('-')[0].toLowerCase();
        for (var j = 0; j < pages.length; j++) if (pages[j].lang === code) { page = pages[j]; break; }
    }
    page.hidden = false;
    document.documentElement.lang = page.lang;

    // Back as soon as the server answers again: the address is still the page that was asked for. It is
    // loaded once. If this page is still here afterwards, the address was not a page (a file was saved, for
    // example), so it is not loaded again: the start page is offered instead.
    var busy = false, done = false;
    var button = page.querySelector('[data-state=offline] button');
    function check() {
        if (busy || done) return;
        busy = button.disabled = true;
        fetch('/health', { cache: 'no-store' })
            .then(function (r) { if (r.ok) back(); })
            .catch(function () { })
            .then(function () { busy = button.disabled = false; });
    }
    function back() {
        if (done) return;
        done = true;
        clearInterval(timer);
        window.removeEventListener('online', check);
        location.reload();
        setTimeout(function () {
            page.querySelector('[data-state=offline]').hidden = true;
            page.querySelector('[data-state=back]').hidden = false;
        }, 4000);
    }
    var timer = setInterval(check, 5000);
    window.addEventListener('online', check);
    button.addEventListener('click', check);
}());
</script>
</body>
</html>
`;
}

export function registerOfflinePage(app: Hono, texts: Texts): void {
    const page = offlinePage(texts);
    app.get('/Offline', (c) => pageResponse(c, page));
}
