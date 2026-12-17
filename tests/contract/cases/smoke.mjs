// Smoke cases: one of each kind of answer (plain text, a page for anonymous visitors, the local API, the Public API, a
// page behind sign-in), so that the harness, the seed and every identity are checked end to end.
export default [
    { name: 'health', path: '/health' },
    { name: 'login-page', path: '/Auth/Login' },
    { name: 'local-status', path: '/api/local/status' },
    // The Public API skips localization, so it is recorded in English only.
    { name: 'v1-consumables', module: 'api', path: '/api/v1/consumables', langs: ['en'] },
    { name: 'settings', path: '/Settings' },
];
