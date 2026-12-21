// The intended changes: recorded answers of today's server (expected/) that are known bugs, with the answer the new
// server (#65) gives instead. Only CONTRACT_TARGET=next uses them; the default run compares with expected/ as it is.
// The fields, the patterns and the matchers are described in lib/changes.mjs, the rules in README.md ("Intended
// changes"). An entry is added or changed only in a reviewed pull request that names its issue and, for a change a
// user can see, the decision. Only answers that are decided go in here: a text or a status nobody has decided yet
// stays out, or is at most a 'may' entry that pins only what is decided.
import { ANY, partial, prefix, whole } from './lib/changes.mjs';
import { maskText } from './lib/mask.mjs';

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

// The brake of owner decision O1 (#65 step 8): the answer of a sign-in or reset request while the pair of address and
// account waits, 15 minutes after the 5th failure. The texts as the harness records them (maskText): the English "in 15
// minutes" becomes "<in>", the German "In 15 Minuten" stays. So the English entries leave the minutes open: the Node
// brake unit tests of 8h and 8i must assert the raw English 429 text.
const LOGIN_BRAKE = text => ({ answer: { status: 429, type: 'text/plain', body: maskText(text) }, db: whole({}) });
const FORGOT_BRAKE = text => ({ answer: { status: 429, type: 'text/html', body: partial({ alerts: [maskText(text)] }) }, db: whole({}) });

export default [
    // Step 8: the frame and the first pages in Node, the sign-in brake
    {
        id: 'barcode-lookup-offline',
        issue: 65,
        summary: 'A barcode lookup whose every source asked failed for the connection says so instead of "no products"',
        level: 'must',
        step: 8,
        answers: {
            'writes-lookups|barcode-lookup-miss|staff|en':
                { answer: { body: { success: false, error: 'Lookup failed: no connection.' } } },
            'writes-lookups|barcode-lookup-miss-de|staff|de':
                { answer: { body: { success: false, error: 'Suche fehlgeschlagen: keine Verbindung.' } } },
        },
        note: 'Owner decision O3 (8e): the barcode modal offline. With every source switched off the answer stays [] '
            + '(lookups-airgap-named).',
    },
    {
        id: 'login-brake',
        issue: 65,
        summary: 'After 5 failed sign-ins of one account from one address, sign-ins of it from there wait 15 minutes',
        level: 'must',
        step: 8,
        answers: {
            'writes-signin-brake|{login-try-6,login-right-while-waiting}|anonymous|en':
                LOGIN_BRAKE('Too many failed sign-ins. Try again in 15 minutes.'),
            'writes-signin-brake|login-try-6-de|anonymous|de':
                LOGIN_BRAKE('Zu viele fehlgeschlagene Anmeldungen. In 15 Minuten noch einmal versuchen.'),
        },
        note: 'Owner decision O1 (8h): 429 text/plain with Retry-After (not pinned: the tries are POSTs, and keepHeaders '
            + 'records the headers of anonymous GETs only, here the sign-in and forgot pages, brake-*-page), the right '
            + 'password refused too while waiting, nothing written; the account is never locked and another account '
            + 'signs in.',
    },
    {
        id: 'forgot-brake',
        issue: 65,
        summary: 'After 5 reset requests for one account from one address, the forgot page waits 15 minutes',
        level: 'must',
        step: 8,
        answers: {
            'writes-signin-brake|forgot-try-6|anonymous|en': FORGOT_BRAKE('Too many reset requests. Try again in 15 minutes.'),
            'writes-signin-brake|forgot-try-6-de|anonymous|de':
                FORGOT_BRAKE('Zu viele Anfragen zum Zurücksetzen. In 15 Minuten noch einmal versuchen.'),
        },
        note: 'Owner decision O1 (8i): 429 with the page and the wait text; no new reset link and no mail.',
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
            'writes-page-users|delete-user-with-token|admin|en': { db: { ActivityLogs: { added: [
                userRow(28, 'p-delete-with-token', 'Deleted', "User 'p-delete-with-token' deleted")] } } },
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
