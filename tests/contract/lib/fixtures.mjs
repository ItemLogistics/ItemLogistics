// Fixed values shared by the seed and the harness. They exist only in the throwaway database of a contract run and are
// not secrets: the password, the API key and the local API key are for tests only.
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

// The key of the local API (identity tray), 64 hex characters, written to local-api.key in the data folder before the start.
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
    // The id of "Shelf A" (one item is there) and of c-admin, the first user, made by the first-run page.
    locationId: 1,      // Shelf A, the first location the seed adds
    adminId: 1,         // c-admin, made by the first-run page before the seed
    client: 1,
    vendor: 1,
    tag: 1,
    kitCheckout: 1,
    // The webhook endpoint, which is off
    webhook: 1,
    // A conversation saved before conversations had an owner (shown to nobody), and one of c-admin's
    chat: 1,
    chatOwn: 2,
    missing: 999,
    // A cached online lookup (ProductMetadata), so that /api/barcode-lookup answers from the cache and never goes out.
    barcode: '4006381333931',
    // Lists of the Terminal's "Scan several", saved for c-admin, c-mgr and c-staff: one booked, one discarded. Asking
    // about any other id would save it as discarded (MoveService.FindAsync).
    scanRequest: { booked: 'contract-booked', discarded: 'contract-discarded' },
    // A checkout record, a kit checkout and an item that exist but are in a state the unsafe cases are refused for:
    // the record and the kit checkout are returned, the tester is not out for maintenance.
    returnedRecord: 1,
};
