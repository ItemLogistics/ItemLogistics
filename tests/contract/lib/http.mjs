// The HTTP side of the contract test: built-in fetch, one cookie jar per identity, redirects never followed (the
// redirect itself is part of the contract), and the language chosen per request by Accept-Language.
import { request as httpRequest } from 'node:http';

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

// send(baseUrl, { method, path, lang, jar, headers, form, json, files, text, type, raw, bytes }): one request. form (an
// object) is sent form-encoded, json as JSON; with files ({ field: { name, type, content } }) the form and the files go
// as multipart/form-data, the way a browser uploads a file, but a file named body is the plain body; text is sent as it
// is, with the Content-Type type (none when type is null, through node:http, as fetch would add text/plain). raw: the
// headers go exactly as given, through node:http (rawSend): a value of a list is sent as one line per value, and no value
// is trimmed, where fetch would join the lines into one "a, b" and trim each value. bytes: the body is read as bytes and
// returned beside the text (which drops a byte order mark), for a download whose bytes are recorded
// (lib/csv-records.mjs); not with raw.
// Returns { status, headers, text[, bytes] }.
export async function send(baseUrl, { method = 'GET', path, lang = 'en', jar, headers = {}, form, json, files, text, type, raw, bytes }) {
    const h = { 'Accept-Language': lang, ...headers };
    if (jar?.cookies.size) h.Cookie = jar.header;
    let body;
    if (text !== undefined) {
        body = text;
        if (type !== null) h['Content-Type'] = type ?? 'application/json';
    } else if (files?.body) {
        body = files.body.content;
        h['Content-Type'] = files.body.type;
    } else if (files) {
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
    if (raw || (text !== undefined && type === null)) {
        if (bytes) throw new Error('raw: no bytes');
        if (files) throw new Error('raw: no files');
        const res = await rawSend(new URL(path, baseUrl), { method, headers: h, body: body === undefined ? undefined : String(body) });
        jar?.store(res.headers);
        return res;
    }
    const res = await fetch(new URL(path, baseUrl), { method, headers: h, body, redirect: 'manual' });
    jar?.store(res.headers);
    if (!bytes) return { status: res.status, headers: res.headers, text: await res.text() };
    const got = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, text: new TextDecoder().decode(got), bytes: got };
}

// rawSend(url, { method, headers, body }): one request through node:http, the headers as given ({ name: value or
// [values] }), the body a text. Returns { status, headers (a Headers), text } like send.
function rawSend(url, { method, headers, body }) {
    const payload = body === undefined ? undefined : Buffer.from(body, 'utf8');
    const lines = { ...headers };
    if (payload !== undefined) lines['Content-Length'] = String(payload.length);
    return new Promise((resolve, reject) => {
        const req = httpRequest(url, { method, headers: lines }, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const out = new Headers();
                for (let i = 0; i < res.rawHeaders.length; i += 2) out.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
                resolve({ status: res.statusCode, headers: out, text: Buffer.concat(chunks).toString('utf8') });
            });
            res.on('error', reject);
        });
        req.on('error', reject);
        req.end(payload);
    });
}

// The antiforgery token of a page: the layout's hidden input "af-token", else any __RequestVerificationToken field.
export function afToken(html) {
    const tags = html.match(/<input\b[^>]*>/gi) ?? [];
    const tag = tags.find(t => /\bid="af-token"/.test(t)) ?? tags.find(t => /\bname="__RequestVerificationToken"/.test(t));
    return tag?.match(/\bvalue="([^"]*)"/)?.[1] ?? null;
}
