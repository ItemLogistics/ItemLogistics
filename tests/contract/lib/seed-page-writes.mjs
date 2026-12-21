// The rows of the page writes of phase B (writes/page-*.mjs), with the ids of lib/page-fixtures.mjs. Called by
// `seed-contract.mjs <data dir> writes` right after the rows of the /api writes, with the server stopped. Every
// timestamp is fixed; the users get the password hash of c-admin, so they sign in with PASSWORD.
import { createHash } from 'node:crypto';
import { FIXTURES, SEED_TIME as T, SEED_TIME_LATER as T2, USERS } from './fixtures.mjs';
import { BRAKE, P } from './page-fixtures.mjs';

const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;
const ITEM = 1;

// seedPageWrites(db): adds the rows in one transaction and returns the number of items. Throws when a row does not
// get the id listed for it.
export function seedPageWrites(db) {
    const sql = (text, ...a) => db.prepare(text).run(...a);
    const one = (text, ...a) => db.prepare(text).get(...a);
    const add = (table, row) => Number(sql(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`,
        ...Object.values(row)).lastInsertRowid);
    const at = (want, table, row) => {
        const got = add(table, row);
        if (got !== want) throw new Error(`${table}: id ${got}, lib/page-fixtures.mjs expects ${want}`);
        return got;
    };
    const admin = one('SELECT Id, PasswordHash FROM Users WHERE Username = ?', USERS.admin.username);
    const { item: I, record: R, template: NT, category: C, tag: TG, location: L } = P;
    const tools = FIXTURES.category.tools;

    sql('BEGIN');
    for (const [name, id] of Object.entries(P.user))
        at(id, 'Users', {
            Username: P.username[name], FirstName: 'Page', LastName: name, PasswordHash: admin.PasswordHash,
            Role: P.role[name], IsActive: P.inactive.includes(name) ? 0 : 1, CreatedAt: T,
            Email: P.email[name] ?? null,
        });
    for (const [name, id] of Object.entries(P.token))
        at(id, 'PasswordResetTokens', {
            UserId: P.user[P.tokenUser[name] ?? name],
            TokenHash: createHash('sha256').update(P.tokenOf(name)).digest('hex').toUpperCase(),
            ExpiresAt: '2099-01-01 00:00:00', CreatedAt: T, UsedAt: name.endsWith('Used') ? T2 : null,
        });

    for (const [name, id] of Object.entries(NT))
        at(id, 'NumberTemplates', { Kind: ITEM, Prefix: P.prefix[name], NextNumber: name === 'editDe' ? 7 : 1, Digits: 4 });
    const CATEGORIES = {
        importNumbered: ['P Import Numbered', NT.import], edit: ['P Edit Category'], editDe: ['P Kategorie Alt'],
        remove: ['P Remove Category'], removeDe: ['P Leere Kategorie'], withTemplate: ['P Template Category', NT.remove],
    };
    for (const [name, [Name, NumberTemplateId]] of Object.entries(CATEGORIES))
        at(C[name], 'Categories', { Name, Color: '#6c757d', LocationRequired: 0, NumberTemplateId: NumberTemplateId ?? null });
    const TAGS = { old: 'p-old', edit: 'p-edit-en-old', editDe: 'p-edit-de-old', remove: 'p-remove', removeDe: 'p-remove-de', assign: 'p-assign' };
    for (const [name, Name] of Object.entries(TAGS)) at(TG[name], 'Tags', { Name });
    for (const [name, id] of Object.entries(L)) at(id, 'Locations', { Name: P.locationName[name] });

    const item = (name, Name, ItemType, Quantity, more = {}) => at(I[name], 'InventoryItems', {
        Name, Quantity, Description: null, Location: ItemType === KIT ? null : 'Shelf A', LocationRequired: 0, SKU: null,
        MinimumQuantity: 0, CategoryId: tools, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: T, UpdatedAt: T,
        CreatedByUserId: admin.Id, ItemType,
        ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
        ...(ItemType === KIT ? { AllowPartial: 0 } : {}),
        ...more,
    });
    item('edit', 'P Edit Me', CONSUMABLE, 10, { SKU: 'P-OLD' });
    item('editNumber', 'P Without Number', CONSUMABLE, 4);
    item('remove', 'P Remove Me', REUSABLE, 2);
    item('withMember', 'P Member Kit', KIT, 1);
    item('removeKit', 'P Remove Kit', KIT, 1);
    item('removeKitPart', 'P Remove Kit Part', CONSUMABLE, 10);
    item('convertC', 'P Convert Consumable', CONSUMABLE, 6);
    item('convertR', 'P Convert Reusable', REUSABLE, 2);
    item('linkKit', 'P Link Kit', KIT, 1);
    item('linkPart', 'P Link Part', CONSUMABLE, 30);
    item('relinkKit', 'P Relink Kit', KIT, 1);
    item('relinkPart', 'P Relink Part', CONSUMABLE, 30);
    item('unlinkKit', 'P Unlink Kit', KIT, 1);
    item('unlinkPart', 'P Unlink Part', CONSUMABLE, 30);
    item('setQtyKit', 'P Quantity Kit', KIT, 1);
    item('setQtyPart', 'P Quantity Part', CONSUMABLE, 30);
    item('checkout', 'P Checkout Saw', REUSABLE, 3);
    item('checkin', 'P Checkin Level', REUSABLE, 2, { CheckedOutCount: 1 });
    item('lost', 'P Lost Radio', REUSABLE, 2, { CheckedOutCount: 1 });
    item('found', 'P Found Lamp', REUSABLE, 2, { LostCount: 1 });
    item('writeOff', 'P Write Off Meter', REUSABLE, 3, { LostCount: 1 });
    item('consume', 'P Consume Screws', CONSUMABLE, 40, { MinimumQuantity: 5 });
    item('restock', 'P Restock Nails', CONSUMABLE, 8);
    item('noLocation', 'P No Location', CONSUMABLE, 3, { Location: null, CategoryId: C.edit });
    item('inRemovedCategory', 'P In Removed Category', CONSUMABLE, 2, { CategoryId: C.remove });
    item('tagged', 'P Tagged', CONSUMABLE, 2);
    item('inRoom', 'P In Room', CONSUMABLE, 2, { Location: P.locationName.rename });
    item('inCorner', 'P In Corner', CONSUMABLE, 2, { Location: P.locationName.mergeFrom });
    item('inAttic', 'P In Attic', CONSUMABLE, 2, { Location: P.locationName.remove });
    item('setCategory', 'P Set Category', CONSUMABLE, 2);
    item('clearCategory', 'P Clear Category', CONSUMABLE, 2);
    item('setLocation', 'P Set Location', CONSUMABLE, 2);
    item('tagAdd', 'P Tag Add', CONSUMABLE, 2);
    item('tagRemove', 'P Tag Remove', CONSUMABLE, 2);
    item('public', 'P Public', CONSUMABLE, 2);
    item('restoreMarker', 'P Restore Marker', CONSUMABLE, 5);

    for (const [kit, part, Quantity] of [['withMember', 'remove', 1], ['removeKit', 'removeKitPart', 2], ['relinkKit', 'relinkPart', 1],
        ['unlinkKit', 'unlinkPart', 1], ['setQtyKit', 'setQtyPart', 1]])
        add('KitComponents', { KitItemId: I[kit], ComponentItemId: I[part], Quantity });
    for (const [itemName, tagName] of [['edit', 'old'], ['tagged', 'remove'], ['tagRemove', 'assign']])
        add('InventoryItemTags', { InventoryItemId: I[itemName], TagId: TG[tagName] });

    const record = (name, itemName, more = {}) => at(R[name], 'CheckoutRecords', {
        InventoryItemId: I[itemName], CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more,
    });
    record('removeHistory', 'remove', { CheckedInAt: T2 });
    record('checkin', 'checkin', { JobNumber: 'J-700' });
    record('lost', 'lost');
    record('found', 'found', { IsLost: 1, CheckedInAt: T2 });
    record('writeOff', 'writeOff', { IsLost: 1, CheckedInAt: T2 });
    sql('COMMIT');
    return Object.keys(I).length;
}

// seedBrakeUsers(db): the users of the area signin-brake (BRAKE in lib/page-fixtures.mjs), Viewers with the password
// of the seed, added after every other row of phase B so that no other id moves. Returns their number.
export function seedBrakeUsers(db) {
    const admin = db.prepare('SELECT PasswordHash FROM Users WHERE Username = ?').get(USERS.admin.username);
    for (const [name, Username] of Object.entries(BRAKE.user))
        db.prepare('INSERT INTO Users (Username, FirstName, LastName, Email, PasswordHash, Role, IsActive, CreatedAt) VALUES (?, ?, ?, ?, ?, 2, 1, ?)')
            .run(Username, 'Brake', name, name === 'mail' ? BRAKE.email : null, admin.PasswordHash, T);
    return Object.keys(BRAKE.user).length;
}
