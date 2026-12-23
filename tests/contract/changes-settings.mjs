// The intended changes of the Settings page (#65 step 11), part of the list in changes.mjs, which holds the rules; those of the
// item handlers that were decided before step 11 stay there. Each pull request has a block of its own under its comment.
import { readExpected } from './lib/cases.mjs';
import { whole } from './lib/changes.mjs';

// 11f: the time zones. The refusal of a zone, the row of a save that has another zone before it, and a report of a day in a
// zone: the frame as recorded for that zone, the body written by hand
const ZONE_REFUSED = { answer: { location: '/Settings?tab=general&error=Please%20choose%20a%20valid%20time%20zone.' }, db: whole({}) };
const zoneSaved = (before, after) => ({ db: { AppSettings: { changed: [
    { Id: 17, Key: 'general.timezone', Value: [before, after], UpdatedAt: ['<ts>', '<ts>'] }] } } });
const dayIn = (recordedReport, body) => {
    const { shell } = readExpected('writes-reports-zones')[`${recordedReport}|admin|en`].answer.fingerprint;
    return { answer: { fingerprint: { shell, body } } };
};

// 11d: a redirect of the page, where the record has none; and the ActivityLogs row of a change about a user, by its id and name
const toTab = (tab, message) => ({ status: 302, type: '', location: `/Settings?tab=${tab}&${message}`, body: '' });
const userRow = (id, username, action, details) => ({
    Id: '<new:ActivityLogs:1>', UserId: id, Username: username, Action: action, EntityType: 'User', EntityId: id, Details: details,
    Timestamp: '<ts>',
});
const userLog = (...row) => ({ ActivityLogs: { added: [userRow(...row)] } });
const BOX = '<add-user-box:Users:1>', BOX_UPDATED = userLog(BOX, 'p-box', 'Updated', "User 'p-box' updated");
const SUSPENDED = { signsIn: false };
// The forms of the tab "Users": the sign-out, two for each of the five other accounts, a new account, an edit
const field = '__RequestVerificationToken';
const form = (action, ...fields) => ({ method: 'post', action, fields: [...fields, field] });
const usersForms = [
    form('/Auth/Logout'),
    ...Array(5).fill([form('/Settings?handler=ToggleSuspend', 'userId', 'suspend'), form('/Settings?handler=DeleteUser', 'userId')]).flat(),
    form('/Settings?handler=AddUser', 'Add.FirstName', 'Add.LastName', 'Add.Username', 'Add.Email', 'Add.Password', 'Add.Role'),
    form('/Settings?handler=EditUser', 'Edit.UserId', 'Edit.FirstName', 'Edit.LastName', 'Edit.Email', 'Edit.Role', 'Edit.NewPassword',
        'Edit.IsActive', 'Edit.IsActive'),
];

// The network tab (11h). The new body of a page is a part file in expected/fragments/, written by hand: the recorded one with exactly
// the fixes of its entry applied, so a diff of the two files is the change.
const NETWORK = 'writes-settings-network|';
const body = hash => ({ answer: { fingerprint: { body: hash } } });
// The rows of AppSettings a case of the network tab changed, as recorded, with the Value of some keys replaced (undefined: not changed)
const settingRows = (key, values) => ({ AppSettings: { changed: readExpected('writes-settings-network')[key].db.AppSettings.changed.map(({ Value, ...row }) => {
    const now = row.Key in values ? values[row.Key] : Value;
    return { Id: row.Id, Key: row.Key, ...(now === undefined ? {} : { Value: now }), UpdatedAt: row.UpdatedAt };
}) } });

export default [
    // 11c-2: info, the update check
    {
        id: 'info-database-path',
        issue: 65,
        summary: 'The tab "App Info" shows the path of the database file that is open instead of a fixed one',
        level: 'must',
        step: 11,
        answers: {
            'fingerprints|settings-info|admin|de': { fingerprint: { body: 'cf5d630aaca8' } },
            'fingerprints|settings-info|admin|en': { fingerprint: { body: '54cdf7ce623d' } },
            // The same page in the direct run (run-direct.sh)
            'writes-settings-network|network-info|admin|en': { answer: { fingerprint: { body: '54cdf7ce623d' } } },
        },
        note: 'The .NET page wrote /usr/share/InventoryStore/inventory.db, whatever the data folder was. A contract run is a '
            + 'development app, so its file is inventory-dev.db.',
    },

    // 11d: account, users, the local reset
    {
        id: 'edit-user-short-password',
        issue: 65,
        summary: 'An edit with a new password that is too short changes nothing',
        level: 'must',
        step: 11,
        keys: ['writes-page-users|edit-user-short-password-*|admin|*'],
        expect: { db: whole({}), checks: SUSPENDED },
        note: 'The answer is as recorded. The state of the account is the one of the case before (edit-user-active-unticked).',
    },
    {
        id: 'edit-user-active-unticked',
        issue: 65,
        summary: 'The box "Active" works in both directions, and an edit form without it leaves the account as it is',
        level: 'must',
        step: 11,
        answers: {
            'writes-page-users|edit-user-box-2|admin|en': { db: userLog(BOX, 'p-box', 'Suspended', "User 'p-box' suspended") },
            // A form without the box: only the name changes
            'writes-page-users|edit-user-box-4|admin|en':
                { db: { ...BOX_UPDATED, Users: { changed: [{ Id: BOX, FirstName: ['Two', 'Three'] }] } }, checks: SUSPENDED },
        },
        note: 'The active box in the user form works: the form has a hidden field "false" before the box, and the last value counts. '
            + 'Suspending in the edit writes the row the button writes.',
    },
    {
        id: 'edit-user-active-field',
        issue: 65,
        summary: 'The edit form of the users has a hidden field for the box "Active" without its tick',
        level: 'must',
        step: 11,
        answers: {
            'fingerprints|settings-users|admin|en': { fingerprint: { body: '68111c2a5fff' } },
            'fingerprints|settings-users|admin|de': { fingerprint: { body: '7c41c9b1d722' } },
            'writes-pages-data|settings-users|admin|en': { answer: { fingerprint: { body: 'c71cb11f453a' } } },
            'writes-pages-data|settings-users-de|admin|de': { answer: { fingerprint: { body: 'b8b80beddf2d' } } },
            'settings|settings-users|admin|*': { body: { forms: usersForms } },
        },
        note: 'The page part of edit-user-active-unticked. The new bodies are the recorded ones with that one line.',
    },
    {
        id: 'edit-user-activity',
        issue: 65,
        summary: 'An edit of a user is in the activity log when it changed the name, the address or the role',
        level: 'must',
        step: 11,
        answers: {
            'writes-page-users|edit-user-name-en|admin|en': { db: userLog(7, 'p-name-en', 'Updated', "User 'p-name-en' updated") },
            'writes-page-users|edit-user-name-de|admin|de': { db: userLog(8, 'p-name-de', 'Updated', "User 'p-name-de' updated") },
            'writes-page-users|edit-user-box-1|admin|en': { db: BOX_UPDATED },
            'writes-page-users|edit-user-box-3|admin|en': { db: BOX_UPDATED },
            'writes-page-users|edit-user-role-en|admin|en':
                { db: userLog(9, 'p-role-en', 'Updated', "User 'p-role-en' updated, role changed from Viewer to Manager") },
            'writes-page-users|edit-user-role-de|admin|de':
                { db: userLog(10, 'p-role-de', 'Updated', "User 'p-role-de' updated, role changed from Viewer to Admin") },
        },
        note: 'The row names the account, and the old and the new role when it changed.',
    },
    {
        id: 'change-password-missing-fields',
        issue: 65,
        summary: 'A new own password with missing fields gives the message of the first one that is missing instead of 500',
        level: 'must',
        step: 11,
        answers: {
            'unsafe-pages-users|change-password-none|*|en': whole(toTab('account', 'error=Current%20password%20is%20incorrect.')),
            'unsafe-pages-users|change-password-none|*|de': whole(toTab('account', 'error=Das%20aktuelle%20Passwort%20ist%20falsch.')),
            'writes-page-users|change-password-only-current|p-name-en|en':
                { answer: whole(toTab('account', 'error=Password%20must%20be%20at%20least%208%20characters.')) },
        },
    },
    {
        id: 'users-tab-script-for-admins',
        issue: 65,
        summary: 'The script of the tab "Users" is loaded only with the tab, which is only for admins',
        level: 'must',
        step: 11,
        keys: ['fingerprints|settings-users|manager|*', 'fingerprints|settings-users|viewer|*'],
        expect: { fingerprint: { scripts: '01ba4719c80b' } },
        note: 'The .NET app loaded settings-users.js for every role. The page without the tab is as recorded.',
    },

    // 11e-1: categories, tags
    {
        id: 'delete-category-tag-none',
        issue: 83,
        summary: 'DeleteCategory and DeleteTag without an id answer like one that does not exist instead of a success',
        level: 'must',
        step: 11,
        answers: {
            'unsafe-pages-settings|delete-category-none|{admin,manager}|en': { location: '/Settings?tab=categories&error=Category%200%20not%20found.' },
            'unsafe-pages-settings|delete-category-none|{admin,manager}|de': { location: '/Settings?tab=categories&error=Kategorie%200%20nicht%20gefunden.' },
            'unsafe-pages-settings|delete-tag-none|{admin,manager}|en': { location: '/Settings?tab=tags&error=Tag%200%20not%20found.' },
            'unsafe-pages-settings|delete-tag-none|{admin,manager}|de': { location: '/Settings?tab=tags&error=Schlagwort%200%20nicht%20gefunden.' },
        },
        note: '#83 item 3 (delete-unknown-category-tag): a missing id is 0, as for EditCategory and EditTag.',
    },
    {
        id: 'set-item-category-unknown',
        issue: 65,
        summary: 'SetItemCategory with a category that does not exist says so instead of naming an error of the database',
        level: 'must',
        step: 11,
        answers: {
            'unsafe-pages-settings|set-item-category-unknown|{admin,manager}|en':
                { body: { error: 'This category no longer exists. Choose another one.' } },
            'unsafe-pages-settings|set-item-category-unknown|{admin,manager}|de':
                { body: { error: 'Diese Kategorie gibt es nicht mehr. Eine andere wählen.' } },
        },
        note: 'The text of the item form. The item stays as it is, as before.',
    },
    {
        id: 'category-template-unknown',
        issue: 65,
        summary: 'A category with a number template that does not exist is not saved at all; the message is as recorded',
        level: 'must',
        step: 11,
        keys: ['writes-page-catalog|{add-category-template-unknown,edit-category-template-unknown}|manager|en'],
        expect: { db: whole({}) },
        note: 'The message is an error, but the rest of the form was saved. A form is one change now: all of it or nothing.',
    },
    {
        id: 'settings-catalog-scripts',
        issue: 65,
        summary: 'The script of the categories and tags tabs is loaded only with the tab, not for a role without it',
        level: 'must',
        step: 11,
        keys: ['fingerprints|{settings-categories,settings-tags}|viewer|*'],
        expect: { fingerprint: { scripts: '01ba4719c80b' } },
        note: 'Such a page has only the navigation, so the script had nothing to do. 01ba4719c80b: no script beside those of the frame.',
    },

    // 11e-2: numbers, public view, locations
    {
        id: 'toggle-public-item-none',
        issue: 83,
        summary: 'TogglePublicItem without an item answers like one with an unknown item instead of 500',
        level: 'must',
        step: 11,
        answers: {
            'unsafe-pages-settings|toggle-public-item-none|{admin,manager}|en':
                { status: 200, type: 'application/json', body: { success: false, error: 'Item 0 not found.' } },
            'unsafe-pages-settings|toggle-public-item-none|{admin,manager}|de':
                { status: 200, type: 'application/json', body: { success: false, error: 'Artikel 0 nicht gefunden.' } },
        },
        note: '#83 item 2: a missing id is item 0, as for SetItemCategory (set-item-category-none records it).',
    },
    {
        id: 'settings-stock-tabs-scripts',
        issue: 65,
        summary: 'The script of the locations, number templates and public view tabs is loaded only with the tab, not for a role without it',
        level: 'must',
        step: 11,
        answers: {
            'fingerprints|{settings-locations,settings-numbers,settings-publicview}|viewer|*': { fingerprint: { scripts: '01ba4719c80b' } },
            'fingerprints|settings-publicview|manager|*': { fingerprint: { scripts: '01ba4719c80b' } },
        },
        note: 'Such a page has only the navigation, so the script had nothing to do. 01ba4719c80b: no script beside those of the frame.',
    },

    // 11f: general
    {
        id: 'time-zone-of-the-list',
        issue: 65,
        summary: 'Saving a time zone takes only the ids the page offers, no Windows id and no other spelling',
        level: 'must',
        step: 11,
        answers: {
            'writes-reports-zones|rz-save-{windows-id,lower-case-id}|admin|en': ZONE_REFUSED,
            // The zone before stays: Kolkata, then none, which is UTC in a run
            'writes-reports-zones|rz-windows-id-activity|admin|en': dayIn('rz-kolkata-0520-activity', '91f06a4a575b'),
            'writes-reports-zones|rz-save-unset-again|admin|de': zoneSaved('Asia/Kolkata', null),
            'writes-reports-zones|rz-lower-case-id-activity|admin|en': dayIn('rz-unset-0620-activity', '9e65896bdc22'),
            'writes-reports-zones|rz-save-back|admin|de': zoneSaved(null, 'Europe/Berlin'),
        },
        note: 'The list of the page has every zone, so only a request made by hand sends such an id. Node does not know the '
            + 'Windows ids and would count the days in the time zone of the process.',
    },

    // 11h: network
    {
        id: 'network-tunnel-state',
        issue: 65,
        summary: 'The network tab draws the tunnel as stopped with its buttons hidden and asks for the state at once; unused '
            + 'fields of the tunnel form removed',
        level: 'must',
        step: 11,
        answers: {
            [`${NETWORK}network|admin|en`]: body('cd43ec0747b6'),
            [`${NETWORK}network-de|admin|de`]: body('36537a0f687a'),
            [`${NETWORK}{network-lets-encrypt,network-lets-encrypt-saved}|admin|en`]: body('6ac185278c46'),
            [`${NETWORK}network-lets-encrypt-off|admin|en`]: body('c3b05fc52879'),
            [`${NETWORK}network-tunnel-values|admin|en`]: body('0c68095cf3af'),
            [`${NETWORK}network-tunnel-values-de|admin|de`]: body('bdc18070d800'),
            [`${NETWORK}network-autostart-quick|admin|en`]: body('cb5464c2afe7'),
            [`${NETWORK}network-autostart-serveo|admin|en`]: body('404272fcf505'),
            [`${NETWORK}network-autostart-localtunnel|admin|en`]: body('a9db24bf4d3b'),
            [`${NETWORK}network-certificate|admin|en`]: body('e62767f412ee'),
            [`${NETWORK}network-certificate-de|admin|de`]: body('4239b78e1080'),
            [`${NETWORK}network-certificate-off|admin|en`]: body('718c9e5549ea'),
            [`${NETWORK}network-tunnel-saved|admin|en`]: body('0a1f602ab399'),
            [`${NETWORK}network-tunnel-spaces|admin|en`]: body('683a2378d005'),
        },
        note: 'Each form saves only its own fields (network-tunnel-fields). A saved automatic start that is no choice any more is one more entry '
            + 'of the select (network-tunnel-values, network-tunnel-saved), so saving that form as it is keeps it.',
    },
    {
        id: 'network-tunnel-fields',
        issue: 65,
        summary: 'Saving tunnel settings writes only the fields the form has; one that is missing keeps its saved value',
        level: 'must',
        step: 11,
        answers: { [`${NETWORK}save-tunnel-config-none|admin|en`]: { db: whole({}) } },
        note: 'An empty field still clears its value.',
    },
    {
        id: 'network-scripts',
        issue: 65,
        summary: 'The scripts of the network tab are linked only for an admin, who gets the tab',
        level: 'must',
        step: 11,
        answers: {
            [`${NETWORK}network-manager|manager|en`]: { answer: { fingerprint: { scripts: '01ba4719c80b' } } },
            'fingerprints|settings-network|{manager,viewer}|*': { fingerprint: { scripts: '01ba4719c80b' } },
        },
        note: 'For the others the page is empty there, so the scripts had nothing to do.',
    },
    {
        id: 'https-cert-checked',
        issue: 65,
        summary: 'A certificate file is saved only when it opens with its password and holds a certificate for a server with its key; only the service can read it (0600)',
        level: 'must',
        step: 11,
        answers: {
            [`${NETWORK}save-https-no-certificate|admin|en`]: {
                answer: { location: '/Settings?tab=network&error=This%20file%20does%20not%20hold%20a%20certificate%20for%20a%20server%20with%20its%20private%20key,%20or%20its%20form%20is%20not%20supported.%20Nothing%20was%20saved.' },
                db: whole({}),
                checks: { mode: '600', isSentFile: false },
            },
            // The port goes on from save-https-port-high, HTTPS from the refused file before
            [`${NETWORK}save-https-file|admin|en`]: { db: settingRows('save-https-file|admin|en', { 'https.port': undefined }), checks: { mode: '600' } },
            [`${NETWORK}save-https-keeps-password-de|admin|de`]: { checks: { mode: '600' } },
            [`${NETWORK}save-https-empty-file|admin|en`]: {
                db: settingRows('save-https-empty-file|admin|en', { 'https.enabled': ['false', 'true'] }), checks: { mode: '600' },
            },
        },
        note: 'A pair that does not fit kept the service from starting again. A new file that needs no password clears the saved one.',
    },
    {
        id: 'https-port-range',
        issue: 65,
        summary: 'An HTTPS port above 65535 is saved as 443, like a text that is no number',
        level: 'must',
        step: 11,
        answers: { [`${NETWORK}save-https-port-high|admin|en`]: { db: settingRows('save-https-port-high|admin|en', { 'https.port': undefined }) } },
        note: 'No program can listen on such a port, so the service did not start again.',
    },

    // 11i: backup and restore
    {
        id: 'restore-plain-body',
        issue: 65,
        summary: 'The form of a restore names the largest file, for the script that sends the chosen backup as a plain body',
        level: 'must',
        step: 11,
        answers: {
            'fingerprints|settings-database|admin|de': { fingerprint: { body: 'f0b44d3f822c' } },
            'fingerprints|settings-database|admin|en': { fingerprint: { body: 'fb1a72b24413' } },
        },
        note: 'data-max-bytes is the only difference. The old form (multipart/form-data) is answered with "No file selected.".',
    },
    {
        id: 'database-script',
        issue: 65,
        summary: 'The script of the database tab is linked only for an admin, who gets the tab',
        level: 'must',
        step: 11,
        answers: { 'fingerprints|settings-database|{manager,viewer}|*': { fingerprint: { scripts: '01ba4719c80b' } } },
        note: 'For the others the page is empty there, so the script had nothing to do.',
    },

    // 11j-2: the switch
];
