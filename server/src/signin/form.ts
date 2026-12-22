// The [BindProperty] Input of the Razor forgot, reset and setup pages (#65 steps 8i, 8j), bound and checked as MVC did it:
//   - the values come from the form, then the query, then the form's names in bracket notation (MVC's value
//     providers in that order: Form, QueryString, JQueryForm); a name has the first value of the first of them that
//     has it, an empty value is null (ConvertEmptyStringToNull);
//   - bracket notation as JQueryKeyValuePairNormalizer reads it: "a[b]" is "a.b", "a[]" is "a", "a[0]" stays; a
//     name with a "[" that is not closed is not read (MVC failed the request on it);
//   - the names are "Input.<Field>", with any case; when neither the form (its names in either notation, or a file's)
//     nor the query has a name with the prefix "Input" ("Input", "Input.x", "Input[x]"), the fields bind by their bare
//     names, as MVC falls back to the empty prefix; its errors are then kept under the bare names, so the page's
//     "Input.<Field>" messages and error classes stay empty although the form is shown again (messages);
//   - [Required]: null or white space only fails with "This field is required."; MVC binds white space only as null,
//     so the other rules pass it: [MinLength(n)]: a shorter text fails with "Use at least {1} characters." (n as {1});
//     [MaxLength(n)]: a longer one with "Use at most {1} characters."; [EmailAddress]: a text with no "@" or with one
//     at its start or end, with two, or with a line break fails with "Enter a valid email address."; each counts the
//     text as sent, its white space too; the first failing rule of a field is its message.
import { decodeQueryPart, queryValues } from '../lib/aspnet-query.ts';
import type { PageTexts } from '../pages/texts.ts';
import type { Form } from './logout.ts';
import { isBlank } from './rules.ts';

export interface FieldRule {
    readonly name: string;
    readonly required?: boolean;
    readonly minLength?: number;
    readonly maxLength?: number;
    readonly email?: boolean;
}

export interface BoundInput {
    /** Each field's value, null when it was not given or empty */
    readonly values: Readonly<Record<string, string | null>>;
    /** Each field's first value as sent, '' too; undefined when it was not given */
    readonly raw: Readonly<Record<string, string | undefined>>;
    /** Whether the fields bound with the prefix "Input" (else by their bare names) */
    readonly prefixed: boolean;
    /** Each failing field's message, in the visitor's language */
    readonly errors: Readonly<Record<string, string>>;
    /** The messages the page shows at its fields: the errors, or none when the fields bound by their bare names */
    readonly messages: Readonly<Record<string, string>>;
    readonly valid: boolean;
}

const PREFIX = 'input';
const hasPrefix = (names: readonly string[]): boolean =>
    names.some((n) => { const l = n.toLowerCase(); return l === PREFIX || l.startsWith(`${PREFIX}.`) || l.startsWith(`${PREFIX}[`); });

// A form name in MVC's dotted notation (JQueryKeyValuePairNormalizer.NormalizeJQueryToMvc); null with a "[" not closed
export function dotted(name: string): string | null {
    let out = '';
    let at = 0;
    for (let open = name.indexOf('['); open >= 0; open = name.indexOf('[', at)) {
        const close = name.indexOf(']', open);
        if (close < 0) return null;
        out += name.slice(at, open);
        // "[]" (an array) is left out, an index stays, a field name gets a dot
        if (close > open + 1) out += /^\p{Nd}$/u.test(name[open + 1]!) ? name.slice(open, close + 1) : `.${name.slice(open + 1, close)}`;
        at = close + 1;
    }
    return out + name.slice(at);
}

// The first value of a name among the form's names in bracket notation: the names in their first order, each
// (any case) once, as Request.Form keeps them; undefined when none has it
function bracketValue(form: Form, key: string): string | undefined {
    const wanted = key.toLowerCase();
    const seen = new Set<string>();
    for (const name of form.names) {
        const lower = name.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        if (name.includes('[') && dotted(name)?.toLowerCase() === wanted) return form(name)[0];
    }
    return undefined;
}

// The names of the query of a URL, decoded
function queryNames(url: string): string[] {
    const start = url.indexOf('?');
    if (start < 0) return [];
    const end = url.indexOf('#', start);
    return url.slice(start + 1, end < 0 ? undefined : end).split('&').filter((pair) => pair !== '')
        .map((pair) => decodeQueryPart(pair.includes('=') ? pair.slice(0, pair.indexOf('=')) : pair));
}

/** EmailAddressAttribute.IsValid: one "@", neither first nor last, and no line break. */
export function isEmail(text: string): boolean {
    const at = text.indexOf('@');
    return !text.includes('\r') && !text.includes('\n') && at > 0 && at !== text.length - 1 && at === text.lastIndexOf('@');
}

/** Binds and checks the fields of the form (logout.ts readForm) and the query of url. */
export function bindInput(form: Form, url: string, rules: readonly FieldRule[], t: PageTexts['t']): BoundInput {
    const prefixed = hasPrefix(form.names) || hasPrefix(form.names.map((n) => dotted(n) ?? '')) || hasPrefix(form.files)
        || hasPrefix(queryNames(url));
    const values: Record<string, string | null> = {};
    const raw: Record<string, string | undefined> = {};
    const errors: Record<string, string> = {};
    for (const rule of rules) {
        const key = prefixed ? `Input.${rule.name}` : rule.name;
        const given = form(key);
        const first = given.length > 0 ? given[0] : queryValues(url, key)[0] ?? bracketValue(form, key);
        raw[rule.name] = first;
        const value = first === undefined || first === '' ? null : first;
        values[rule.name] = value;
        const error = isBlank(value) ? (rule.required === true ? t('This field is required.') : null)
            : rule.minLength !== undefined && value!.length < rule.minLength ? t('Use at least {1} characters.', rule.name, rule.minLength)
                : rule.maxLength !== undefined && value!.length > rule.maxLength ? t('Use at most {1} characters.', rule.name, rule.maxLength)
                    : rule.email === true && !isEmail(value!) ? t('Enter a valid email address.') : null;
        if (error !== null) errors[rule.name] = error;
    }
    return { values, raw, prefixed, errors, messages: prefixed ? errors : {}, valid: Object.keys(errors).length === 0 };
}
