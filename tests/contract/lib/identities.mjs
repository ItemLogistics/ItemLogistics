// The seven identities a case can be sent as:
//   anonymous                  no cookie (a new empty jar for every request)
//   admin, manager, viewer,    signed in once per run through /Auth/Login, one jar each
//   staff
//   apikey                     no cookie, the Public API key in X-Api-Key
//   tray                       no cookie, the local API key (from DATA_DIR/local-api.key) in X-Local-Secret
// The harness reaches the server only through BASE_URL and the data folder, so it runs unchanged against any server.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Jar, afToken, send } from './http.mjs';
import { API_KEY, PASSWORD, USERS } from './fixtures.mjs';

export const IDENTITIES = ['anonymous', 'admin', 'manager', 'viewer', 'staff', 'apikey', 'tray'];
export const SIGNED_IN = Object.keys(USERS);

const SAFE = new Set(['GET', 'HEAD']);

// signIn(baseUrl, username): a jar holding the sign-in cookie. Throws with the server's answer if sign-in fails.
export async function signIn(baseUrl, username, password = PASSWORD) {
    const jar = new Jar();
    const page = await send(baseUrl, { path: '/Auth/Login', jar });
    const token = afToken(page.text);
    if (page.status !== 200 || !token) throw new Error(`GET /Auth/Login: ${page.status}, token ${token ? 'found' : 'missing'}`);
    const res = await send(baseUrl, {
        method: 'POST', path: '/Auth/Login', jar,
        form: { username, password, __RequestVerificationToken: token },
    });
    if (res.status !== 200) throw new Error(`sign-in of ${username}: ${res.status} ${res.text.slice(0, 200)}`);
    return jar;
}

// identities({ baseUrl, dataDir }): signs the four users in and returns request(identity, request), which sends one
// request as that identity and returns { status, headers, text }.
//
// For an unsafe method (anything but GET and HEAD) a fresh antiforgery token is taken from the page `owner` (default
// "/"), as the identity sees it, and sent both as the form field and as the RequestVerificationToken header, the way
// the app's own scripts do. csrf: false leaves both out; tokenOf: '<identity>' sends the token that identity's page
// carries instead, the token of another sign-in (since #65 step 5 a token is bound to its sign-in).
export async function identities({ baseUrl, dataDir }) {
    const jars = {};
    for (const id of SIGNED_IN) jars[id] = await signIn(baseUrl, USERS[id].username);
    const traySecret = readFileSync(join(dataDir, 'local-api.key'), 'utf8').trim();
    const extra = { apikey: { 'X-Api-Key': API_KEY }, tray: { 'X-Local-Secret': traySecret } };

    async function request(identity, { tokenOf, ...options }) {
        for (const id of [identity, tokenOf ?? identity])
            if (!IDENTITIES.includes(id)) throw new Error(`unknown identity ${id}`);
        const from = tokenOf && { jar: jars[tokenOf] ?? new Jar(), extra: extra[tokenOf] ?? {} };
        return sendWithToken(baseUrl, jars[identity] ?? new Jar(), extra[identity] ?? {}, options, from);
    }

    return { request };
}

// sendWithToken(baseUrl, jar, extra, request[, from]): one request with the cookies of jar and the headers extra, with
// a fresh antiforgery token from the page owner for an unsafe method (see identities above), as the identity sees it,
// or as from ({ jar, extra }) sees it. Phase B also sends with jars of its own: a user of its own signed in for one
// case, or a new jar whose sign-in it checks afterwards.
// A request may carry a raw body (text, with its type) and headers to send exactly as given (raw), and may ask
// for the bytes of the answer (bytes), see send in http.mjs.
export async function sendWithToken(baseUrl, jar, extra,
    { method = 'GET', path, lang = 'en', form, json, files, text, type, raw, bytes, headers = {}, owner = '/', csrf = true }, from) {
    const h = { ...extra, ...headers };
    let body = form;
    if (!SAFE.has(method) && csrf) {
        const page = await send(baseUrl, { path: owner, lang, jar: from?.jar ?? jar, headers: from?.extra ?? extra });
        const token = afToken(page.text);
        // Without it the request would only show the refusal of a missing token
        if (from && !token) throw new Error(`no antiforgery token on ${owner} for the token of another sign-in`);
        if (token) {
            h.RequestVerificationToken = token;
            if (form || files) body = { ...form, __RequestVerificationToken: token };
        }
    }
    return send(baseUrl, { method, path, lang, jar, headers: h, form: body, json, files, text, type, raw, bytes });
}
