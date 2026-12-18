// The web app manifests: what a phone, a tablet or a computer shows for the installed app, in the visitor's language.
// Id, start address, scope and icons never change, because an installed app is known by its id: a new id would be a
// second app next to the first. Written as the .NET app wrote them until #65 step 3g (snake_case, no null members, the
// relaxed encoder), member for member in the same order, so the bytes stay the same.

import type { Json } from '../../lib/dotnet-json.ts';
import type { Translate } from '../texts/catalog.ts';

export const CONTENT_TYPE = 'application/manifest+json';

// The roles that may use the Terminal; a visitor who is not signed in sees it too (the sign-in comes after it).
const TERMINAL_ROLES: readonly string[] = ['Admin', 'Manager', 'Staff'];

const icon = (src: string, sizes: string, purpose: string): Json => ({ src, sizes, type: 'image/png', purpose });
const ICONS: readonly Json[] = [
    icon('/img/icon-192.png', '192x192', 'any'),
    icon('/img/icon-512.png', '512x512', 'any'),
    icon('/img/icon-maskable-192.png', '192x192', 'maskable'),
    icon('/img/icon-maskable-512.png', '512x512', 'maskable'),
];
const SHORTCUT_ICONS: readonly Json[] = [icon('/img/icon-192.png', '192x192', 'any')];

const shortcut = (name: string, description: string, url: string): Json =>
    ({ name, description, url, icons: SHORTCUT_ICONS, short_name: name });

interface Parts {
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
    scope: '/', background_color: p.backgroundColor, icons: ICONS, shortcuts: p.shortcuts,
    display: 'standalone', orientation: 'any', theme_color: '#2563eb',
});

// roles: null for a visitor who is not signed in.
export function terminalAllowed(roles: readonly string[] | null): boolean {
    return roles === null || roles.some((r) => TERMINAL_ROLES.includes(r));
}

// The app. Its shortcuts (long press on the icon) leave out the Terminal for who may not use it.
export function mainManifest(t: Translate, lang: string, withTerminal: boolean): Json {
    const shortcuts = [shortcut(t('Scan'), t('Scan a barcode'), '/?scan=1')];
    if (withTerminal) shortcuts.push(shortcut(t('Terminal'), t('Check items out and in by touch'), '/Terminal'));
    shortcuts.push(shortcut(t('Inventory'), t('All items'), '/Inventory'));
    return manifest({
        name: 'Inventory Store', shortName: t('Inventory'),
        description: t('Track inventory, check items in and out, and manage your stock.'),
        lang, id: '/', startUrl: '/', backgroundColor: '#ffffff', shortcuts,
    });
}

// The Terminal, a second app of its own for a tablet at the counter.
export function terminalManifest(t: Translate, lang: string): Json {
    return manifest({
        name: t('Inventory Terminal'), shortName: t('Terminal'),
        description: t('Touch checkout terminal for scanning and checking items in and out.'),
        lang, id: '/Terminal', startUrl: '/Terminal', backgroundColor: '#f8f9fa',
    });
}
