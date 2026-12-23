// The routes of the hosting itself (#65 step 12): a second table of the form of forwarded.ts. The front of `start`
// matches over both. dump.ts writes only FORWARDED to server/forwarded-routes.json, so .NET answers these itself until
// the front takes over, and `serve` has none of them (AppOptions.hosting). The static files are in neither table.
//
// extra: middleware in .NET, so not in the route list it writes (tests/contract/routes.json) but by hand in
// tests/contract/routes-extra.json; test/hosting-table.test.ts compares both. /Error has no page: true, because .NET's
// list has no HEAD row for it.
import type { Forwarded } from './forwarded.ts';

export interface Hosting extends Forwarded {
    readonly extra?: true;
    /** The front sends the shell context (pages/context.ts) as for a page, with the client's address; the route is none, so no HEAD. */
    readonly shell?: true;
}

const ADMIN = 'Admin';

export const HOSTING: readonly Hosting[] = [
    { method: 'GET', pattern: '/health', roles: null },
    { method: 'GET', pattern: '/Error', roles: null },
    // For programs on this computer: the key of accounts/local-key.ts instead of a sign-in
    { method: 'GET', pattern: '/api/local/status', roles: null, shell: true },
    { method: 'GET', pattern: '/api/tunnel/status', roles: ADMIN },
    { method: 'POST', pattern: '/api/tunnel/start-quick', roles: ADMIN },
    { method: 'POST', pattern: '/api/tunnel/start-named', roles: ADMIN },
    { method: 'POST', pattern: '/api/tunnel/start-localtunnel', roles: ADMIN },
    { method: 'POST', pattern: '/api/tunnel/start-serveo', roles: ADMIN },
    { method: 'POST', pattern: '/api/tunnel/generate-serveo-key', roles: ADMIN },
    { method: 'POST', pattern: '/api/tunnel/regenerate-serveo-key', roles: ADMIN },
    { method: 'POST', pattern: '/api/tunnel/stop', roles: ADMIN },
    { method: 'POST', pattern: '/api/admin/restart', roles: ADMIN },
    // Answered before any match (hosting/acme/challenges.ts); here for the list and the tests
    { method: 'GET', pattern: '/.well-known/acme-challenge/{token}', roles: null, extra: true },
    { method: 'GET', pattern: '/api/docs', roles: null, extra: true },
    { method: 'GET', pattern: '/api/docs/{**file}', roles: null, extra: true },
];
