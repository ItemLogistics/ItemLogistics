// The ids of the rows that the page writes of phase B work on (writes/page-*.mjs, lib/writes.mjs). They are added by
// `seed-contract.mjs <data dir> writes` after the rows of the /api writes (lib/write-fixtures.mjs), so the ids of those
// stay as they were. As there, every page write has rows of its own: its items, its category, tag, location or number
// template, and its user. The seed checks that every row gets the id listed here (lib/seed-page-writes.mjs).
//
// The users are the ones of the writes that end a sign-in (a new password, role or suspension, a deletion, a restore)
// and of the sign-in pages: each is signed in with a new jar of its own, so the shared identities of identities.mjs are
// never signed out. All have the password of the seed (PASSWORD in lib/fixtures.mjs).
import { W } from './write-fixtures.mjs';

const counter = start => names => Object.fromEntries(names.map(name => [name, start++]));
const lastOf = (...lists) => Math.max(...lists.flatMap(l => Object.values(l)));

const ROLE = { Admin: 0, Manager: 1, Viewer: 2, Staff: 3 };

// The users from 5 on (the base seed has 1 to 4), username "p-<name>" with the name in kebab case. A new user goes at
// the end, so the ids of the others stay.
const USER_ROLES = {
    login: 'Viewer', logout: 'Viewer', nameEn: 'Viewer', nameDe: 'Viewer', roleEn: 'Viewer', roleDe: 'Viewer',
    setPass: 'Viewer', selfEn: 'Manager', selfDe: 'Manager', suspendEn: 'Viewer', suspendDe: 'Viewer',
    reactivateEn: 'Viewer', reactivateDe: 'Viewer', deleteEn: 'Viewer', deleteDe: 'Viewer', resetEn: 'Viewer',
    resetDe: 'Viewer', resetUsed: 'Viewer', restorer: 'Admin', bystander: 'Viewer', forgot: 'Viewer',
    // Active in the seed, and reactivated all the same
    reactivateActive: 'Viewer',
    // Signs in while ntfy is set up (writes/ntfy.mjs): the login push
    ntfyLogin: 'Viewer',
    // Deleted while a reset link of it is open (#65 step 8): the link goes with the user
    deleteWithToken: 'Viewer',
    // Changes its password on My Account (#200), as Staff may not open the Settings
    selfStaff: 'Staff',
};
const kebab = name => name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

const item = counter(lastOf(W.item, ...Object.values(W.kit)) + 1);

export const P = {
    user: counter(5)(Object.keys(USER_ROLES)),
    username: Object.fromEntries(Object.keys(USER_ROLES).map(name => [name, `p-${kebab(name)}`])),
    role: Object.fromEntries(Object.entries(USER_ROLES).map(([name, role]) => [name, ROLE[role]])),
    // Suspended in the seed, to be reactivated
    inactive: ['reactivateEn', 'reactivateDe'],
    // The users with an email address: those of the reset links, and the one who asks for a new link (forgot)
    email: { resetEn: 'p-reset-en@example.test', resetDe: 'p-reset-de@example.test', resetUsed: 'p-reset-used@example.test',
        forgot: 'p-forgot@example.test', deleteWithToken: 'p-delete-with-token@example.test' },

    item: item([
        // page-items
        'edit', 'editNumber', 'remove', 'withMember', 'removeKit', 'removeKitPart', 'convertC', 'convertR',
        'linkKit', 'linkPart', 'relinkKit', 'relinkPart', 'unlinkKit', 'unlinkPart', 'setQtyKit', 'setQtyPart',
        // page-stock
        'checkout', 'checkin', 'lost', 'found', 'writeOff', 'consume', 'restock',
        // page-catalog
        'noLocation', 'inRemovedCategory', 'tagged', 'inRoom', 'inCorner', 'inAttic', 'setCategory', 'clearCategory',
        'setLocation', 'tagAdd', 'tagRemove', 'public',
        // restore: the one value the restored backup has otherwise
        'restoreMarker',
    ]),
    record: counter(lastOf(W.record, W.kitRecord) + 1)(['removeHistory', 'checkin', 'lost', 'found', 'writeOff']),
    // Item templates, each taken from or changed by one case only (the seed has 1 and 2)
    template: counter(3)(['create', 'edit', 'import', 'category', 'editEn', 'editDe', 'remove', 'removeDe']),
    prefix: { create: 'PA-', edit: 'PB-', import: 'PC-', category: 'PD-', editEn: 'PG-', editDe: 'PH-', remove: 'PI-', removeDe: 'PJ-' },
    category: counter(3)(['importNumbered', 'edit', 'editDe', 'remove', 'removeDe', 'withTemplate']),
    tag: counter(2)(['old', 'edit', 'editDe', 'remove', 'removeDe', 'assign']),
    location: counter(3)(['rename', 'mergeFrom', 'mergeInto', 'remove', 'removeDe']),
    locationName: { rename: 'P Old Room', mergeFrom: 'P Corner', mergeInto: 'P Hall', remove: 'P Attic', removeDe: 'P Cellar' },
    // The reset links: the server stores the SHA-256 of the code (upper-case hex) and finds it by that, so a fixed code
    // can be seeded. Those whose name ends in Used were used already. The two of forgot (user forgot) are the older
    // codes a new link marks as used, if not used yet.
    token: counter(1)(['resetEn', 'resetDe', 'resetUsed', 'forgot', 'forgotUsed', 'deleteWithToken']),
    // The user of a code whose name is not the user's
    tokenUser: { forgotUsed: 'forgot' },
    tokenOf: name => `p${name}`.padEnd(43, '0'),
    // The new passwords the cases set
    password: {
        added: 'Page-Added-Pass-1', setPass: 'Page-Set-Pass-22', selfEn: 'Page-Own-Pass-33', selfDe: 'Page-Eigenes-44',
        resetEn: 'Page-Reset-Pass-55', resetDe: 'Page-Neues-Pass-66', selfStaff: 'Page-Staff-Pass-77',
    },
    // Secrets the settings forms save; recorded as <secret>, checked before masking
    secret: {
        ntfy: 'contract-ntfy-token', mail: 'contract-mail-password',
    },
};

// The dedicated usernames a write case may be sent as (identity) or be about (user)
export const PAGE_USERS = Object.values(P.username);

// The users of the area signin-brake (#65 step 8, owner decision O1), added last of all rows of phase B
// (seedBrakeUsers in lib/seed-page-writes.mjs), with the seed's password: wrong is refused until the brake holds,
// other signs in from the same address meanwhile, mail asks for reset links (it has an address).
export const BRAKE = {
    user: { wrong: 'c-brake-wrong', other: 'c-brake-other', mail: 'c-brake-mail' },
    email: 'c-brake-mail@example.test',
    wrongPassword: 'Local-Test-Only-43!',
};
