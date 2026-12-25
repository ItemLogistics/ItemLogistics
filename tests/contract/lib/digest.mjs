// What the contract test keeps of an answer. A whole HTML page would never match byte for byte on another server, so a
// page is reduced to what a user and the page's scripts rely on: the language, the title, the headings, the forms
// (where they post and which fields they send), the texts of the alerts, and the parts that differ by role: the links
// of the navigation, the tabs and the buttons. JSON is kept whole, masked. Of a 500 only the status is kept: in
// Development its body is the exception page with a stack trace. The same page comes with a 400 for a value a route cannot
// bind (?show=foo); it is recorded as the plain, empty 400 the app gives outside of Development.
import { maskJson, maskText } from './mask.mjs';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
    return s.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (all, hex, dec, name) =>
        hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : NAMED[name] ?? all);
}

// The visible text of a piece of HTML: tags dropped, entities decoded, white space collapsed.
const textOf = html => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

const attr = (tag, name) => {
    const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
    return m ? decodeEntities(m[1] ?? m[2] ?? m[3]) : null;
};

// The inner HTML of the element whose opening tag ends at `from`, up to its matching closing tag (same tag name,
// nesting counted). Without a closing tag: up to the end.
function inner(html, from, name) {
    let depth = 1;
    for (const m of html.slice(from).matchAll(new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi'))) {
        depth += m[1] ? -1 : 1;
        if (depth === 0) return html.slice(from, from + m.index);
    }
    return html.slice(from);
}

// Scripts, styles and comments hold no page content, only text that looks like it (an alert built in a script string).
const strip = html => html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');

// Every element with the tag `name`: its opening tag and its inner HTML, in page order.
const elements = (page, name) => [...page.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))]
    .map(m => ({ tag: m[0], html: inner(page, m.index + m[0].length, name) }));

// A tab: the target of a Bootstrap tab, modal or collapse (data-bs-target, href="#pane") or a page tab (a link or an
// option whose URL has ?tab=).
const isTab = (name, v) => (name === 'data-bs-target' && v.length > 1) || (name === 'href' && /^#./.test(v))
    || /[?&]tab=/.test(v);

function tabsOf(page) {
    const tabs = [];
    for (const m of page.matchAll(/<[a-zA-Z][\w-]*\b[^>]*>/g))
        for (const name of ['data-bs-target', 'href', 'value']) {
            const v = attr(m[0], name);
            if (v !== null && isTab(name, v)) tabs.push(v);
        }
    return tabs;
}

// A button: its text, or its aria-label or title when it shows only an icon, and its id after a "#".
function buttonOf({ tag, html }) {
    const label = textOf(html) || attr(tag, 'aria-label') || attr(tag, 'title') || '';
    const id = attr(tag, 'id');
    return [label, id === null ? '' : `#${id}`].filter(Boolean).join(' ');
}

const unique = list => [...new Set(list)];

// The user guide without its text and its contents (#200): a changed sentence of the guide is no change of the app, and its own
// tests read it (server/test/guide-*.test.ts). What stays is where they stand and the language of the text
// (htmlDigest does not record that, the fingerprint does); every other page is as it came.
export const withoutGuide = html => html
    .replace(/<article id="guide-text"[^>]*? lang="([^"]*)"[^>]*>[\s\S]*?<\/article>/, '<article id="guide-text" lang="$1"></article>')
    .replace(/<nav id="guide-contents"[\s\S]*?<\/nav>/, '<nav id="guide-contents"></nav>');

// htmlDigest(html, options): { lang, title, h1, headings, forms, alerts, nav, tabs, buttons }, every text masked.
//   headings  the h2 and h3 texts
//   nav       the link targets in <header> and <nav> (the main and the page navigation), once each
//   tabs      see tabsOf, once each
//   buttons   see buttonOf, every <button> in page order
export function htmlDigest(html, options = {}) {
    const page = strip(withoutGuide(html));
    const mask = s => maskText(s, options);
    const title = page.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const digest = {
        lang: attr(page.match(/<html\b[^>]*>/i)?.[0] ?? '', 'lang'),
        title: title ? mask(textOf(title[1])) : null,
        h1: elements(page, 'h1').map(e => mask(textOf(e.html))),
        headings: [...page.matchAll(/<(h[23])\b[^>]*>/gi)].map(m => mask(textOf(inner(page, m.index + m[0].length, m[1])))),
        forms: [],
        alerts: [],
    };
    for (const m of page.matchAll(/<form\b[^>]*>/gi)) {
        const body = inner(page, m.index + m[0].length, 'form');
        const fields = [...body.matchAll(/<(?:input|select|textarea|button)\b[^>]*>/gi)]
            .map(f => attr(f[0], 'name')).filter(n => n !== null);
        const action = attr(m[0], 'action');
        digest.forms.push({
            method: (attr(m[0], 'method') ?? 'get').toLowerCase(),
            action: action === null ? null : mask(action),
            fields,
        });
    }
    // Bootstrap alerts: an element with the class "alert". Empty ones are filled by scripts later and say nothing.
    for (const m of page.matchAll(/<([a-zA-Z][\w-]*)\b[^>]*>/g)) {
        const cls = attr(m[0], 'class');
        if (!cls || !cls.split(/\s+/).includes('alert')) continue;
        const text = textOf(inner(page, m.index + m[0].length, m[1]));
        if (text) digest.alerts.push(mask(text));
    }
    const links = ['header', 'nav'].flatMap(name => elements(page, name))
        .flatMap(e => [...e.html.matchAll(/<a\b[^>]*>/gi)].map(a => attr(a[0], 'href')));
    digest.nav = unique(links.filter(h => h && !h.startsWith('#') && !/^javascript:/i.test(h)).map(mask));
    digest.tabs = unique(tabsOf(page).map(mask));
    digest.buttons = elements(page, 'button').map(e => mask(buttonOf(e))).filter(Boolean);
    return digest;
}

const BIND_ERROR = 'Microsoft.AspNetCore.Http.BadHttpRequestException: ';

// The content type without its parameters ("text/html; charset=utf-8" is "text/html"), "" if there is none.
export const contentType = headers => (headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();

// answerDigest({ status, headers, text }, options): the record that is compared with expected/*.json. With
// options.statusOnly the body is left out (a backup, a file that changes with every build): status, type and Location
// are kept.
export function answerDigest({ status, headers, text }, options = {}) {
    if (status >= 500) return { status };
    if (status === 400 && text.startsWith(BIND_ERROR)) return { status, type: '', body: '' };
    const type = contentType(headers);
    const location = headers.get('location');
    const record = { status, type };
    if (location !== null) record.location = maskText(location, options);
    if (options.statusOnly) return record;
    if (text === '') record.body = '';
    else if (type === 'text/html') record.body = htmlDigest(text, options);
    else if (type === 'application/json' || type.endsWith('+json')) {
        let parsed;
        try { parsed = JSON.parse(text); } catch { parsed = undefined; }
        record.body = parsed === undefined ? maskText(text, options) : maskJson(parsed, options);
    } else record.body = maskText(text, options);
    return record;
}
