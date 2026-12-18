// ASP.NET Core's Url.IsLocalUrl (UrlHelperBase.CheckIsLocalUrl, which calls SharedUrlHelper.IsLocalUrl), so the sign-out
// in Node sends the user back to the same places the Razor page did (#65 step 5). It is deliberately not the stricter
// check of the language switch (modules/texts/routes.ts isLocal): the logout answer must stay as it was recorded.

// char.IsControl: the C0 controls, DEL and the C1 controls.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** "/" or "/path" but not "//" or "/\", and "~/" or "~/path" but not "~//" or "~/\"; never with a control character. */
export function isLocalUrl(url: string | null | undefined): url is string {
    if (url === null || url === undefined || url === '') return false;
    if (url[0] === '/') {
        if (url.length === 1) return true;
        return url[1] !== '/' && url[1] !== '\\' && !CONTROL.test(url.slice(1));
    }
    if (url[0] === '~' && url[1] === '/') {
        if (url.length === 2) return true;
        return url[2] !== '/' && url[2] !== '\\' && !CONTROL.test(url.slice(2));
    }
    return false;
}

// UrlEncoder.Default (DefaultUrlEncoder over Basic Latin), which the route values of a link go through: these stay,
// everything else is written as %XX of its UTF-8 bytes, a lone surrogate as U+FFFD.
const URL_SAFE = /^[A-Za-z0-9\-._~!$()*,;@]$/;
const utf8 = new TextEncoder();

/** A query value as RedirectToPage writes it into a link (UrlEncoder.Default.Encode). */
export function urlEncode(value: string): string {
    let out = '';
    for (const char of value.toWellFormed()) {
        if (URL_SAFE.test(char)) out += char;
        else for (const byte of utf8.encode(char)) out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
    return out;
}
