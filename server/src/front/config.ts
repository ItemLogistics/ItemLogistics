// The settings of `server.mjs start` (#65 step 12, PR 12b-1): all of them come from the environment, with the names the
// units, their drop-ins and the updater use (update/service.ts servicePort), read by the
// rules of .NET's configuration. A wrong value, no data folder, an entry of the trusted proxies that is no single address
// and a setting under its old name only (update/setting-names.ts) end the start with 2 (ConfigError).
import { readFileSync } from 'node:fs';
import { isIPv4, isIPv6 } from 'node:net';
import { join, resolve } from 'node:path';
import { ConfigError } from '../config.ts';
import type { AppInfo } from '../lib/app-info.ts';
import { tryParseInt } from '../lib/dotnet-number.ts';
import { webrootFolder } from '../pages/assets.ts';
import { filesOf, ownOldNames, ownSettings, renameText, type OwnSettings } from '../update/setting-names.ts';
import type { ProxySettings } from './addresses.ts';

type Env = Readonly<Record<string, string | undefined>>;

export interface FrontConfig {
    /** The data folder: the database, keys, certificates */
    readonly dataDir: string;
    /** The database file in it */
    readonly database: string;
    readonly development: boolean;
    readonly proxy: ProxySettings;
    /** The folder of the static files and of the pages' scripts */
    readonly webroot: string;
    /** app/COMMIT of the package, "" without it: part of the service worker's address */
    readonly commit: string;
    readonly info: AppInfo;
}

const PORT = 5050;
const DEVELOPMENT_PORT = 5051;

/** A setting of .NET's configuration (Proxy__Port): its names count in any case. */
export function section(env: Env, name: string): string | undefined {
    const wanted = name.toLowerCase();
    const key = Object.keys(env).find((k) => k.toLowerCase() === wanted && env[k] !== undefined);
    return key === undefined ? undefined : env[key];
}

/** The first value bool.TryParse takes: true or false in any case. */
function firstBool(...values: (string | undefined)[]): boolean | null {
    for (const value of values) {
        const text = value?.replace(/^[\s\0]+|[\s\0]+$/g, '').toLowerCase();
        if (text === 'true' || text === 'false') return text === 'true';
    }
    return null;
}

const firstInt = (...values: (string | undefined)[]): number | null =>
    values.map((v) => tryParseInt(v)).find((n) => n !== null) ?? null;

/**
 * A single address as IPAddress.TryParse reads it, or null: IPv6 also in brackets and with a port, IPv4 also with fewer
 * than four numbers and with octal and hexadecimal ones.
 */
export function singleAddress(text: string): string | null {
    const bracketed = text.match(/^\[([^\]]+)\](?::(?:\d*|0x[0-9a-f]+))?$/i);
    const v6 = (bracketed?.[1] ?? text).replace(/%$/, '');
    if (isIPv6(v6)) return v6;
    if (bracketed !== null) return null;
    if (isIPv4(text)) return text;
    const parts = text.split('.');
    if (parts.length > 4 || !parts.every((p) => /^(?:0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)$/i.test(p))) return null;
    const numbers = parts.map((p) => (/^0[0-7]+$/.test(p) ? parseInt(p, 8) : Number(p)));
    const last = numbers.pop()!;
    if (numbers.some((n) => n > 255) || last >= 256 ** (4 - numbers.length)) return null;
    const value = numbers.reduce((sum, n, i) => sum + n * 256 ** (3 - i), last);
    return [24, 16, 8, 0].map((bits) => Math.floor(value / 2 ** bits) % 256).join('.');
}

/**
 * The senders whose forwarded headers count; none set: every sender. An entry that is no single address, such as a range or
 * the name of a computer, is refused.
 */
function trustedProxies(env: Env): string[] {
    const own = env['ITEMLOGISTICS_PROXY_TRUSTED_PROXIES'];
    const [name, value] = own === undefined ? ['Proxy__TrustedProxies', section(env, 'Proxy__TrustedProxies') ?? ''] : ['ITEMLOGISTICS_PROXY_TRUSTED_PROXIES', own];
    const entries = value.split(/[,; ]/).map((entry) => entry.trim()).filter((entry) => entry !== '');
    const refused = entries.filter((entry) => singleAddress(entry) === null);
    if (refused.length > 0)
        throw new ConfigError(`${name} must be single addresses with commas between them, no ranges and no names, not ${refused.map((entry) => `'${entry}'`).join(', ')}`);
    return entries.map((entry) => singleAddress(entry)!);
}

/** What a file of the package beside the server's folder says, or "" (a development tree has none). */
function packaged(serverFolder: string, name: string): string {
    try {
        return readFileSync(join(serverFolder, '..', name), 'utf8').trim();
    } catch {
        return '';
    }
}

/** Whether systemd started this process, so that it starts it again (Restart=always): it names the process, or parent, the file with its parent's name, says so. */
function bySystemd(env: Env, parent: string): boolean {
    if (env['SYSTEMD_EXEC_PID'] === String(process.pid)) return true;
    try {
        return readFileSync(parent, 'utf8').trim() === 'systemd';
    } catch {
        return false;
    }
}

/**
 * serverFolder: the folder of the server file, src/ in development, app/node/ in the package. parent: the file with the
 * name of the parent process, own: what sets the settings of this service; the tests name others.
 */
export function frontConfig(env: Env, serverFolder: string, parent = `/proc/${process.ppid}/comm`, own: OwnSettings = ownSettings()): FrontConfig {
    const development = env['ASPNETCORE_ENVIRONMENT'] === 'Development';
    const { alone } = ownOldNames(env, own);
    if (alone.length > 0) throw new ConfigError(renameText(alone, filesOf(own)));
    const data = env['ITEMLOGISTICS_DATA'];
    if (data === undefined || data.trim() === '') throw new ConfigError('ITEMLOGISTICS_DATA is not set: it names the data folder, and there is no default for it');
    const dataDir = resolve(data);

    const set = firstInt(env['ITEMLOGISTICS_PROXY_PORT'], section(env, 'Proxy__Port'));
    const port = set !== null && set > 0 ? set : null;
    if (port !== null && port > 65_535) throw new ConfigError(`the port ${port} of ITEMLOGISTICS_PROXY_PORT or Proxy__Port is above 65535`);
    const proxy: ProxySettings = {
        // A port of its own means a proxy is in front; the switch alone keeps the usual port
        enabled: port !== null || firstBool(env['ITEMLOGISTICS_PROXY_ENABLED'], section(env, 'Proxy__Enabled')) === true,
        redirectToTls: firstBool(env['ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS'], section(env, 'Proxy__RedirectToTls')) === true,
        trusted: trustedProxies(env),
    };
    return {
        dataDir, development, proxy,
        database: join(dataDir, development ? 'inventory-dev.db' : 'inventory.db'),
        webroot: webrootFolder(env, serverFolder),
        commit: packaged(serverFolder, 'COMMIT'),
        info: {
            version: packaged(serverFolder, 'VERSION') || 'dev',
            repository: section(env, 'GitHub__Repository')?.trim() ?? '',
            proxy: { enabled: proxy.enabled, redirectToTls: proxy.redirectToTls },
            httpPort: port ?? (development ? DEVELOPMENT_PORT : PORT),
            supervised: bySystemd(env, parent),
        },
    };
}

/**
 * Removes every NODE_* variable (NODE_OPTIONS, NODE_PATH, NODE_TLS_REJECT_UNAUTHORIZED ...) from the environment, so that
 * no program this one starts gets it; the names that were set. The unit takes them away before Node starts, so there are
 * none on an installed server.
 */
export function cleanEnvironment(env: Record<string, string | undefined>): string[] {
    const names = Object.keys(env).filter((name) => /^NODE_/i.test(name)).sort();
    for (const name of names) delete env[name];
    return names;
}
