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

// Every timestamp the seed writes.
export const SEED_TIME = '2026-01-01 00:00:00';
