// The addresses of the app's own scripts, style sheets and icons with their version (#65 step 8): asset('/js/site.js') is
// /js/site.js?v=<base64url of the file's SHA-256>, as asp-append-version writes it, so a browser loads a changed file
// at once and keeps an unchanged one. Only the files of ASSETS are known, never a path from a request; each hash is
// kept until the file's size or time changes.
//
// The folder, the first that applies:
// 1. ITEMLOGISTICS_NODE_WEBROOT: a folder, absolute or relative to the folder of the server file.
// 2. ../wwwroot from the server file: app/node/server.mjs beside app/wwwroot in the package, and server/wwwroot in the
//    repository, for src/main.ts and dist/server.mjs. There the scripts in TypeScript come from their own folders
//    (module-scripts.ts), without their types (browser-text.ts).
// Without the folder or a file the link has no version (as asp-append-version without the file) and one warn line says so,
// as for a script with a syntax error.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { webBytes } from './browser-text.ts';
import { moduleScripts, webFile } from './module-scripts.ts';

/** The icons only the manifests name (modules/app-manifest). */
export const MANIFEST_ICONS = ['/img/icon-192.png', '/img/icon-512.png', '/img/icon-maskable-192.png', '/img/icon-maskable-512.png'] as const;

/** The icon of the tab for each accent colour but petrol, which has /favicon.svg (pages/accent.ts). */
export const ACCENT_ICONS = ['/favicon-berry.svg', '/favicon-blue.svg', '/favicon-copper.svg', '/favicon-green.svg', '/favicon-slate.svg', '/favicon-violet.svg'] as const;

/** The pictures of the user guide with their size in pixels, the same in every language and theme. tests/e2e/guide-pictures.sh makes them (#200). */
export const PICTURE_SIZES = {
    overview: [1536, 960], inventory: [1472, 1311], desk: [1536, 960], several: [1152, 1536], client: [1536, 960], labels: [1536, 960], terminal: [1152, 1536], phone: [780, 1688],
} as const;
export type PictureName = keyof typeof PICTURE_SIZES;
export type PictureTheme = 'light' | 'dark';
const pictureFile = (name: PictureName, lang: 'en' | 'de', theme: PictureTheme) => `/img/guide/${name}-${lang}-${theme}.png` as const;
export const GUIDE_PICTURES = (Object.keys(PICTURE_SIZES) as PictureName[]).flatMap((name) => (['en', 'de'] as const).flatMap((lang) => (['light', 'dark'] as const).map((theme) => pictureFile(name, lang, theme))));

/** Every file the pages and the manifests link with a version. A page that links another adds it here. */
export const ASSETS = [
    '/favicon.ico', '/favicon.svg', ...ACCENT_ICONS, '/img/apple-touch-icon.png', ...MANIFEST_ICONS, ...GUIDE_PICTURES,
    '/css/accents.css', '/css/dashboard.css', '/css/desk.css', '/css/frame.css', '/css/guide.css', '/css/inventory.css', '/css/item.css', '/css/parts.css', '/css/phone.css', '/css/print.css', '/css/reports.css', '/css/settings.css', '/css/site.css', '/css/terminal.css', '/css/ui.css', '/css/windows.css',
    '/js/app-config.js', '/js/barcode-scanner.js', '/js/box-card.js', '/js/check-in-undo.js', '/js/client-machines.js', '/js/client-pick.js', '/js/client-services.js', '/js/clients.js', '/js/dashboard-todo.js', '/js/dashboard.js', '/js/desk-field.js', '/js/desk-keys.js', '/js/desk-scan.js', '/js/guide.js',
    '/js/i18n.js', '/js/install.js', '/js/inventory-add.js', '/js/inventory-book.js', '/js/inventory-detail.js', '/js/inventory-edit.js', '/js/inventory-import.js', '/js/inventory-list.js',
    '/js/item-audit.js', '/js/item-cost.js', '/js/item-jobs.js', '/js/item-kits.js', '/js/item-level.js', '/js/item-maintenance.js', '/js/item-panel.js', '/js/item-sds.js', '/js/item-units.js',
    '/js/kept-client.js', '/js/label-sizes.js', '/js/labels.js', '/js/location-card.js', '/js/login.js', '/js/machine-form.js', '/js/mail-notify.js', '/js/mail-settings.js',
    '/js/metadata-explorer.js', '/js/notifications.js', '/js/order-edit.js', '/js/order-scan.js', '/js/order-steps.js', '/js/order-view.js', '/js/orders.js', '/js/own-number.js', '/js/parts-card.js', '/js/phone-bar.js', '/js/public-view.js', '/js/pwa.js',
    '/js/reports-forecast.js', '/js/reports-reconcile.js', '/js/reports-valuation.js', '/js/reports.js',
    '/js/scan-camera.js', '/js/scan-feedback.js', '/js/scan-in.js', '/js/scan-review.js', '/js/scan-seal.js', '/js/scan-parts.js', '/js/scan-keys.js', '/js/scan-lines.js', '/js/scan-out.js', '/js/scan-list-core.js', '/js/scan-list.js', '/js/scan-machines.js', '/js/scan-messages.js', '/js/scan-pieces.js', '/js/scan-sending.js', '/js/scan-several.js', '/js/scan-switch.js', '/js/scan-views.js',
    '/js/scanner-add.js', '/js/scanner-book.js', '/js/scanner-item.js', '/js/scanner.js', '/js/seal-ask.js', '/js/search-text.js', '/js/service-link.js', '/js/service-out.js', '/js/service-pick.js', '/js/service-words.js', '/js/services.js',
    '/js/settings-apikeys.js', '/js/settings-audit.js', '/js/settings-catalog.js', '/js/settings-certificates.js', '/js/settings-cost.js', '/js/settings-database.js', '/js/settings-forecast.js',
    '/js/settings-locations.js', '/js/settings-lookups.js', '/js/settings-network.js', '/js/settings-numbers.js', '/js/settings-public-view.js',
    '/js/settings-sds.js', '/js/settings-update.js', '/js/settings-users.js', '/js/settings-vendors.js', '/js/settings-webhooks.js',
    '/js/setup-zone.js', '/js/site.js', '/js/sku-scanner.js', '/js/software-devices.js', '/js/software-due.js', '/js/software-form.js', '/js/software.js', '/js/tag-input.js',
    '/js/terminal-book.js', '/js/terminal-item.js', '/js/terminal-kits.js', '/js/terminal.js', '/js/theme.js', '/js/unit-card.js', '/js/unit-seal.js', '/js/unit-software.js', '/js/upc-lookup.js', '/js/update-notice.js', '/js/update-wait.js', '/js/write-off.js',
] as const;

export type AssetPath = (typeof ASSETS)[number];

export function webrootFolder(env: Readonly<Record<string, string | undefined>>, serverFolder: string): string {
    const configured = env['ITEMLOGISTICS_NODE_WEBROOT'];
    if (configured !== undefined && configured !== '')
        return isAbsolute(configured) ? configured : resolve(serverFolder, configured);
    return resolve(serverFolder, '..', 'wwwroot');
}

export interface Assets {
    readonly folder: string;
    /** The address with ?v=, or without it when the file is missing. */
    asset(path: AssetPath): string;
}

/** The address of a picture of the user guide, in the language of the guide. */
export const guidePicture = (assets: Assets, name: PictureName, lang: string, theme: PictureTheme): string => assets.asset(pictureFile(name, lang === 'de' ? 'de' : 'en', theme));

type Warn = (msg: string, fields: Readonly<Record<string, string>>) => void;

export function loadAssets(folder: string, warn: Warn): Assets {
    const known = new Set<string>(ASSETS), scripts = moduleScripts(folder);
    const cache = new Map<string, { size: number; mtimeMs: number; version: string }>();
    const missing = new Set<string>(), broken = new Map<string, string>();
    return {
        folder,
        asset(path) {
            if (!known.has(path)) throw new RangeError(`not a known asset: ${path}`);
            const file = webFile(folder, scripts, path.slice(1));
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
            let bytes;
            try {
                bytes = webBytes(file);
            } catch (error) {
                const reason = (error as Error).message;
                if (broken.get(path) !== reason) warn('asset cannot be read, linked without a version', { file, reason });
                broken.set(path, reason);
                return path;
            }
            broken.delete(path);
            const version = createHash('sha256').update(bytes).digest('base64url');
            cache.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, version });
            return `${path}?v=${version}`;
        },
    };
}
