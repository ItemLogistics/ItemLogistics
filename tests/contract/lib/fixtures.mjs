// Fixed values shared by the seed and the harness. They exist only in the throwaway database of a contract run and are
// not secrets: the password, the API key and the tray secret are for tests only.
export const PASSWORD = 'Local-Test-Only-42!';

// The users, one per role. c-admin is created by the first-run page, the others by the seed with its password.
export const USERS = {
    admin: { username: 'c-admin', role: 0 },
    manager: { username: 'c-mgr', role: 1 },
    viewer: { username: 'c-view', role: 2 },
    staff: { username: 'c-staff', role: 3 },
};

// A Public API key in the format the app makes: "inv_" and 43 characters of base64url.
export const API_KEY = 'inv_contractTestKeyOnly' + '0'.repeat(43 - 'contractTestKeyOnly'.length);

// The tray companion's secret, 64 hex characters, written to local-api.key in the data folder before the start.
export const TRAY_SECRET = 'c0ffee'.padEnd(64, '0');

// Every timestamp the seed writes: SEED_TIME, and SEED_TIME_LATER where a second one is needed (a return).
export const SEED_TIME = '2026-01-01 00:00:00';
export const SEED_TIME_LATER = '2026-01-02 09:30:00';

// The ids and values the seed gives its fixtures (seed-contract.mjs), for the paths of the cases.
export const FIXTURES = {
    category: { cables: 1, tools: 2 },
    item: { ties: 1, tape: 2, tester: 3, kit: 4 },
    sku: { ties: 'CT-200', tester: 'TL-CABLE' },
    location: 'Shelf A',
    client: 1,
    vendor: 1,
    tag: 1,
    kitCheckout: 1,
    chat: 1,
    missing: 999,
};
