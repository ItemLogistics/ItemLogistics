// The HTTP side of the contract test: built-in fetch, one cookie jar per identity, redirects never followed (the
// redirect itself is part of the contract), and the language chosen per request by Accept-Language.

// The culture cookie would beat Accept-Language, so it is never kept: every request picks its language itself.
const NEVER_KEPT = new Set(['.AspNetCore.Culture']);

export class Jar {
    cookies = new Map();

    // Takes the Set-Cookie headers of an answer. A cookie set empty or already expired is removed.
    store(headers) {
        for (const line of headers.getSetCookie()) {
            const [pair, ...attributes] = line.split(';');
            const at = pair.indexOf('=');
            if (at < 1) continue;
            const name = pair.slice(0, at).trim();
            const value = pair.slice(at + 1).trim();
            if (NEVER_KEPT.has(name)) continue;
            const gone = value === '' || attributes.some(a => {
                const [k, ...v] = a.split('=');
                const key = k.trim().toLowerCase();
                return (key === 'max-age' && Number(v.join('=')) <= 0)
                    || (key === 'expires' && Date.parse(v.join('=')) < Date.now());
            });
            if (gone) this.cookies.delete(name);
            else this.cookies.set(name, value);
        }
    }

    get header() {
        return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }
}

// send(baseUrl, { method, path, lang, jar, headers, form, json, files }): one request. form (an object) is sent
// form-encoded, json as JSON; with files ({ field: { name, type, content } }) the form and the files go as
// multipart/form-data, the way a browser uploads a file. Returns { status, headers, text }.
export async function send(baseUrl, { method = 'GET', path, lang = 'en', jar, headers = {}, form, json, files }) {
    const h = { 'Accept-Language': lang, ...headers };
    if (jar?.cookies.size) h.Cookie = jar.header;
    let body;
    if (files) {
        body = new FormData();
        for (const [name, value] of Object.entries(form ?? {})) body.append(name, value);
        for (const [name, f] of Object.entries(files)) body.append(name, new Blob([f.content], { type: f.type }), f.name);
    } else if (form) {
        body = new URLSearchParams(form);
        h['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (json !== undefined) {
        body = JSON.stringify(json);
        h['Content-Type'] = 'application/json';
    }
    const res = await fetch(new URL(path, baseUrl), { method, headers: h, body, redirect: 'manual' });
    jar?.store(res.headers);
    return { status: res.status, headers: res.headers, text: await res.text() };
}

// The antiforgery token of a page: the layout's hidden input "af-token", else any __RequestVerificationToken field.
export function afToken(html) {
    const tags = html.match(/<input\b[^>]*>/gi) ?? [];
    const tag = tags.find(t => /\bid="af-token"/.test(t)) ?? tags.find(t => /\bname="__RequestVerificationToken"/.test(t));
    return tag?.match(/\bvalue="([^"]*)"/)?.[1] ?? null;
}
