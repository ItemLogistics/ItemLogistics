// The intended changes: recorded answers of today's server (expected/) that are known bugs, with the answer the new
// server (#65) gives instead. Only CONTRACT_TARGET=next uses them; the default run compares with expected/ as it is.
// The fields, the patterns and the matchers are described in lib/changes.mjs, the rules in README.md ("Intended
// changes"). An entry is added or changed only in a reviewed pull request that names its issue and, for a change a
// user can see, the decision. Only answers that are decided go in here: a text or a status nobody has decided yet
// stays out, or is at most a 'may' entry that pins only what is decided.
import { ANY, partial, prefix, whole } from './lib/changes.mjs';

const MISSING_API_KEY = {
    status: 401, type: 'application/json',
    body: { error: { code: 'MISSING_API_KEY', message: 'No API key supplied. Send it in the X-Api-Key header or as a Bearer token.' } },
};
const apiError = (status, code, message) => ({ answer: { status, type: 'application/json', body: { error: { code, message } } } });
const NOT_FOUND = {
    en: { answer: { status: 404, type: 'application/json', body: { error: 'Item not found.' } } },
    de: { answer: { status: 404, type: 'application/json', body: { error: 'Artikel nicht gefunden.' } } },
};
const NO_CONNECTION = { en: 'Lookup failed: no connection.', de: 'Suche fehlgeschlagen: keine Verbindung.' };
const BARCODE_UA = 'InventoryStore/1.0 (barcode-lookup)';
// A LookupCache row of #65 9.7, as the expect of lookup-cache-rows and sds-cache-rows: what it caches pinned, the
// result and the times not
const cacheRow = (Service, Query, Outcome) => ({ Service, Query, Version: 1, Outcome, Result: ANY, FetchedAt: ANY, ExpiresAt: ANY });
const cacheRows = (...rows) => ({ db: { LookupCache: { added: rows } } });
const API_DISABLED = {
    status: 404, type: 'application/json',
    body: { error: { code: 'API_DISABLED', message: 'The Public API is turned off. An administrator can enable it under Settings > Modules.' } },
};
// The refusal of a role by the item handlers of the Settings page (set-item-category-missing records it)
const ITEM_FORBIDDEN = {
    en: { status: 403, type: 'application/json', body: { success: false, error: 'Insufficient permissions.' } },
    de: { status: 403, type: 'application/json', body: { success: false, error: 'Keine Berechtigung.' } },
};
// The ActivityLogs row of a user row's change (writes/page-users.mjs): written about the user, by the user's id and name
const userRow = (id, username, action, details) => ({
    Id: '<new:ActivityLogs:1>', UserId: id, Username: username, Action: action, EntityType: 'User', EntityId: id, Details: details,
    Timestamp: '<ts>',
});

export default [
    // Step 7: simple APIs (public API, lookups, safety data sheets, cost)
    {
        id: 'v1-form-body',
        issue: 80,
        summary: '/api/v1 with a body that is not JSON reaches the key and module checks and the documented 400 INVALID_REQUEST',
        level: 'must',
        step: 7,
        answers: {
            'unsafe-admin|v1-consume-form|apikey|en': {
                status: 400, type: 'application/json',
                body: { error: { code: 'INVALID_REQUEST', message: 'Content-Type must be application/json.' } },
            },
            'modules-off-api|unsafe-admin/v1-consume-form|apikey|en|off:api': API_DISABLED,
        },
        note: '#80 item 3: today a content-type rule answers 415 before anything else. The message is decided: it stays '
            + 'the C# handler\'s text.',
    },
    {
        id: 'v1-key-before-module',
        issue: 85,
        summary: '/api/v1 with the api module off asks for a key first: 401 MISSING_API_KEY without one, not 404 API_DISABLED',
        level: 'must',
        step: 7,
        keys: [
            'modules-off-api|{api-v1/by-sku*,api-v1/consumable*,smoke/v1-consumables,unsafe-admin/v1-*}|{anonymous,admin,manager,viewer,staff,tray}|*|off:api',
        ],
        expect: MISSING_API_KEY,
        note: '#85 item 4: the module state is shown only to a valid key, as the cookie APIs check the role before their '
            + 'module. The new answer is the expected answer of #85 item 4: the one of the same request with the module on '
            + '(byte for byte, for every record it covers).',
    },
    {
        id: 'cost-wrong-type',
        issue: 80,
        summary: 'A cost body with a field of the wrong type gets the short JSON error instead of a text/plain stack trace',
        level: 'must',
        step: 7,
        keys: ['unsafe-modules|cost-wrong-type|*|*'],
        expect: { status: 400, type: 'application/json' },
        note: '#80 item 2, decided: a broken body or a wrong field type answers 400 with a short, translated JSON error '
            + '{"error": "..."}. The case is statusOnly, so only the status and the type are recorded.',
    },
    {
        id: 'cost-wrong-type-module-off',
        issue: 80,
        summary: 'With cost off, a cost body of the wrong type gets the short JSON error: the body is checked first, as today',
        level: 'must',
        step: 7,
        keys: ['modules-off-cost|unsafe-modules/cost-wrong-type|*|*|off:cost'],
        expect: { status: 400, type: 'application/json' },
        note: '#80 item 2 (the form of the error); #65 decision 33 settles that the cost route checks the body before the '
            + 'module, as the C# server does.',
    },
    {
        id: 'sds-lookup-offline',
        issue: 87,
        summary: 'A safety data sheet lookup without network says so instead of "No exact chemical match"',
        level: 'must',
        step: 7,
        keys: ['writes-lookups|sds-lookup|manager|en'],
        expect: { answer: { body: { error: 'Lookup failed: no connection.' } } },
        note: '#87 item 5, decided (de: "Suche fehlgeschlagen: keine Verbindung.", recorded in sds-lookup-de, see '
            + 'sds-lookup-offline-de).',
    },
    {
        id: 'sds-lookup-offline-de',
        issue: 87,
        summary: 'The German safety data sheet lookup without network says so instead of "Kein genauer Treffer"',
        level: 'must',
        step: 7,
        keys: ['writes-lookups|sds-lookup-de|manager|de'],
        expect: { answer: { body: { error: NO_CONNECTION.de } } },
        note: '#87 item 5, decided (tests/contract/README.md, "Decided"); the suggestions stay an empty list.',
    },
    {
        id: 'metadata-refresh-offline',
        issue: 87,
        summary: 'The refresh of stored product data without network says so instead of "No data returned from the source."',
        level: 'must',
        step: 7,
        answers: {
            'writes-lookups|metadata-refresh|manager|en': { answer: { body: { success: false, error: NO_CONNECTION.en } } },
            'writes-lookups|metadata-refresh-de|manager|de': { answer: { body: { success: false, error: NO_CONNECTION.de } } },
        },
        note: '#87 item 5, extended to the refresh by #65 decision 22 (7f).',
    },
    {
        id: 'metadata-refresh-one-source',
        issue: 65,
        summary: 'The refresh of stored product data asks only the source of the row, not all of them',
        level: 'must',
        step: 7,
        keys: ['writes-lookups-online|metadata-refresh*|*|*'],
        expect: {
            upstream: whole([{ host: 'api.upcitemdb.com', path: '/prod/trial/lookup', query: '?upc=4000000000079', userAgent: BARCODE_UA }]),
        },
        note: '#65 decision 51 (7f): the answer and the row stay as recorded; only the requests to the other sources go.',
    },
    {
        id: 'lookup-cache-rows',
        issue: 65,
        summary: 'A barcode lookup saves the misses of the sources that answered without the product (LookupCache, 1 day)',
        level: 'must',
        step: 7,
        answers: {
            'writes-lookups-online|barcode-lookup-isbn|staff|en':
                cacheRows(cacheRow('openfoodfacts', '9780000000002', 'miss'), cacheRow('upcitemdb', '9780000000002', 'miss')),
            'writes-lookups-online|barcode-lookup-off-status-0|staff|en':
                cacheRows(cacheRow('openfoodfacts', '4000000000055', 'miss'), cacheRow('upcitemdb', '4000000000055', 'miss')),
            'writes-lookups-online|barcode-lookup-404|staff|en':
                cacheRows(cacheRow('openfoodfacts', '4000000000062', 'miss'), cacheRow('upcitemdb', '4000000000062', 'miss')),
        },
        note: '#65 decision 50 (7f, 9.7): found products stay ProductMetadata rows and are not cached; a source dropped for '
            + 'a wrong-typed field is not cached either. Rows in the order of their key (Service, Query).',
    },
    {
        id: 'sds-cache-rows',
        issue: 65,
        summary: 'A safety data sheet lookup saves a complete sheet (30 days) or a miss with its suggestions (1 day)',
        level: 'must',
        step: 7,
        answers: {
            'writes-lookups-online|sds-attach|manager|en': cacheRows(cacheRow('pubchem', 'acetone', 'found')),
            'writes-lookups-online|sds-preview|manager|en': cacheRows(cacheRow('pubchem', 'ethanol', 'found')),
            'writes-lookups-online|sds-lookup-suggestions|manager|en': cacheRows(cacheRow('pubchem', 'pool bleach', 'miss')),
            'writes-lookups-online|sds-attach-large|manager|en': cacheRows(cacheRow('pubchem', 'benzene', 'found')),
        },
        note: '#65 decision 50 (7g, 9.7). Not sds-attach-cid-only: whether a sheet whose GHS and CAS views answered 404 '
            + 'counts as complete is open, and that record stays as it is until it is decided.',
    },
    {
        id: 'sds-missing-item',
        issue: 65,
        summary: 'A safety data sheet lookup for an item that does not exist answers 404 before going online',
        level: 'must',
        step: 7,
        answers: {
            'writes-lookups|sds-lookup-missing-item|manager|en': { ...NOT_FOUND.en, db: whole({}) },
            'writes-lookups-online|sds-attach-missing-item|manager|en': { ...NOT_FOUND.en, db: whole({}), upstream: whole([]) },
        },
        note: '#65 decision 31 (7g): offline today "No exact chemical match" (the fetch fails before anything is written), '
            + 'online a 500 (the save fails on the foreign key).',
    },
    {
        id: 'vendor-bad-body',
        issue: 80,
        summary: 'A vendor body the server cannot read gets 400 with a short JSON error instead of 500; module off stays 404',
        level: 'must',
        step: 7,
        keys: ['writes-people|vendor-{create,update,quick-create}-{bad-body,wrong-type}|*|en'],
        expect: { answer: { status: 400, type: 'application/json', body: { error: 'The request is not valid.' } } },
        note: '#80 item 2 (7e; de "Die Anfrage ist ungültig."). The -off records keep the empty 404: the module is checked '
            + 'first.',
    },
    {
        id: 'cost-missing-item',
        issue: 65,
        summary: 'A unit cost for an item that does not exist answers 404 instead of 500',
        level: 'must',
        step: 7,
        keys: ['writes-*|cost-post-missing-item|*|en'],
        expect: { ...NOT_FOUND.en, db: whole({}) },
        note: '#65 decision 31 (7e; de "Artikel nicht gefunden.").',
    },
    {
        id: 'v1-key-state-before-module',
        issue: 85,
        summary: 'With the api module off, a key that is not valid gets its key answer (401 or 403) instead of 404',
        level: 'must',
        step: 7,
        answers: {
            'writes-v1|{key-unknown,key-grace-past,key-two-headers}{-off,-consume-off,-restock-off}|anonymous|en':
                apiError(401, 'INVALID_API_KEY', 'The API key is not valid. It may have been rotated or deleted.'),
            'writes-v1|key-disabled{-off,-consume-off,-restock-off}|anonymous|en':
                apiError(403, 'API_KEY_DISABLED', 'This API key has been disabled by an administrator.'),
            'writes-v1|key-bearer-blank{-off,-consume-off,-restock-off}|anonymous|en':
                apiError(401, 'MISSING_API_KEY', 'No API key supplied. Send it in the X-Api-Key header or as a Bearer token.'),
        },
        note: '#85 item 4 (7h): the answer of the same case with the module on, for the GET and both stock POSTs. A valid '
            + 'key (key-bearer, key-bearer-lower, key-spaces) and a previous key inside its grace (key-grace-inside) keep '
            + '404 API_DISABLED with the module off. Two X-Api-Key lines are joined with "," into a key that never matches.',
    },
    {
        id: 'binding-error-empty',
        issue: 65,
        summary: 'A missing or unreadable query value of a lookup gets the empty 400 of Production, not a text/plain stack trace',
        level: 'must',
        step: 7,
        keys: [
            'writes-lookups|barcode-lookup-no-barcode|manager|en', 'writes-lookups|barcode-lookup-no-barcode-off|manager|en',
            'writes-lookups|sds-lookup-no-item|manager|en', 'writes-lookups|sds-lookup-no-item-off|manager|en',
            'writes-lookups|sds-lookup-text-item|manager|en', 'writes-lookups|sds-lookup-text-item-off|manager|en',
        ],
        expect: { answer: { status: 400, type: '' } },
        note: '#65 decision 61: Node answers as .NET does in Production; the 400 comes before the module check, so the -off '
            + 'records get it too. 7f applies the barcode keys, 7g the itemId keys.',
    },
    {
        id: 'openapi-429',
        issue: 65,
        summary: 'The Public API document names the 429 RATE_LIMITED answer of every operation',
        level: 'must',
        step: 7,
        keys: ['api-v1|openapi|*|*'],
        expect: {
            body: {
                info: {
                    description: 'Read consumable stock and record usage. Create a key under Settings > Modules > Public API, then '
                        + 'send it in the X-Api-Key header (or as a Bearer token). Every error uses the same shape: { "error": { '
                        + '"code": "...", "message": "..." } }. A key that sends too many requests gets 429 RATE_LIMITED; wait '
                        + 'for Retry-After seconds.',
                },
                paths: Object.fromEntries([
                    ['/api/v1/consumables', 'get'], ['/api/v1/consumables/{id}', 'get'], ['/api/v1/consumables/by-sku/{sku}', 'get'],
                    ['/api/v1/consumables/{id}/consume', 'post'], ['/api/v1/consumables/{id}/restock', 'post'],
                ].map(([path, method]) => [path, { [method]: { responses: { 429: partial({ description: ANY }) } } }])),
            },
        },
        note: '#65 decision 57 (7h, 11.6): a 429 response on each of the five operations and one sentence in the description.',
    },

    // Step 10: stock (checkout, kits, scanning, clients)
    {
        id: 'bad-json-400',
        issue: 80,
        summary: 'A body that is not JSON, or JSON of the wrong types, gets 400 with a short JSON error instead of 500',
        level: 'must',
        step: 10,
        keys: ['unsafe-inventory|{move-form,checkout-wrong-type}|*|*'],
        expect: { status: 400, type: 'application/json', body: { error: ANY } },
        note: '#80 item 2, decided: 400 with a short, translated JSON error {"error": "..."}; the text is not pinned. The '
            + 'variants without the token answer 400, empty, as recorded: the token is checked before the body.',
    },
    {
        id: 'client-delete-unlinks-records',
        issue: 87,
        summary: 'Deleting a client sets CheckoutRecords.ClientId to null; the name stays as text',
        level: 'must',
        step: 10,
        keys: ['writes-people|client-delete-used|admin|en'],
        expect: { db: { CheckoutRecords: { changed: [{ Id: 11, ClientId: [4, null] }] } } },
        note: '#87 item 3, decided, like the vendors of MaintenanceVisits. Record 11 is the returned checkout of the client '
            + '(seed-contract.mjs, R.usedClient); its CheckedOutBy stays.',
    },
    {
        id: 'scan-person-used-by',
        issue: 87,
        summary: 'Scan to a person fills StockMovements.UsedBy with the person\'s name',
        level: 'must',
        step: 10,
        keys: ['writes-scan|scan-person|staff|de'],
        expect: {
            db: {
                StockMovements: {
                    added: [{
                        Id: '<new:StockMovements:1>', InventoryItemId: 19, ChangeType: 'Consume', Quantity: 2, Timestamp: '<ts>',
                        UserId: 4, Username: 'c-staff', Notes: 'Mitgenommen von Bob Builder', JobNumber: 'J-500', ClientId: null,
                        UsedBy: 'Bob Builder', KitCheckoutId: null,
                    }],
                },
            },
        },
        note: '#87 item 4, decided. Only UsedBy changes; the note stays as recorded.',
    },

    // Step 11: settings, users
    {
        id: 'toggle-public-item-missing',
        issue: 83,
        summary: 'TogglePublicItem with an unknown item answers like SetItemCategory instead of 500',
        level: 'must',
        step: 11,
        answers: {
            'unsafe-pages-settings|toggle-public-item-missing|{admin,manager}|en':
                { status: 200, type: 'application/json', body: { success: false, error: 'Item 999 not found.' } },
            'unsafe-pages-settings|toggle-public-item-missing|{admin,manager}|de':
                { status: 200, type: 'application/json', body: { success: false, error: 'Artikel 999 nicht gefunden.' } },
        },
        note: '#83 item 2, the answer named in the issue (set-item-category-missing records it).',
    },
    {
        id: 'toggle-public-item-viewer',
        issue: 83,
        summary: 'A viewer on TogglePublicItem gets the JSON 403 of the other item handlers instead of a redirect',
        level: 'must',
        step: 11,
        answers: {
            'unsafe-pages-settings|toggle-public-item-missing|viewer|en': whole(ITEM_FORBIDDEN.en),
            'unsafe-pages-settings|toggle-public-item-missing|viewer|de': whole(ITEM_FORBIDDEN.de),
        },
        note: '#83 item 3, decided. The answer is whole, as a 403 has no Location. Staff keeps the redirect to the sign-in '
            + 'page, as on SetItemCategory.',
    },
    {
        id: 'delete-unknown-category-tag',
        issue: 83,
        summary: 'Deleting an unknown category or tag redirects with an error (not found) instead of a success',
        level: 'must',
        step: 11,
        answers: {
            'unsafe-pages-settings|delete-category-missing|{admin,manager}|*': { location: prefix('/Settings?tab=categories&error=') },
            'unsafe-pages-settings|delete-tag-missing|{admin,manager}|*': { location: prefix('/Settings?tab=tags&error=') },
        },
        note: '#83 item 3, decided. The text is not pinned (EditCategory and EditTag already say "Category 999 not found." '
            + 'and "Tag 999 not found.").',
    },
    {
        id: 'delete-user-audit',
        issue: 89,
        summary: 'Deleting a user writes an activity row about that user, like the other user rows',
        level: 'must',
        step: 11,
        answers: {
            'writes-page-users|delete-user-en|admin|en':
                { db: { ActivityLogs: { added: [userRow(18, 'p-delete-en', 'Deleted', "User 'p-delete-en' deleted")] } } },
            'writes-page-users|delete-user-de|admin|de':
                { db: { ActivityLogs: { added: [userRow(19, 'p-delete-de', 'Deleted', "User 'p-delete-de' deleted")] } } },
        },
        note: '#89 item 3, decided: Action "Deleted", the deleted user\'s id and name, Details "User \'x\' deleted"; '
            + 'EntityType and EntityId as in the rows of create, suspend and reactivate.',
    },
    {
        id: 'reactivate-active-user',
        issue: 89,
        summary: 'Reactivating a user who is already active changes nothing and says "User reactivated."',
        level: 'must',
        step: 11,
        keys: ['writes-page-users|toggle-reactivate-active|admin|en'],
        expect: { db: whole({}), checks: { watchedSessionKept: true } },
        note: '#89 item 5, decided: no new stamp and no log row, so the user\'s sign-in stays; the answer is as recorded.',
    },
    {
        id: 'add-tag-trimmed-name',
        issue: 89,
        summary: "AddTag's message names the tag as stored, without the spaces around it",
        level: 'must',
        step: 11,
        keys: ['writes-page-catalog|add-tag-en|manager|en'],
        expect: { answer: { location: '/Settings?tab=tags&success=Tag%20%27p-tag-en%27%20created.' } },
        note: '#89 item 4. AddUser was fixed in the C# server (#91).',
    },
    {
        id: 'sds-off-text',
        issue: 85,
        summary: 'The safety data sheets section, while the module is off, says "Enable it to manage safety data sheets."',
        level: 'must',
        step: 11,
        keys: ['modules-off-sds|settings/settings-modules-sds|admin|en|off:sds'],
        expect: {
            body: {
                alerts: [
                    'The Safety Data Sheets module is disabled. Enable it to manage safety data sheets.',
                    'Phones and tablets install the app only from a secure address that starts with https://. This one starts '
                        + 'with http://. How to set it up',
                    'Warning:',
                ],
            },
        },
        note: '#85 item 5, decided for English.',
    },
    {
        id: 'sds-off-text-de',
        issue: 85,
        summary: 'The German off text of the safety data sheets section may change with the English one',
        level: 'may',
        keys: ['modules-off-sds|settings/settings-modules-sds|admin|de|off:sds'],
        expect: { body: { alerts: [ANY, 'Smartphones und Tablets installieren die App nur von einer sicheren Adresse, die mit '
            + 'https:// beginnt. Diese hier beginnt mit http://. So wird es eingerichtet', 'Achtung:'] } },
        note: '#85 item 5: the German text is not decided yet, so any text passes; pin it here once it is.',
    },
];
