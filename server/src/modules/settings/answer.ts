// What the handlers of the Settings page answer (#65 step 11), and how they read a form.
import type { Context } from 'hono';
import { toJson, type Encoder, type Json } from '../../lib/dotnet-json.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { urlEncode } from '../../lib/url-encode.ts';
import { deletion, oldCookieNames, parseCookies, SESSION_COOKIE } from '../../signin/cookies.ts';
import type { Form } from '../../signin/logout.ts';
import { LOGIN_PATH, OLD_COOKIES } from '../../signin/pages/login.ts';

export const SETTINGS_PATH = '/Settings';

const redirect = (location: string): Response =>
    new Response(null, { status: 302, headers: { Location: location, 'Content-Length': '0' } });

// RedirectToPage(new { tab, success, error, section }): in this order, without the empty ones
function toTab(values: Readonly<Record<string, string | undefined>>): Response {
    const query = Object.entries(values).filter(([, value]) => value !== undefined && value !== '')
        .map(([name, value]) => `${name}=${urlEncode(value!)}`);
    return redirect(`${SETTINGS_PATH}?${query.join('&')}`);
}

/** Back to a tab with the green message. */
export const done = (tab: string, text: string, section?: string): Response => toTab({ tab, success: text, section });
/** Back to a tab with the red message. */
export const failed = (tab: string, text: string, section?: string): Response => toTab({ tab, error: text, section });

/** Forbid(): a signed-in visitor without the role is sent to the sign-in page. */
export const forbidden = (): Response => redirect(LOGIN_PATH);

/** new JsonResult(value). The lists for the pickers and the results of the item handlers write their letters escaped alike. */
export const jsonAnswer = (value: Json, status = 200, encoder: Encoder = 'default'): Response =>
    new Response(toJson(value, encoder), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

/** This device's sign-in ended: its cookies go, and the sign-in page says why. */
export function signInAgain(c: Context, text: string): Response {
    const answer = redirect(`${LOGIN_PATH}?success=${urlEncode(text)}`);
    const old = oldCookieNames(parseCookies(c.req.header('Cookie'))).slice(0, OLD_COOKIES);
    for (const name of [...old, SESSION_COOKIE]) answer.headers.append('Set-Cookie', deletion(name));
    return answer;
}

// A field as MVC binds it to a parameter: the first value of its name, one that is empty or only blanks as null

/** `string?`: as typed, not trimmed; null when it is missing, empty or only blanks. */
export function textOrNull(form: Form, name: string): string | null {
    const value = form(name)[0];
    return value === undefined || isBlank(value) ? null : value;
}

/** `bool?`: null when it is missing or neither true nor false (in any case). A `bool` is flag(...) === true. */
export function flag(form: Form, name: string): boolean | null {
    const value = trimNet(form(name)[0] ?? '').toLowerCase();
    return value === 'true' ? true : value === 'false' ? false : null;
}

/** `int?`: null when it is missing or no int. An `int` is number(...) ?? 0. */
export const number = (form: Form, name: string): number | null => tryParseInt(trimNet(form(name)[0] ?? ''));
