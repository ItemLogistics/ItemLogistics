// What every page template takes (#65 step 8): the language and its texts, the roles, the shell context, the modules
// and the cost currency, the asset versions, and the text of a place (#23).
//
// The shell context is what the front knows of a request (front/visitor.ts): the signed-in user's names, account and token,
// the service worker's address, the time zone and the zone it resolves to, the client's address, scheme and host, the request
// id, the typed path and the footer's year. The front builds it once per request and sends it as the header X-Internal-Shell
// with every request to a page route: base64url of UTF-8 JSON with v: 1. A visitor cannot set it (the front removes every
// X-Internal-* header a client sends). Missing, undecodable or of another version, a page that needs
// it answers 500 and never goes on with an empty one.
import type { Context } from 'hono';
import { accentOf, type Accent } from '../accounts/accent.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { assetNumberName, shownAssetNumberName } from '../modules/asset-number/name.ts';
import { servicesName, shownServices, type ServiceNames } from '../modules/services/name.ts';
import { cost } from '../modules/cost/module.ts';
import { read } from '../modules/manifest.ts';
import { enabledMap, type ModuleMap } from '../modules/registry.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { anyOpenOrder } from '../stock/order-list.ts';
import { placesAbove, placeText, type Above } from '../stock/place-tree.ts';
import { language, roles as visitorRoles } from '../visitor.ts';
import type { Assets } from './assets.ts';
import { pageTexts, type PageTexts } from './texts.ts';

export const SHELL_HEADER = 'X-Internal-Shell';
export const SHELL_VERSION = 1;

export interface ShellUser {
    /** CurrentCulture.TextInfo.ToTitleCase(Name.ToLower()): the user menu */
    readonly displayName: string;
    /** Identity.Name, the display name of the account: data-name of the scan list */
    readonly name: string;
    /** The "account" claim: data-account and the key of the open scan list */
    readonly account: string;
    /** The "csrf" claim: the raw antiforgery token of the sign-in */
    readonly csrf: string;
    /** The colour the account chose (accounts/accent.ts) */
    readonly accent: Accent;
}

export interface ShellContext {
    readonly v: 1;
    /** PathBase + Path as typed */
    readonly path: string;
    /** The escaped path and query the language links return to, without the messages in the old language */
    readonly returnUrl: string;
    readonly https: boolean;
    readonly host: string;
    /** The client's address after the forwarded-headers step; "" when there is none */
    readonly client: string;
    /** The request id (front/visitor.ts): the error page shows it, and the log line of the failure has it */
    readonly trace: string;
    /** DateTime.Now.Year */
    readonly year: number;
    /** The stored display zone */
    readonly tz: string;
    /**
     * The IANA id of the zone the days of the site are counted in: the stored one, else the server's own; "" when it has
     * none (lib/zone.ts zoneOfPage)
     */
    readonly zone: string;
    /** The service worker's address (AppManifestEndpoints.ServiceWorkerUrl) */
    readonly sw: string;
    /** null for a visitor who is not signed in */
    readonly user: ShellUser | null;
}

/** A shell context that is missing, cannot be read or has another version: a packaging mismatch, never client input. */
export class ShellError extends Error {}

type Shape = Readonly<Record<string, 'string' | 'boolean' | 'number'>>;
const SHELL: Shape = { path: 'string', returnUrl: 'string', https: 'boolean', host: 'string', client: 'string', trace: 'string', year: 'number', tz: 'string', zone: 'string',
    sw: 'string' };
const USER: Shape = { displayName: 'string', name: 'string', account: 'string', csrf: 'string', accent: 'string' };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function check(value: unknown, shape: Shape, what: string): Record<string, unknown> {
    if (!isObject(value)) throw new ShellError(`${what} is not an object`);
    for (const [name, type] of Object.entries(shape))
        if (typeof value[name] !== type) throw new ShellError(`${what}.${name} is not a ${type}`);
    return value;
}

/** The shell context from its JSON value, checked field by field. */
export function parseShell(value: unknown): ShellContext {
    if (!isObject(value)) throw new ShellError('the shell context is not an object');
    if (value['v'] !== SHELL_VERSION) throw new ShellError(`shell context of version ${String(value['v'])}, this server reads ${SHELL_VERSION}`);
    const shell = check(value, SHELL, 'shell');
    if (!Number.isSafeInteger(shell['year'])) throw new ShellError('shell.year is not a whole number');
    const user = value['user'] === null ? null : check(value['user'], USER, 'shell.user');
    return {
        v: SHELL_VERSION, path: shell['path'] as string, returnUrl: shell['returnUrl'] as string, https: shell['https'] as boolean,
        host: shell['host'] as string, client: shell['client'] as string, trace: shell['trace'] as string,
        year: shell['year'] as number, tz: shell['tz'] as string, zone: shell['zone'] as string,
        sw: shell['sw'] as string,
        user: user === null ? null : {
            displayName: user['displayName'] as string, name: user['name'] as string, account: user['account'] as string,
            csrf: user['csrf'] as string, accent: accentOf(user['accent']),
        },
    };
}

/** The header's text: base64url of the UTF-8 JSON. */
export function encodeShell(shell: ShellContext): string {
    return Buffer.from(JSON.stringify(shell), 'utf8').toString('base64url');
}

export function decodeShell(header: string | undefined): ShellContext {
    if (header === undefined || header === '') throw new ShellError(`no ${SHELL_HEADER} header`);
    if (!/^[A-Za-z0-9_-]+$/.test(header)) throw new ShellError(`${SHELL_HEADER} is not base64url`);
    let json: unknown;
    try {
        json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(header, 'base64url')));
    } catch {
        throw new ShellError(`${SHELL_HEADER} is not JSON in UTF-8`);
    }
    return parseShell(json);
}

/** The shell context of a request to a page route (throws ShellError). */
export const requestShell = (c: Context): ShellContext => decodeShell(c.req.header(SHELL_HEADER));

export interface PageDeps {
    readonly texts: Texts;
    readonly assets: Assets;
    readonly db: DbAccess | null;
}

/** One object every template takes. */
export interface PageContext {
    readonly lang: string;
    readonly texts: PageTexts;
    /** The version of the language's translation file (the ?v= of /i18n/<code>.js) */
    readonly textsVersion: string;
    /** The roles of the sign-in, [] for a visitor who is not signed in */
    readonly roles: readonly string[];
    readonly shell: ShellContext;
    /** Every module and whether it is on; empty for a visitor who is not signed in, as the layout reads it */
    readonly modules: ModuleMap;
    /** The currency of the cost module, "$" when it is not set; the frame tells it to signed-in visitors only */
    readonly currency: string;
    /** What the additional number of a piece (#457) is called on the page; null while its module is off */
    readonly assetNumber: string | null;
    /** What the module with what is agreed with the clients (#461) is called on the page; null while it is off */
    readonly services: ServiceNames | null;
    /** Whether the frame links to the prepared orders (#454): while their module is on, and as long as one is open */
    readonly ordersShown: boolean;
    readonly assets: Assets;
    /** A location as a person reads it, with the places it is in: "Box 7, on Shelf A"; '' for none (null) */
    place(name: string | null): string;
}

export const signedIn = (ctx: PageContext): boolean => ctx.shell.user !== null;
/** ClaimsPrincipal.IsInRole: the role names compared exactly. */
export const isInRole = (ctx: PageContext, role: string): boolean => ctx.roles.includes(role);

/** The modules, the currency, the name of the additional number (assetNumberName) and that of the contracts (servicesName) a signed-in visitor's frame shows, whether it links to the prepared orders, and which location is in which, read on one connection. */
export function frameSettings(db: DbAccess): { modules: ModuleMap; currency: string; assetNumber: string | null; services: string | null; ordersShown: boolean; above: Above } {
    return db.read((d) => {
        const modules = enabledMap(d);
        return { modules, ordersShown: modules['orders'] === true || anyOpenOrder(d), currency: read(d, cost.form.currency), assetNumber: assetNumberName(d), services: servicesName(d), above: placesAbove(d) };
    });
}

/**
 * The context of a page from the language and roles the front sent and the given shell. Signed in, it reads
 * the modules, the currency and the places, so it needs the database: without it, an Error (the route answers 503 first).
 */
export function buildContext(c: Context, deps: PageDeps, shell: ShellContext): PageContext {
    const signed = shell.user !== null;
    if (signed && deps.db === null) throw new Error('a signed-in page needs the database');
    const settings = signed && deps.db !== null ? frameSettings(deps.db) : { modules: {}, currency: cost.form.currency.default };
    return makeContext(deps, { lang: language(c), roles: signed ? visitorRoles(c) ?? [] : [], shell, ...settings });
}

export interface ContextValues {
    readonly lang: string;
    readonly roles: readonly string[];
    readonly shell: ShellContext;
    readonly modules: ModuleMap;
    readonly currency: string;
    /** As assetNumberName has it; left out: the module is off */
    readonly assetNumber?: string | null;
    /** As servicesName has it; left out: the module is off */
    readonly services?: string | null;
    /** Left out: no */
    readonly ordersShown?: boolean;
    /** The places each location is in; none when it is left out */
    readonly above?: Above;
}

/** The context from its values, as buildContext reads them from a request (and the tests give them). */
export function makeContext(deps: Pick<PageDeps, 'texts' | 'assets'>, values: ContextValues): PageContext {
    const { above, assetNumber = null, services = null, ordersShown = false, ...rest } = values, { lang } = rest, texts = pageTexts(deps.texts, lang);
    return {
        ...rest, ordersShown, texts, textsVersion: deps.texts.version(lang) ?? '', assets: deps.assets,
        assetNumber: shownAssetNumberName(texts.t, assetNumber), services: shownServices(texts.t, services),
        place: (name) => (name === null ? '' : placeText(texts.t, name, above?.get(name) ?? [])),
    };
}

/** pageContext(c, deps): the context of a request to a page route, its shell from the header (throws ShellError). */
export const pageContext = (c: Context, deps: PageDeps): PageContext => buildContext(c, deps, requestShell(c));
