// A choice of a query read as Enum.TryParse and Enum.IsDefined of the .NET app read it (#65 step 9); the cases of
// test/dotnet-enum.test.ts were taken from .NET 11. names: the members of the enum in the order of their values, from 0.
import { equalsIgnoreCase, trimNet } from './dotnet-case.ts';

/** NumberStyles.AllowLeadingSign and AllowTrailingWhite on the trimmed text, then any number of NUL characters. */
const NUMBER = /^[+-]?[0-9]+[\t-\r ]*\0*$/;

/**
 * The member the text names, else null: a name, a number of a member, or names separated by commas, whose values are
 * ORed as .NET does for every enum ("Returned,Lost" of 1 and 2 is the member 3).
 */
export function tryParseEnum<T extends string>(text: string | null | undefined, names: readonly T[], options: { readonly ignoreCase: boolean }): T | null {
    const wanted = trimNet(text ?? '');
    if (wanted === '') return null;
    if (/^[0-9+-]/.test(wanted)) {
        // trimNet cut the white space of .NET at the end too, where a number allows only \t to \r and the space
        const number = (text ?? '').slice((text ?? '').indexOf(wanted[0]!));
        return NUMBER.test(number) ? names[Number.parseInt(number, 10)] ?? null : null;
    }
    let value = 0;
    for (const part of wanted.split(',')) {
        const name = trimNet(part);
        const index = names.findIndex((n) => n === name || (options.ignoreCase && equalsIgnoreCase(n, name)));
        if (index < 0) return null;
        value |= index;
    }
    return names[value] ?? null;
}

/** A choice of a report's filter, any case; anything that is no single member, a list too, gives the fallback. */
export const reportChoice = <T extends string>(text: string | null | undefined, names: readonly T[], fallback: T): T =>
    (text ?? '').includes(',') ? fallback : tryParseEnum(text, names, { ignoreCase: true }) ?? fallback;
