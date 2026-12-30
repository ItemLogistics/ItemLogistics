// Shared by the page kit's tests (#65 step 8): the texts and the scripts of the repository, a context for a role,
// language and module state, and the contract test's fingerprint (tests/contract/lib/fingerprint.mjs), which the
// recorded shells of the .NET app's frame were made with.
import { DEFAULT_ACCENT } from '../src/accounts/accent.ts';
import { MODULES, type ModuleMap } from '../src/modules/registry.ts';
import { loadAssets } from '../src/pages/assets.ts';
import { makeContext, type PageContext, type ShellContext, type ShellUser } from '../src/pages/context.ts';
import type { Above } from '../src/stock/place-tree.ts';
import { repositoryTexts } from './texts-helpers.ts';
import { REPOSITORY_WEBROOT } from './web-files.ts';

export { browserScripts, isBrowserScript, REPOSITORY_WEBROOT, webBytes, webPath, webText } from './web-files.ts';
export const texts = repositoryTexts();
export const assets = loadAssets(REPOSITORY_WEBROOT, (msg, fields) => {
    throw new Error(`${msg} ${JSON.stringify(fields)}`);
});

/** A sign-in's token claim (43 characters of base64url, 32 bytes). */
export const CLAIM = 'buwGImTZlGwaBbFimjb5WkQz0SB2b_LXB26FVzQVP50';

export const allOn = (off: string | null = null): ModuleMap => Object.fromEntries(MODULES.map((m) => [m.key, m.key !== off]));

/** The modules as the contract test records a page: all but the additional number (#457), the prepared orders (#454), the contracts (#461), the software (#459), the seals (#460) and the scan views (#462), which are off there as in a new installation. */
export const recordedModules = (off: string | null = null): ModuleMap => ({ ...allOn(off), 'asset-number': false, orders: false, services: false, software: false, seals: false, 'scan-views': false });

export interface ShellOptions {
    readonly user?: Partial<ShellUser> | null;
    readonly returnUrl?: string;
    readonly tz?: string;
    readonly zone?: string;
    readonly trace?: string;
    readonly path?: string;
    readonly sw?: string;
    readonly https?: boolean;
    readonly client?: string;
    readonly host?: string;
}

export function shell(options: ShellOptions = {}): ShellContext {
    const user = options.user === undefined || options.user === null ? null : {
        displayName: 'Contract Admin', name: 'contract admin', account: '1:1', csrf: CLAIM, accent: DEFAULT_ACCENT, ...options.user,
    };
    return {
        v: 1, path: options.path ?? '/Error', returnUrl: options.returnUrl ?? '%2FError', https: options.https === true, host: options.host ?? 'localhost', client: options.client ?? '127.0.0.1',
        trace: options.trace ?? '0HN0000000001:00000001', year: 2026, tz: options.tz ?? 'Europe/Berlin', zone: options.zone ?? 'Europe/Berlin',
        sw: options.sw ?? '/sw.js?v=1',
        user,
    };
}

export interface ContextOptions extends ShellOptions {
    readonly lang?: string;
    readonly roles?: readonly string[];
    readonly modules?: ModuleMap;
    readonly currency?: string;
    /** The name an admin gave the additional number (#457), '' for that of the app; left out: its module is off */
    readonly assetNumber?: string;
    /** Whether the frame links to the prepared orders (#454); left out: while their module is on */
    readonly ordersShown?: boolean;
    /** The name an admin gave the contracts (#461), '' for that of the app; left out: '' while their module is on */
    readonly services?: string;
    /** The places each location is in (#23) */
    readonly above?: Above;
}

export function context(options: ContextOptions = {}): PageContext {
    const signed = options.user !== undefined && options.user !== null;
    return makeContext({ texts, assets }, {
        lang: options.lang ?? 'en', roles: signed ? options.roles ?? ['Admin'] : [], shell: shell(options),
        modules: signed ? options.modules ?? allOn() : {}, currency: options.currency ?? '$', assetNumber: options.assetNumber, ordersShown: options.ordersShown ?? (signed && (options.modules ?? allOn())['orders'] === true),
        services: options.services ?? (signed && (options.modules ?? allOn())['services'] === true ? '' : null), above: options.above,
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
