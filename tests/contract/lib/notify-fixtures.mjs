// The rows of the notification writes of phase B (writes/ntfy.mjs and writes/notify.mjs), with their ids. Added by
// `seed-contract.mjs <data dir> writes` after the rows of the page writes (lib/seed-page-writes.mjs), so the ids of
// those and of the /api writes stay as they were. As everywhere in phase B, each case has rows of its own. The user of
// the sign-in case is a page user (login push, lib/page-fixtures.mjs). seedNotifyWrites checks that every row gets the
// id listed here.
import { FIXTURES, SEED_TIME as T, USERS } from './fixtures.mjs';
import { W } from './write-fixtures.mjs';
import { P } from './page-fixtures.mjs';

const counter = start => names => Object.fromEntries(names.map(name => [name, start++]));
const lastOf = (...lists) => Math.max(...lists.flatMap(l => Object.values(l)));

const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;

// name -> [item name, type, quantity, more]
const ITEMS = {
    // writes/ntfy.mjs
    checkout: ['N Drill', REUSABLE, 2],
    checkin: ['N Level', REUSABLE, 2, { CheckedOutCount: 1 }],
    lost: ['N Radio', REUSABLE, 2, { CheckedOutCount: 1 }],
    lowStock: ['N Glue', CONSUMABLE, 5, { MinimumQuantity: 4 }],       // 2 used: 3 left, below the minimum
    kit: ['N Site Kit', KIT, 1],                                       // checked out: 2 gloves and 1 torch
    kitGloves: ['N Site Gloves', CONSUMABLE, 20],
    kitTorch: ['N Site Torch', REUSABLE, 2],
    returnKit: ['N Return Kit', KIT, 1],                               // out with its torch, comes back
    returnTorch: ['N Return Torch', REUSABLE, 2, { CheckedOutCount: 1 }],
    scanSaw: ['N Scan Saw', REUSABLE, 3],                              // "Scan several": three items at once
    scanLamp: ['N Scan Lamp', REUSABLE, 2],
    scanMeter: ['N Scan Meter', REUSABLE, 2],
    scanSingle: ['N Scan Single', REUSABLE, 1],                        // "Scan several": one item
    // writes/notify.mjs
    hookDrill: ['N Hook Drill', REUSABLE, 2],
    hookGlue: ['N Hook Glue', CONSUMABLE, 5, { MinimumQuantity: 4 }],
    hookSaw: ['N Hook Saw', REUSABLE, 2],
    hookLamp: ['N Hook Lamp', REUSABLE, 2],
    hookMeter: ['N Hook Meter', REUSABLE, 2],
    hookOff: ['N Hook Off', REUSABLE, 2],
};

export const N = {
    item: counter(lastOf(P.item) + 1)(Object.keys(ITEMS)),
    // The checkout records of the items that are out: checked in, marked lost, and the torch of the kit that comes back
    record: counter(lastOf(P.record) + 1)(['checkin', 'lost', 'returnTorch']),
    kitCheckout: counter(lastOf(W.kitCheckout) + 1)(['returnKit']),
    // The request ids of the "Scan several" lists
    scan: { three: 'contract-n-three', single: 'contract-n-single', hooks: 'contract-n-hooks' },
    // What the ntfy cases set (lib/modules.mjs, ntfyOn); the server is the receiver's address
    ntfy: { topic: 'contract-push', token: 'contract-push-token' },
    // The endpoint of the base seed, which is off: pointed at the receiver for one case
    seededHook: FIXTURES.webhook,
};

// seedNotifyWrites(db): adds the rows in one transaction and returns the number of items. Throws when a row does not
// get the id listed for it.
export function seedNotifyWrites(db) {
    const sql = (text, ...a) => db.prepare(text).run(...a);
    const add = (table, row) => Number(sql(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`,
        ...Object.values(row)).lastInsertRowid);
    const at = (want, table, row) => {
        const got = add(table, row);
        if (got !== want) throw new Error(`${table}: id ${got}, lib/notify-fixtures.mjs expects ${want}`);
        return got;
    };
    const admin = db.prepare('SELECT Id FROM Users WHERE Username = ?').get(USERS.admin.username);
    const { item: I, record: R, kitCheckout: K } = N;

    sql('BEGIN');
    for (const [name, [Name, ItemType, Quantity, more]] of Object.entries(ITEMS))
        at(I[name], 'InventoryItems', {
            Name, Quantity, Description: null, Location: ItemType === KIT ? null : 'Shelf A', LocationRequired: 0, SKU: null,
            MinimumQuantity: 0, CategoryId: FIXTURES.category.tools, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: T,
            UpdatedAt: T, CreatedByUserId: admin.Id, ItemType,
            ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
            ...(ItemType === KIT ? { AllowPartial: 0 } : {}),
            ...more,
        });
    add('KitComponents', { KitItemId: I.kit, ComponentItemId: I.kitGloves, Quantity: 2 });
    add('KitComponents', { KitItemId: I.kit, ComponentItemId: I.kitTorch, Quantity: 1 });
    add('KitComponents', { KitItemId: I.returnKit, ComponentItemId: I.returnTorch, Quantity: 1 });

    at(K.returnKit, 'KitCheckouts', {
        KitItemId: I.returnKit, CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, NeedsReconciliation: 0,
    });
    const record = (name, itemName, more = {}) => at(R[name], 'CheckoutRecords', {
        InventoryItemId: I[itemName], CheckedOutBy: 'Bob Builder', Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more,
    });
    record('checkin', 'checkin');
    record('lost', 'lost');
    record('returnTorch', 'returnTorch', { KitCheckoutId: K.returnKit });
    sql('COMMIT');
    return Object.keys(I).length;
}
