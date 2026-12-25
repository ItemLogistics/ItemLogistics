// Shared by the page kit's tests (#65 step 8): the texts and the scripts of the repository, a context for a role,
// language and module state, and the contract test's fingerprint (tests/contract/lib/fingerprint.mjs), which the
// recorded shells of the .NET app's frame were made with.
import { fileURLToPath } from 'node:url';
import { DEFAULT_ACCENT } from '../src/accounts/accent.ts';
import { MODULES, type ModuleMap } from '../src/modules/registry.ts';
import { loadAssets } from '../src/pages/assets.ts';
import { moduleScripts, webFile } from '../src/pages/module-scripts.ts';
import { makeContext, type PageContext, type ShellContext, type ShellUser } from '../src/pages/context.ts';
import type { Above } from '../src/stock/place-tree.ts';
import { repositoryTexts } from './texts-helpers.ts';

export const REPOSITORY_WEBROOT = fileURLToPath(new URL('../wwwroot', import.meta.url));
/** The scripts in the folders of the modules: js/x.js and the path. */
export const MODULE_SCRIPTS = moduleScripts(REPOSITORY_WEBROOT);
/** The path of a file by its address, such as /js/reports.js. */
export const webPath = (address: string): string => webFile(REPOSITORY_WEBROOT, MODULE_SCRIPTS, address.replace(/^\//, ''));
export const texts = repositoryTexts();
export const assets = loadAssets(REPOSITORY_WEBROOT, (msg, fields) => {
    throw new Error(`${msg} ${JSON.stringify(fields)}`);
});

/** A sign-in's token claim (43 characters of base64url, 32 bytes). */
export const CLAIM = 'buwGImTZlGwaBbFimjb5WkQz0SB2b_LXB26FVzQVP50';

export const allOn = (off: string | null = null): ModuleMap => Object.fromEntries(MODULES.map((m) => [m.key, m.key !== off]));
/** The modules of the contract test's records: all on but the audit history, which its seed leaves off (tests/contract/modules.md). */
export const asRecorded = (off: string | null = null): ModuleMap => ({ ...allOn(off), audit: false });

export interface ShellOptions {
    readonly user?: Partial<ShellUser> | null;
    readonly returnUrl?: string;
    readonly tz?: string;
    readonly zone?: string;
    readonly update?: ShellContext['update'];
    readonly trace?: string;
    readonly path?: string;
    readonly sw?: string;
}

export function shell(options: ShellOptions = {}): ShellContext {
    const user = options.user === undefined || options.user === null ? null : {
        displayName: 'Contract Admin', name: 'contract admin', account: '1:1', csrf: CLAIM, accent: DEFAULT_ACCENT, ...options.user,
    };
    return {
        v: 1, path: options.path ?? '/Error', returnUrl: options.returnUrl ?? '%2FError', https: false, host: 'localhost', client: '127.0.0.1',
        trace: options.trace ?? '0HN0000000001:00000001', year: 2026, tz: options.tz ?? 'Europe/Berlin', zone: options.zone ?? 'Europe/Berlin',
        sw: options.sw ?? '/sw.js?v=1',
        update: options.update ?? null, user,
    };
}

export interface ContextOptions extends ShellOptions {
    readonly lang?: string;
    readonly roles?: readonly string[];
    readonly modules?: ModuleMap;
    readonly currency?: string;
    /** The places each location is in (#23) */
    readonly above?: Above;
}

export function context(options: ContextOptions = {}): PageContext {
    const signed = options.user !== undefined && options.user !== null;
    return makeContext({ texts, assets }, {
        lang: options.lang ?? 'en', roles: signed ? options.roles ?? ['Admin'] : [], shell: shell(options),
        modules: signed ? options.modules ?? allOn() : {}, currency: options.currency ?? '$', above: options.above,
    });
}

export interface FingerprintRecord {
    readonly shell: string;
    readonly body: string;
    readonly scripts: string;
    readonly page?: unknown;
}

interface FingerprintModule {
    fingerprint(html: string, options?: object): { record: FingerprintRecord; parts: { dir: string; hash: string; lines: string[] }[] };
    normalize(html: string, options?: object): { lines: string[] };
}

export const fingerprintLib = (await import(new URL('../../tests/contract/lib/fingerprint.mjs', import.meta.url).href)) as FingerprintModule;
