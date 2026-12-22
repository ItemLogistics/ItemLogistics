// UrlEncoder.Default (DefaultUrlEncoder over Basic Latin), which the route values and the query of a link go through
// when the .NET app writes it (RedirectToPage, QueryString.Create): these characters stay, everything else is written
// as %XX of its UTF-8 bytes, a lone surrogate as U+FFFD. encodeURIComponent and URLSearchParams write other bytes.
const URL_SAFE = /^[A-Za-z0-9\-._~!$()*,;@]$/;
const utf8 = new TextEncoder();

/** A query key or value as ASP.NET Core writes it into a link (UrlEncoder.Default.Encode). */
export function urlEncode(value: string): string {
    let out = '';
    for (const char of value.toWellFormed()) {
        if (URL_SAFE.test(char)) out += char;
        else for (const byte of utf8.encode(char)) out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
    return out;
}
