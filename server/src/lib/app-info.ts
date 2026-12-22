// What the server knows about its own start (#65 steps 11 and 12): the Settings page shows it, the update check and the
// restart button read it. None of it is secret, and nothing secret may be added: `serve` gets it on its command line, which every user
// of the computer can read.
import { isBlank } from './dotnet-case.ts';

export interface AppInfo {
    readonly version: string;         // "26.1222.0735-il"; "dev" without --app
    readonly repository: string;      // "": not configured
    readonly proxy: { readonly enabled: boolean; readonly redirectToTls: boolean };
    readonly httpPort: number;
    readonly supervised: boolean;     // systemd starts it again
}

type Fields = Readonly<Record<string, unknown>>;

/** An object with exactly these fields, else null. */
function fields(value: unknown, names: readonly string[]): Fields | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const own = Object.keys(value);
    return own.length === names.length && names.every((name) => own.includes(name)) ? value as Fields : null;
}

/**
 * The value of `serve --app` (serve-args.ts): AppInfo as JSON, exactly its fields, each of its type; null for anything
 * else. The version is not blank, and a repository that is none is "", never blanks.
 */
export function parseAppInfo(text: string): AppInfo | null {
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch {
        return null;
    }
    const app = fields(json, ['version', 'repository', 'proxy', 'httpPort', 'supervised']);
    const proxy = fields(app?.['proxy'], ['enabled', 'redirectToTls']);
    if (app === null || proxy === null) return null;
    const { version, repository, httpPort, supervised } = app;
    const { enabled, redirectToTls } = proxy;
    if (typeof version !== 'string' || isBlank(version)) return null;
    if (typeof repository !== 'string' || (repository !== '' && isBlank(repository))) return null;
    if (typeof httpPort !== 'number' || !Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65_535) return null;
    if (typeof supervised !== 'boolean' || typeof enabled !== 'boolean' || typeof redirectToTls !== 'boolean') return null;
    return { version, repository, proxy: { enabled, redirectToTls }, httpPort, supervised };
}
