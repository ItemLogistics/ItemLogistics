// Which settings the audit history (#236) may show with their value: only those known to be harmless. Of every other key it says
// only that the value was set, changed or removed, so a new secret that nobody thought of here is safe.
//
// Known are the settings in the manifests of the modules (modules/<key>/module.ts), but for those of the type secret, and the
// ones below, which belong to no module. Left out on purpose: https.cert.password, ntfy.token, and ntfy.topic, as whoever knows
// the topic can read along on a public ntfy server. test/audit-secrets.test.ts writes a marker into each secret.
import { MODULES } from '../modules/registry.ts';
import type { Setting } from '../modules/manifest.ts';

/** value: stored as it is. address: scheme, host and port only, as the rest often holds a token. hidden: only that it changed. */
export type Shown = 'value' | 'address' | 'hidden';

/** What was asked of the updater in the browser (modules/updates/routes.ts and cert-route.ts, with fields of their own): only for its entry, nothing reads it. */
export const SERVER_REQUEST = 'server.request';

const OWN: Readonly<Record<string, Shown>> = {
    'app.publicBaseUrl': 'address',
    'general.timezone': 'value',
    'https.domain': 'value',
    'https.enabled': 'value',
    'https.letsencrypt.email': 'value',
    'https.letsencrypt.tos': 'value',
    'https.mode': 'value',
    'https.port': 'value',
    'labels.sizes': 'value',
    'ntfy.server': 'address',
    'privacy.maps': 'value',
    'privacy.updates': 'value',
    'public.view.enabled': 'value',
    [SERVER_REQUEST]: 'value',
};
/** The switches of the modules, those of the pushes, and what an account turned off for itself. */
const SWITCHES = /^(?:module\.[a-z]+\.enabled|ntfy\.notify\.[a-z]+|email\.off\.\d+)$/;

const KNOWN: ReadonlyMap<string, Shown> = new Map([
    ...MODULES.flatMap(({ form = {}, own = {} }) => [...Object.values<Setting>(form), ...Object.values<Setting>(own)])
        .filter(({ type }) => type !== 'secret').map(({ key }) => [key, 'value'] as const),
    ...Object.entries(OWN),
]);

/** How the value of the setting with this key is stored; a key is compared as the app reads it, with its case. */
export const shownAs = (key: unknown): Shown => (typeof key !== 'string' ? 'hidden' : KNOWN.get(key) ?? (SWITCHES.test(key) ? 'value' : 'hidden'));
