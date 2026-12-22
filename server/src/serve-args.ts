// The arguments after `serve` (main.ts): --db <absolute database file>, --wwwroot <absolute folder> (#65 step 8c, the
// folder of the pages' scripts and style sheets, pages/assets.ts) and --zones <absolute file> (step 8j, the time zones
// the .NET app offers, lib/time-zones.ts), each at most once and in any order. Anything else, a repeated option or a
// relative path is a usage error: null.
import { isAbsolute } from 'node:path';

export interface ServeArgs {
    readonly db?: string;
    readonly wwwroot?: string;
    readonly zones?: string;
}

// A Map, so a name an object inherits (toString, constructor, __proto__) is no option.
const OPTIONS: ReadonlyMap<string, keyof ServeArgs> = new Map([['--db', 'db'], ['--wwwroot', 'wwwroot'], ['--zones', 'zones']]);

export function parseServeArgs(args: readonly string[]): ServeArgs | null {
    const found: { -readonly [K in keyof ServeArgs]: ServeArgs[K] } = {};
    for (let i = 0; i < args.length; i += 2) {
        const name = OPTIONS.get(args[i]!);
        const value = args[i + 1];
        if (name === undefined || value === undefined || !isAbsolute(value) || found[name] !== undefined) return null;
        found[name] = value;
    }
    return found;
}
