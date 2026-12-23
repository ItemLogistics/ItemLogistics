// The web app manifests: what a phone, a tablet or a computer shows for the installed app, in the visitor's language.
// Id, start address and scope never change, because an installed app is known by its id: a new id would be a
// second app next to the first. The address of an icon carries its version, so a phone that has the app takes a new icon:
// it asks for the manifest again and looks at the addresses. Written as the .NET app wrote them until #65 step 3g (snake_case, no null members, the
// relaxed encoder), member for member in the same order, so the bytes stay the same.

import type { Json } from '../../lib/dotnet-json.ts';
import type { AssetPath, Assets } from '../../pages/assets.ts';
import { APP_NAME, THEME_COLOR } from '../../pages/brand.ts';
import type { Translate } from '../texts/catalog.ts';

export const CONTENT_TYPE = 'application/manifest+json';

// The roles that may use the Terminal; a visitor who is not signed in sees it too (the sign-in comes after it).
const TERMINAL_ROLES: readonly string[] = ['Admin', 'Manager', 'Staff'];

type Versions = Pick<Assets, 'asset'>;
const icon = (assets: Versions, path: AssetPath, sizes: string, purpose: string): Json =>
    ({ src: assets.asset(path), sizes, type: 'image/png', purpose });
const icons = (assets: Versions): readonly Json[] => [
    icon(assets, '/img/icon-192.png', '192x192', 'any'),
    icon(assets, '/img/icon-512.png', '512x512', 'any'),
    icon(assets, '/img/icon-maskable-192.png', '192x192', 'maskable'),
    icon(assets, '/img/icon-maskable-512.png', '512x512', 'maskable'),
];

interface Parts {
    assets: Versions;
    name: string;
    shortName: string;
    description: string;
    lang: string;
    id: string;
    startUrl: string;
    backgroundColor: string;
    shortcuts?: readonly Json[];
}

const manifest = (p: Parts): Json => ({
    name: p.name, short_name: p.shortName, description: p.description, lang: p.lang, id: p.id, start_url: p.startUrl,
    scope: '/', background_color: p.backgroundColor, icons: icons(p.assets), shortcuts: p.shortcuts,
    display: 'standalone', orientation: 'any', theme_color: THEME_COLOR,
});

// roles: null for a visitor who is not signed in.
export function terminalAllowed(roles: readonly string[] | null): boolean {
    return roles === null || roles.some((r) => TERMINAL_ROLES.includes(r));
}

// The app. Its shortcuts (long press on the icon) leave out the Terminal for who may not use it.
export function mainManifest(t: Translate, lang: string, withTerminal: boolean, assets: Versions): Json {
    const shortcut = (name: string, description: string, url: string): Json =>
        ({ name, description, url, icons: [icon(assets, '/img/icon-192.png', '192x192', 'any')], short_name: name });
    const shortcuts = [shortcut(t('Scan'), t('Scan a barcode'), '/?scan=1')];
    if (withTerminal) shortcuts.push(shortcut(t('Terminal'), t('Check items out and in by touch'), '/Terminal'));
    shortcuts.push(shortcut(t('Inventory'), t('All items'), '/Inventory'));
    return manifest({
        assets,
        name: APP_NAME, shortName: t('Inventory'),
        description: t('Track inventory, check items in and out, and manage your stock.'),
        lang, id: '/', startUrl: '/', backgroundColor: '#ffffff', shortcuts,
    });
}

// The Terminal, a second app of its own for a tablet at the counter.
export function terminalManifest(t: Translate, lang: string, assets: Versions): Json {
    return manifest({
        assets,
        name: t('ItemLogistics Terminal'), shortName: t('Terminal'),
        description: t('Touch checkout terminal for scanning and checking items in and out.'),
        lang, id: '/Terminal', startUrl: '/Terminal', backgroundColor: '#f8f9fa',
    });
}
