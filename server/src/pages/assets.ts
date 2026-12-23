// The addresses of the app's own scripts and style sheets with their version (#65 step 8): asset('/js/site.js') is
// /js/site.js?v=<base64url of the file's SHA-256>, as asp-append-version writes it, so a browser loads a changed file
// at once and keeps an unchanged one. Only the files of ASSETS are known, never a path from a request; each hash is
// kept until the file's size or time changes.
//
// The folder (wwwroot of the .NET app), the first that applies:
// 1. serve --wwwroot <folder>: the .NET app passes its web root (#65 step 8d, NodeServer.cs).
// 2. ITEMLOGISTICS_NODE_WEBROOT: a folder, absolute or relative to the folder of the server file.
// 3. ../wwwroot from the server file: the package, app/node/server.mjs beside app/wwwroot.
// 4. ../../src/InventoryStore.App/wwwroot from the server file: the repository, for src/main.ts and dist/server.mjs.
// Without the folder or a file the link has no version (as asp-append-version without the file) and one warn line says so.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

/** Every file the pages link with a version. A page that links another adds it here. */
export const ASSETS = [
    '/css/phone.css', '/css/site.css',
    '/js/app-config.js', '/js/barcode-scanner.js', '/js/client-pick.js', '/js/clients.js', '/js/dashboard.js', '/js/guide-frame.js',
    '/js/i18n.js', '/js/inventory-add.js', '/js/inventory-detail.js', '/js/inventory-import.js', '/js/inventory-list.js',
    '/js/label-sizes.js', '/js/labels.js', '/js/location-card.js', '/js/login.js', '/js/lookup-sources.js', '/js/mail-settings.js',
    '/js/metadata-explorer.js', '/js/notifications.js', '/js/own-number.js', '/js/public-view.js', '/js/pwa.js',
    '/js/reports-forecast.js', '/js/reports-reconcile.js', '/js/reports-valuation.js', '/js/reports.js',
    '/js/scan-feedback.js', '/js/scan-keys.js', '/js/scan-list-core.js', '/js/scan-list.js', '/js/scan-several.js',
    '/js/scanner.js',
    '/js/settings-apikeys.js', '/js/settings-catalog.js', '/js/settings-database.js', '/js/settings-info.js', '/js/settings-locations.js',
    '/js/settings-modules.js', '/js/settings-network.js', '/js/settings-numbers.js', '/js/settings-public-view.js',
    '/js/settings-users.js', '/js/settings-vendors.js', '/js/settings-webhooks.js',
    '/js/setup-zone.js', '/js/site.js', '/js/sku-scanner.js', '/js/tag-input.js', '/js/terminal.js', '/js/theme.js', '/js/upc-lookup.js',
] as const;

export type AssetPath = (typeof ASSETS)[number];

const REPOSITORY_WEBROOT = ['..', '..', 'src', 'InventoryStore.App', 'wwwroot'];

export function webrootFolder(argument: string | undefined, env: Readonly<Record<string, string | undefined>>, serverFolder: string): string {
    if (argument !== undefined) return argument;
    const configured = env['ITEMLOGISTICS_NODE_WEBROOT'];
    if (configured !== undefined && configured !== '')
        return isAbsolute(configured) ? configured : resolve(serverFolder, configured);
    const shipped = resolve(serverFolder, '..', 'wwwroot');
    return existsSync(shipped) ? shipped : resolve(serverFolder, ...REPOSITORY_WEBROOT);
}

export interface Assets {
    readonly folder: string;
    /** The address with ?v=, or without it when the file is missing. */
    asset(path: AssetPath): string;
}

type Warn = (msg: string, fields: Readonly<Record<string, string>>) => void;

export function loadAssets(folder: string, warn: Warn): Assets {
    const known = new Set<string>(ASSETS);
    const cache = new Map<string, { size: number; mtimeMs: number; version: string }>();
    const missing = new Set<string>();
    return {
        folder,
        asset(path) {
            if (!known.has(path)) throw new RangeError(`not a known asset: ${path}`);
            const file = join(folder, ...path.split('/'));
            let stat;
            try {
                stat = statSync(file);
            } catch {
                if (!missing.has(path)) warn('asset missing, linked without a version', { folder, path });
                missing.add(path);
                return path;
            }
            missing.delete(path);
            const kept = cache.get(path);
            if (kept !== undefined && kept.size === stat.size && kept.mtimeMs === stat.mtimeMs) return `${path}?v=${kept.version}`;
            const version = createHash('sha256').update(readFileSync(file)).digest('base64url');
            cache.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, version });
            return `${path}?v=${version}`;
        },
    };
}
