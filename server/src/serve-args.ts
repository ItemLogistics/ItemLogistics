// The arguments after `serve` (main.ts): --db <absolute database file>, --wwwroot <absolute folder> (#65 step 8c, the
// folder of the pages' scripts and style sheets, pages/assets.ts) and --zones <absolute file> (step 8j, the time zones
// the .NET app offers, lib/time-zones.ts), and --app <JSON> (step 11, what the app knows about itself, lib/app-info.ts),
// each at most once and in any order. Anything else, a repeated option, a relative path or another JSON is a usage error: null.
import { isAbsolute } from 'node:path';
import { parseAppInfo, type AppInfo } from './lib/app-info.ts';

export interface ServeArgs {
    readonly db?: string;
    readonly wwwroot?: string;
    readonly zones?: string;
    readonly app?: AppInfo;
}

// A Map, so a name an object inherits (toString, constructor, __proto__) is no option.
const OPTIONS: ReadonlyMap<string, 'db' | 'wwwroot' | 'zones'> = new Map([['--db', 'db'], ['--wwwroot', 'wwwroot'], ['--zones', 'zones']]);

export function parseServeArgs(args: readonly string[]): ServeArgs | null {
    const found: { -readonly [K in keyof ServeArgs]: ServeArgs[K] } = {};
    for (let i = 0; i < args.length; i += 2) {
        const value = args[i + 1];
        if (args[i] === '--app') {
            const app = value === undefined || found.app !== undefined ? null : parseAppInfo(value);
            if (app === null) return null;
            found.app = app;
            continue;
        }
        const name = OPTIONS.get(args[i]!);
        if (name === undefined || value === undefined || !isAbsolute(value) || found[name] !== undefined) return null;
        found[name] = value;
    }
    return found;
}
