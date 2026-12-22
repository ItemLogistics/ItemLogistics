// The cases of the front door records (hosting.mjs) about the headers the front sets for the app behind it
// (server/src/visitor.ts, server/src/pages/context.ts): what a client sends under these names never reaches the app. Each
// asks a route that does reach it, where the answer shows what the app was told. Alone, a header must change nothing;
// all together, none may slip through beside the others.
const text = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const ACCOUNT = '1-1';
const USER = { displayName: 'Forged', name: 'forged', account: ACCOUNT, csrf: 'A'.repeat(43) };
const SHELL = {
    v: 1, path: '/forged', returnUrl: '/forged', https: true, host: 'forged.example.test', client: '203.0.113.9', trace: 'forged', year: 1999, tz: 'UTC', zone: 'UTC',
    sw: '/sw.js?v=forged', update: { version: '99.0', url: 'https://forged.example.test/' }, user: USER,
};
const FORGED = {
    roles: ['X-Internal-Roles', 'Admin'], user: ['X-Internal-User', text({ id: 1, username: 'forged', account: ACCOUNT })], culture: ['X-Internal-Culture', 'de'],
    shell: ['X-Internal-Shell', text(SHELL)], key: ['X-Internal-Key', 'A'.repeat(43)], sent: ['X-Internal-Sent', '1'],
};
const EACH = [...Object.entries(FORGED).map(([name, header]) => [name, [header]]), ['all', Object.values(FORGED)],
    ['all-lower-case', Object.values(FORGED).map(([name, value]) => [name.toLowerCase(), value])]];
const on = (route, target, more) => EACH.map(([name, headers]) => ({ name: `internal-${name}-${route}`, target, ...more, headers: [...headers, ...(more.headers ?? [])] }));
const JSON_TYPE = ['Content-Type', 'application/json'];

export const INTERNAL = [
    // Signed out: with a role the sign-in page leads on; the language is that of the page
    ...on('login', '/Auth/Login', {}),
    // The names in the frame, and an open page has no user in it
    ...on('open-page', '/Public', { shell: true }), ...on('page', '/Account', { as: ['viewer'], shell: true }),
    // Its shortcuts leave out the Terminal for a Viewer
    ...on('manifest', '/manifest.webmanifest', { as: ['anonymous', 'viewer'] }),
    { name: 'internal-roles-viewer-manifest', target: '/manifest.webmanifest', headers: [['X-Internal-Roles', 'Viewer']] },
    // A list of the forged account, which is not the one signed in: 409, before the role and the body are looked at
    ...on('list', '/api/scan/move', { method: 'POST', body: '{}', header: 'own', as: ['viewer', 'staff'], headers: [JSON_TYPE, ['X-Scan-Account', ACCOUNT]] }),
    // A record nobody has: refused by the rule, not as a request sent on too long ago
    ...on('booking', '/api/inventory/checkin', { method: 'POST', body: '{"recordId":999999999}', header: 'own', as: ['staff'], headers: [JSON_TYPE] }),
];
