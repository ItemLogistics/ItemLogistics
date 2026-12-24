// The rows of the write area pages-data (#65 step 8, writes/pages-data.mjs): what the dashboard and the public page
// show, relative to the clock of the run, and hostile texts in every field those pages and the frame write out. They
// are added when the area starts (setUpPagesData) and removed when it ends, with the id counters of their tables put
// back, so no later area sees them; the run fails if anything but a sign-in's own rows is left (the rows without the
// sign-in rows, lib/db-rows.mjs, must equal those from before).
//
// The dashboard lists every low-stock item, every open and lost checkout and the newest 10 activity rows; the public
// page every public item by category. So the rows are:
//   - a checkout 3 days old and one 10 days old (the "> 7 days" row), one whose item row is gone ("Unknown"), one to a
//     client whose last name is only white space; that one has a number, a phone, an address and a date of birth
//   - what "To do today" has groups for: a piece in check for two days, a kit out for 9 days with two pieces, a consumable
//     that has expired and one that will soon, and maintenance that is over, of an item that is there and of one that is away for it
//   - two lost checkouts, with and without CheckedInAt, on fixed dates (UTC_TIMES)
//   - a kit of two components where one limits how many can be built, a kit with a per-kit quantity of 0, a
//     consumable at -3 inside a kit, a public kit, a public item without a category
//   - categories with an umlaut and in both cases: Äpfel, apple, Zubehör, Werkzeug, Zange (its items need a location)
//   - 12 activity rows from an hour after the start, one minute apart, and one on a fixed date in 2099 (UTC_TIMES),
//     so the newest 10 are always the 2099 row and the newest 9 of the 12, never the Login rows of a sign-in
// and the hostile texts of HOSTILE in a user (username and name), an item, a category (name and colour), a client and
// an activity row. The hostile cost currency (HOSTILE_CURRENCY) is set only for the cases that read it back in the
// frame (`setting` of hostile-frame and hostile-dashboard), so the other dashboards share the frame of phase A. The
// dates of UTC_TIMES are fixed, so the pages write them the same every run: the cases with times (lib/writes.mjs) keep
// them unmasked, one per format of the dates the pages write.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, diffRows, readRows } from './db-rows.mjs';
import { USERS } from './fixtures.mjs';

export const HOSTILE = {
    script: '<script>alert(1)</script>',
    attribute: '"><img src=x onerror=alert(2)>',
    single: "'><svg onload=alert(3)>",
    scriptEnd: '</script><script>alert(4)</script>',
    url: 'javascript:alert(5)',
    lineSeparator: 'a b',
    template: '{{7*7}}',
    entities: '&amp;&lt;',
    colour: 'red;background-image:url(https://example.invalid/x)',
};
// The cost currency of the cases with the hostile frame (writes/pages-data.mjs)
export const HOSTILE_CURRENCY = { 'module.cost.currency': HOSTILE.entities + HOSTILE.scriptEnd };
// The fixed dates: the dashboard's lost dates ("date"; the first has a fraction past the milliseconds, which is cut,
// and an afternoon time), an activity row at midnight ("datetime-short"; in the future, so always the newest), and the
// last sign-in of the user d-times in the morning ("datetime", the user list of Settings)
export const UTC_TIMES = ['2025-03-03 14:05:09.1239', '2025-11-30 21:07:00', '2099-07-04 00:00:00', '2025-07-04 09:30:00.5'];
// The user with the hostile names, signed in as identity d-hostile (lib/writes.mjs) with the seed's password
export const DATA_USERS = { 'd-hostile': HOSTILE.script };

const TABLES = ['ActivityLogs', 'Categories', 'CheckoutRecords', 'Clients', 'InventoryItems', 'KitCheckouts', 'KitComponents', 'Locations', 'MaintenanceSchedules', 'MaintenanceVisits', 'Users'];
const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;
const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const pad = n => String(n).padStart(2, '0');
const stamp = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
// The activity rows: an hour ahead of the clock, one minute apart (cases.test.mjs checks that they are dated after the run)
export const ACTIVITY = { count: 12, aheadMs: HOUR, stepMs: MINUTE };

function addRows(db, now) {
    const T = stamp(now);
    const ago = ms => stamp(new Date(now.getTime() - ms));
    const add = (table, row) => Number(db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row)
        .map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid);
    const admin = db.prepare('SELECT Id, PasswordHash FROM Users WHERE Username = ?').get(USERS.admin.username);
    const category = (Name, Color, LocationRequired = 0) => add('Categories', { Name, Color, LocationRequired });
    const item = (Name, ItemType, Quantity, more = {}) => add('InventoryItems', {
        Name, Quantity, Location: 'Shelf D', LocationRequired: 0, MinimumQuantity: 0, IsPublic: 0, IsMetadataMatched: 0,
        CreatedAt: T, UpdatedAt: T, CreatedByUserId: admin.Id, ItemType,
        ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
        ...(ItemType === KIT ? { AllowPartial: 0 } : {}),
        ...more,
    });
    const checkout = (InventoryItemId, CheckedOutAt, more = {}) => add('CheckoutRecords', {
        InventoryItemId, CheckedOutBy: 'Dana Data', Quantity: 1, CheckedOutAt, IsLost: 0, ...more,
    });

    const cats = Object.fromEntries([['apfel', 'Äpfel', '#c0392b'], ['apple', 'apple', '#27ae60'], ['zubehor', 'Zubehör', '#2980b9'],
        ['werkzeug', 'Werkzeug', '#8e44ad'], ['zange', 'Zange', '#f39c12', 1], ['hostile', HOSTILE.script, HOSTILE.colour]]
        .map(([key, ...values]) => [key, category(...values)]));
    const publicItem = (name, CategoryId, more = {}) => item(name, CONSUMABLE, 5, { CategoryId, IsPublic: 1, ...more });
    publicItem('D Apfelkorb', cats.apfel);
    publicItem('D apple crate', cats.apple);
    publicItem('D Zubehörbox', cats.zubehor);
    publicItem('D Werkzeugkiste', cats.werkzeug);
    publicItem('D Zange klein', cats.zange);
    publicItem('D Loose Item', null);

    const drill = item('D Drill', REUSABLE, 3, { CategoryId: cats.werkzeug, CheckedOutCount: 3 });
    const lantern = item('D Lantern', REUSABLE, 2, { CategoryId: cats.zubehor, LostCount: 2 });
    const client = add('Clients', {
        FirstName: 'Dora', LastName: '   ', Number: 'D-0001', Phone: '0555 1', Address: 'Hauptstraße 1', DateOfBirth: '1985-03-09', CreatedAt: T, UpdatedAt: T,
    });
    const hostileClient = add('Clients', {
        FirstName: HOSTILE.url, LastName: HOSTILE.lineSeparator, Number: `C-${HOSTILE.attribute}`, Phone: HOSTILE.single, Address: HOSTILE.scriptEnd,
        CreatedAt: T, UpdatedAt: T,
    });
    checkout(drill, ago(3 * DAY + HOUR));
    checkout(drill, ago(10 * DAY + HOUR));
    checkout(drill, ago(5 * DAY), { ClientId: client });
    const gone = Number(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'InventoryItems'").get().seq) + 1000;
    checkout(gone, ago(2 * DAY));
    const [lostReturned, lost, midnight, lastLogin] = UTC_TIMES;
    checkout(lantern, '2025-02-20 08:00:00', { IsLost: 1, CheckedInAt: lostReturned });
    checkout(lantern, lost, { IsLost: 1 });

    // Kits: the tent limits the camp kit to 1 (the stakes would give 3); the zero kit needs 0 of its part; the stove kit
    // holds fuel at -3; the camp kit is public (the public page shows 0 for a kit today)
    const camp = item('D Camp Kit', KIT, 0, { CategoryId: cats.zubehor, IsPublic: 1 });
    add('KitComponents', { KitItemId: camp, ComponentItemId: item('D Stakes', CONSUMABLE, 7), Quantity: 2 });
    add('KitComponents', { KitItemId: camp, ComponentItemId: item('D Tent', REUSABLE, 1), Quantity: 1 });
    const zero = item('D Zero Kit', KIT, 0);
    add('KitComponents', { KitItemId: zero, ComponentItemId: item('D Spare Part', CONSUMABLE, 4), Quantity: 0 });
    const stove = item('D Stove Kit', KIT, 0);
    add('KitComponents', { KitItemId: stove, ComponentItemId: item('D Fuel', CONSUMABLE, -3, { MinimumQuantity: 1 }), Quantity: 1 });

    // To do today, by the days of the seed's zone, which are what the page counts
    const day = days => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now.getTime() + days * DAY);
    const meter = item('D Meter', REUSABLE, 2, { CheckedOutCount: 1 }), lift = item('D Lift', REUSABLE, 1, { OutForMaintenanceCount: 1 });
    const held = checkout(meter, `${day(-2)} 11:00:00`, { CheckedOutBy: 'In check: D Returns' });
    db.prepare('INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, ?)').run(held, add('Locations', { Name: 'D Returns' }));
    for (const InventoryItemId of [meter, lift])
        add('MaintenanceSchedules', { InventoryItemId, LastMaintainedDate: day(-50), IntervalValue: 1, IntervalUnit: 1, UpdatedAt: T });
    add('MaintenanceVisits', { InventoryItemId: lift, Quantity: 1, OutForMaintenanceAt: ago(DAY) });
    item('D Salve', CONSUMABLE, 4, { ExpiryDate: day(-5), SKU: 'D-SALVE' });
    item('D Glue', CONSUMABLE, 1, { ExpiryDate: day(10) });
    const radio = item('D Radio', REUSABLE, 2, { CheckedOutCount: 2 }), radios = item('D Radio Kit', KIT, 0);
    add('KitComponents', { KitItemId: radios, ComponentItemId: radio, Quantity: 2 });
    const KitCheckoutId = add('KitCheckouts', {
        KitItemId: radios, CheckedOutBy: 'Dana Data', Quantity: 1, CheckedOutAt: ago(9 * DAY + HOUR), IsLost: 0, JobNumber: 'D-7', NeedsReconciliation: 0,
    });
    checkout(radio, ago(9 * DAY + HOUR), { Quantity: 2, KitCheckoutId, JobNumber: 'D-7', Notes: 'D for the fair' });

    // The hostile rows: an item that is public, low on stock and checked out to the hostile client, in the hostile
    // category; a user (an admin, so the frame shows every menu) with hostile names
    const hostileItem = item(HOSTILE.scriptEnd, REUSABLE, 1,
        { CategoryId: cats.hostile, IsPublic: 1, MinimumQuantity: 5, CheckedOutCount: 1, Location: HOSTILE.attribute });
    checkout(hostileItem, ago(DAY), { ClientId: hostileClient, CheckedOutBy: HOSTILE.single });
    const hostileUser = add('Users', {
        Username: HOSTILE.script, FirstName: HOSTILE.attribute, LastName: HOSTILE.single, Email: null,
        PasswordHash: admin.PasswordHash, Role: USERS.admin.role, IsActive: 1, CreatedAt: T,
    });
    add('Users', {
        Username: 'd-times', FirstName: 'Dana', LastName: 'Times', Email: null, PasswordHash: admin.PasswordHash,
        Role: USERS.viewer.role, IsActive: 1, CreatedAt: T, LastLoginAt: lastLogin,
    });
    add('ActivityLogs', {
        UserId: admin.Id, Username: USERS.admin.username, Action: 'Update', EntityType: 'InventoryItem', EntityId: drill,
        Details: 'D activity at a fixed time', Timestamp: midnight,
    });

    // The last five of the 12 (the newest of them, all shown) by the hostile user, with hostile details
    const details = [HOSTILE.template, HOSTILE.entities, HOSTILE.lineSeparator, HOSTILE.scriptEnd, HOSTILE.url];
    for (let i = 0; i < ACTIVITY.count; i++) {
        const hostile = details[i - (ACTIVITY.count - details.length)];
        add('ActivityLogs', {
            UserId: hostile ? hostileUser : admin.Id, Username: hostile ? HOSTILE.script : USERS.admin.username, Action: 'Update',
            EntityType: 'InventoryItem', EntityId: drill, Details: hostile ?? `D activity ${i + 1}`,
            Timestamp: stamp(new Date(now.getTime() + ACTIVITY.aheadMs + i * ACTIVITY.stepMs)),
        });
    }
}

// markTables(db): per table, its highest Id and its sqlite_sequence counter (undefined when it has none yet).
export const markTables = (db, tables = TABLES) => Object.fromEntries(tables.map(t => [t, {
    top: db.prepare(`SELECT coalesce(max(Id), 0) AS id FROM ${t}`).get().id,
    seq: db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(t)?.seq,
}]));

// removeRows(db, marks): deletes the rows above the marks (and the sessions of the users above them) and puts each
// counter back: to its value, or away when the table had none, as the inserts made one.
export function removeRows(db, marks) {
    db.prepare('DELETE FROM Sessions WHERE UserId > ?').run(marks.Users.top);
    for (const t of ['KitComponents', 'CheckoutRecords', 'KitCheckouts', 'MaintenanceVisits', 'MaintenanceSchedules', 'ActivityLogs', 'InventoryItems', 'Locations', 'Clients',
        'Categories', 'Users']) {
        db.prepare(`DELETE FROM ${t} WHERE Id > ?`).run(marks[t].top);
        if (marks[t].seq !== undefined) db.prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?').run(marks[t].seq, t);
        else db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(t);
    }
}

// setUpPagesData({ dataDir }): adds the rows; returns the function that removes them again and puts the id counters
// back, and throws when anything else is left.
export function setUpPagesData({ dataDir }) {
    const file = dbFile(dataDir);
    const before = readRows(file);
    const open = () => new DatabaseSync(file, { timeout: 5000 });
    const db = open();
    let marks;
    try {
        db.prepare('BEGIN IMMEDIATE').run();
        marks = markTables(db);
        addRows(db, new Date());
        db.prepare('COMMIT').run();
    } catch (error) {
        if (db.isTransaction) db.prepare('ROLLBACK').run();
        throw error;
    } finally {
        db.close();
    }
    return function tearDown() {
        const db = open();
        try {
            db.prepare('BEGIN IMMEDIATE').run();
            removeRows(db, marks);
            db.prepare('COMMIT').run();
        } catch (error) {
            if (db.isTransaction) db.prepare('ROLLBACK').run();
            throw error;
        } finally {
            db.close();
        }
        const after = readRows(file);
        const left = diffRows(before, after);
        const counters = Object.keys({ ...before.sequence, ...after.sequence })
            .filter(t => t !== 'Notifications' && before.sequence[t] !== after.sequence[t]);
        if (Object.keys(left).length || counters.length)
            throw new Error(`pages-data left rows behind: ${JSON.stringify(left).slice(0, 500)} ${counters.join(', ')}`);
    };
}
