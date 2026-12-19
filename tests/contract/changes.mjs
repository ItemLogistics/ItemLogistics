// The intended changes: recorded answers of today's server (expected/) that are known bugs, with the answer the new
// server (#65) gives instead. Only CONTRACT_TARGET=next uses them; the default run compares with expected/ as it is.
// The fields, the patterns and the matchers are described in lib/changes.mjs, the rules in README.md ("Intended
// changes"). An entry is added or changed only in a reviewed pull request that names its issue and, for a change a
// user can see, the decision. Only answers that are decided go in here: a text or a status nobody has decided yet
// stays out, or is at most a 'may' entry that pins only what is decided.
import { ANY, prefix, whole } from './lib/changes.mjs';

const MISSING_API_KEY = {
    status: 401, type: 'application/json',
    body: { error: { code: 'MISSING_API_KEY', message: 'No API key supplied. Send it in the X-Api-Key header or as a Bearer token.' } },
};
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
    // Step 7: simple APIs (public API, lookups, safety data sheets, cost, AI chat)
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
        summary: 'With cost off, a cost body of the wrong type may get the short JSON error',
        level: 'may',
        keys: ['modules-off-cost|unsafe-modules/cost-wrong-type|*|*|off:cost'],
        expect: { status: 400, type: 'application/json' },
        note: '#80 item 2 (the form of the error). Open: whether the body or the module is checked first; today the body '
            + 'fails first. A server that checks the module first (404) needs that decided.',
    },
    {
        id: 'chat-ask-no-key',
        issue: 87,
        summary: 'Asking the AI chat without a key writes no conversation and no message and gives the "not configured" reason',
        level: 'must',
        step: 7,
        keys: ['writes-modules|chat-ask|viewer|en'],
        expect: { answer: { body: { message: ANY, conversationId: ANY } }, db: whole({}) },
        note: '#87 item 2, decided. The "not configured" text is not recorded anywhere yet, so it is not pinned, nor is '
            + 'the conversation id of an answer that saved none.',
    },
    {
        id: 'sds-lookup-offline',
        issue: 87,
        summary: 'A safety data sheet lookup without network says so instead of "No exact chemical match"',
        level: 'must',
        step: 7,
        keys: ['writes-lookups|sds-lookup|manager|en'],
        expect: { answer: { body: { error: 'Lookup failed: no connection.' } } },
        note: '#87 item 5, decided (de: "Suche fehlgeschlagen: keine Verbindung.", not recorded: the case is English only).',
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
