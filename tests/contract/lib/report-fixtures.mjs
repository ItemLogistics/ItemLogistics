// The rows of the write areas reports-data, reports-csv and reports-zones (#65 step 9): what the Reports page, its CSV
// downloads and the client's history can show. reportRows() is the one list of them, a pure function of the clock, so
// that a test outside of this harness can rebuild the files from the same rows; setUpReports() adds them when an area
// starts and returns the function that removes them, puts the id counters back and fails when anything else is left.
//
// Dates are of two kinds:
//   - fixed, in 2025 (the twelve expired items, one per month, the only rows of 2025) and in 2026 before November: what is
//     read through a period; every row of the activity log has a time of its own. Three rows of the log are of 2099: a
//     period without an end shows them alone, not the sign-ins of the run
//   - relative to the run, so that a row stays overdue, due or in the last 30 days: dates without a time count from
//     today in the site's zone (siteToday), the days out from this moment
// The job numbers are chosen so that none is part of another one, as the job filter finds a text anywhere: Q-77 (also
// spelled q-77: one job of two clients, with the cells a spreadsheet could take for a formula, CSV_CELLS, in the
// borrower), Q-81 (a kit of used items only, of which nothing or less than nothing was used), Q-82 (a checkout and a use
// of an item that is gone, as an old release could leave them), Q-90 (still out), Q-95 (one
// piece lost, two written off) and the hostile Q-66.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, diffRows, readRows } from './db-rows.mjs';
import { HOSTILE } from './data-fixtures.mjs';
import { USERS } from './fixtures.mjs';
import { W } from './write-fixtures.mjs';

const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;
const DAYS = 0; // IntervalUnit
const HOUR = 3600e3, DAY = 24 * HOUR;

// Texts a CSV file must quote, guard against a spreadsheet's formulas, or leave alone
export const CSV_CELLS = ['=1+1', '+x', '-x', '@x', '\tx', '-5', '+5', '\t5', '\r5', '\n5', '-12345678901234567890',
    '12345678901234567890', '\rx', '\nx', '＝x', 'a;b', 'a,b', 'a"b', 'a\nb', 'a\rb'];
// The signs a query is escaped for
export const URL_SIGNS = "'!$()*,;@ x";
export const JOB = { spreadsheet: 'Q-77', spreadsheetLower: 'q-77', unused: 'Q-81', gone: 'Q-82', out: 'Q-90', lost: 'Q-95',
    hostile: `Q-66 ${HOSTILE.attribute} ${URL_SIGNS}` };
// The days from today on which the relative items expire
export const EXPIRES_IN = [-10, 0, 1, 3, 7, 8, 20, 30, 31, 80, 90, 91];

// siteToday(now, zone): the calendar day in the site's zone as "2026-12-22": the day the server calls today. For an hour
// or two before UTC midnight it is already tomorrow in Berlin.
export const siteToday = (now = new Date(), zone = 'Europe/Berlin') =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// dayEndsWithin(ms, now): whether the site's day changes in that time
export const dayEndsWithin = (ms, now = new Date()) => siteToday(now) !== siteToday(new Date(now.getTime() + ms));

// addDays('2026-12-22', 10), addMonths('2026-03-31', -1): the date as a text; a day the month does not have is its last.
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export function addMonths(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
const stamp = date => date.toISOString().slice(0, 19).replace('T', ' ');

// The first id each table gives the rows: right after those of the seeds (seed-contract.mjs). The pages show the ids of
// items, clients, kit checkouts and locations, so setUpReports checks that every row gets the one reportRows says.
const FIRST = { Locations: 8, Clients: 5, Vendors: 23, Categories: 12, InventoryItems: 175, KitCheckouts: 8 };
export const TABLES = ['Locations', 'Clients', 'Vendors', 'Categories', 'InventoryItems', 'KitComponents', 'KitCheckouts',
    'KitConsumableAllocations', 'CheckoutRecords', 'StockMovements', 'ActivityLogs', 'MaintenanceSchedules', 'MaintenanceVisits'];
// An item no database of a run has
const GONE_ITEM = 900001;

// reportRows({ now, adminId }): { rows: { table: [row] }, ids: { item, client, kitCheckout } }, the rows in the order they
// are added, those of FIRST with their Id; ids names them for the paths of the cases.
export function reportRows({ now = new Date(), adminId = 1 } = {}) {
    const today = siteToday(now), T = '2026-02-01 08:00:00';
    const ago = ms => stamp(new Date(now.getTime() - ms));
    const rows = Object.fromEntries(TABLES.map(t => [t, []]));
    const ids = { item: {}, client: {}, kitCheckout: {}, location: {} };
    const add = (table, row) => {
        const list = rows[table];
        const Id = FIRST[table] === undefined ? undefined : FIRST[table] + list.length;
        list.push(Id === undefined ? row : { Id, ...row });
        return Id;
    };
    const item = (key, Name, ItemType, Quantity, more = {}) => (ids.item[key] = add('InventoryItems', {
        Name, Quantity, Location: 'Shelf A', LocationRequired: 0, MinimumQuantity: 0, IsPublic: 0, IsMetadataMatched: 0,
        CreatedAt: T, UpdatedAt: T, CreatedByUserId: adminId, ItemType,
        ...(ItemType === REUSABLE ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}),
        ...(ItemType === KIT ? { AllowPartial: 0 } : {}),
        ...more,
    }));
    const checkout = (InventoryItemId, CheckedOutBy, CheckedOutAt, more = {}) =>
        add('CheckoutRecords', { InventoryItemId, CheckedOutBy, Quantity: 1, CheckedOutAt, IsLost: 0, ...more });
    const move = (InventoryItemId, ChangeType, Quantity, Timestamp, more = {}) =>
        add('StockMovements', { InventoryItemId, ChangeType, Quantity, Timestamp, UserId: adminId, Username: USERS.admin.username, ...more });

    // Places in both cases and with umlauts: the filter of the inventory report, its rows and the barcodes sort them
    const places = ['Äpfel', 'apple', 'Apple', 'Zange', 'Straße', 'Strasse', 'zubehör'];
    for (const Name of [...places, HOSTILE.attribute]) ids.location[Name] = add('Locations', { Name });
    for (const [key, FirstName, LastName] of [['mueller', 'Müller', null], ['muller', 'muller', null], ['zoe', 'Zoe', null],
        ['history', 'Rhea', 'Report'], ['hostile', HOSTILE.script, URL_SIGNS]])
        ids.client[key] = add('Clients', { FirstName, LastName, ...(key === 'history' ? { Number: 'Q-C-1' } : {}), CreatedAt: T, UpdatedAt: T });
    const { mueller, muller, zoe, history, hostile } = ids.client;
    const vendor = add('Vendors', { Name: 'R Service & Söhne', CreatedAt: T, UpdatedAt: T });
    const category = add('Categories', { Name: 'R Zubehör', LocationRequired: 0 });

    // Expiry: one item per month of 2025, then the days of EXPIRES_IN; each has one of CSV_CELLS as its description,
    // which only the inventory file shows
    const dated = [
        ...Array.from({ length: 12 }, (_, i) => [`batch${i + 1}`, `R Batch ${String(i + 1).padStart(2, '0')}`, `2025-${String(i + 1).padStart(2, '0')}-${String(2 * i + 3).padStart(2, '0')}`]),
        ...EXPIRES_IN.map(n => [`expires${n}`, `R Shelf life ${n}`, addDays(today, n)]),
    ];
    dated.forEach(([key, name, ExpiryDate], i) => item(key, name, CONSUMABLE, 4 + (i % 3), {
        ExpiryDate, SKU: `R-EXP-${String(i + 1).padStart(2, '0')}`, Location: places[i % places.length], CategoryId: category,
        Description: CSV_CELLS[i] ?? null, MinimumQuantity: i % 4 === 0 ? 5 : 0,
    }));

    // Items to check out and to use; without a place, without a SKU and with one of spaces
    const drill = item('drill', 'R Drill', REUSABLE, 9, { SKU: 'R-DRILL', CheckedOutCount: 3 });
    const lamp = item('lamp', 'R Lamp', REUSABLE, 6, { SKU: '   ', Location: null, LostCount: 2, ScanWarning: 'Check the cable' });
    const paint = item('paint', 'R Paint', CONSUMABLE, 20, { Location: 'zubehör' });
    const tape = item('tape', 'R Tape', CONSUMABLE, 30, { SKU: 'R-TAPE', Location: 'Äpfel' });
    const odd = item('hostile', HOSTILE.scriptEnd, REUSABLE, 4, { SKU: HOSTILE.single, Location: HOSTILE.attribute, CheckedOutCount: 1, LostCount: 1 });

    // Kits: one member limits the field kit (3 batteries of the 4 it needs), the zero kit has no quantity per kit for
    // either member, the minus kit has a member below zero
    const kit = (key, name, members, more = {}) => {
        const KitItemId = item(key, name, KIT, 1, more);
        for (const [ComponentItemId, Quantity] of members) add('KitComponents', { KitItemId, ComponentItemId, Quantity });
        return KitItemId;
    };
    const battery = item('battery', 'R Battery', CONSUMABLE, 3);
    const torch = item('torch', 'R Torch', REUSABLE, 5, { CheckedOutCount: 1 });
    const field = kit('fieldKit', 'R Field Kit', [[torch, 1], [battery, 4]], { SKU: 'R-KIT-FIELD' });
    kit('zeroKit', 'R Zero Kit', [[item('zeroSpare', 'R Zero Spare', CONSUMABLE, 2), 0], [item('zeroFuel', 'R Zero Fuel', CONSUMABLE, -3), 0]]);
    kit('minusKit', 'R Minus Kit', [[item('minusFuel', 'R Minus Fuel', CONSUMABLE, -3), 1]], { Location: 'Zange' });
    const foil = item('foil', 'R Foil', CONSUMABLE, 12), cloth = item('cloth', 'R Cloth', CONSUMABLE, 12);
    const wrap = kit('wrapKit', 'R Wrap Kit', [[foil, 1], [cloth, 1]]);
    // The hostile texts of a kit that lacks a hostile item, which also expires
    const oddUsed = item('hostileUsed', HOSTILE.attribute, CONSUMABLE, 3, {
        SKU: HOSTILE.script, Location: HOSTILE.single, ExpiryDate: addDays(today, 45),
    });
    const oddKit = kit('hostileKit', HOSTILE.script, [[odd, 1], [oddUsed, 5]], { SKU: HOSTILE.attribute, Location: HOSTILE.scriptEnd });

    // Still out: three days, four days, ten days (overdue) on a job, and the hostile one
    checkout(drill, 'Rita Report', ago(3 * DAY + HOUR), { ClientId: zoe });
    checkout(torch, 'Rhea Report', ago(4 * DAY + HOUR), { ClientId: history });
    checkout(drill, 'Müller', ago(10 * DAY + HOUR), { ClientId: mueller, JobNumber: JOB.out, Quantity: 2 });
    checkout(odd, HOSTILE.single, ago(2 * DAY + HOUR), { ClientId: hostile, JobNumber: JOB.hostile, Notes: HOSTILE.template });
    // Back within the last 30 days, and longer ago
    checkout(drill, 'muller', ago(9 * DAY), { ClientId: muller, CheckedInAt: ago(5 * DAY) });
    checkout(drill, 'muller', ago(60 * DAY), { ClientId: muller, CheckedInAt: ago(40 * DAY) });

    // The spreadsheet job, spelled in two ways, for two clients
    CSV_CELLS.forEach((CheckedOutBy, i) => checkout(i % 2 ? drill : torch, CheckedOutBy, `2026-04-${String(i + 1).padStart(2, '0')} 08:00:00`, {
        CheckedInAt: `2026-05-${String(i + 1).padStart(2, '0')} 09:30:00`, ClientId: i % 4 === 3 ? zoe : history,
        JobNumber: i % 3 ? JOB.spreadsheet : JOB.spreadsheetLower, Notes: i % 5 ? null : CheckedOutBy,
    }));
    move(paint, 'Consume', 7, '2026-04-03 10:00:00', { JobNumber: JOB.spreadsheet, ClientId: history, UsedBy: 'Rhea Report' });
    move(paint, 'Restock', 2, '2026-04-04 10:00:00', { JobNumber: JOB.spreadsheetLower, ClientId: history, UsedBy: 'Rhea Report' });
    move(paint, 'Consume', 4, '2026-04-05 10:00:00', { JobNumber: JOB.spreadsheet, ClientId: zoe, UsedBy: 'Zoe' });
    move(tape, 'Consume', 3, '2026-04-06 10:00:00', { JobNumber: JOB.spreadsheetLower });
    // Used without a job
    move(tape, 'Consume', 5, '2026-04-07 10:00:00', { ClientId: history, UsedBy: 'Rhea Report', Notes: HOSTILE.lineSeparator });

    // A kit of the history client: one torch came back, of six batteries one did; it waits for its count
    const site = ids.kitCheckout.site = add('KitCheckouts', {
        KitItemId: field, CheckedOutBy: 'Rhea Report', Quantity: 1, CheckedOutAt: '2026-06-01 08:00:00', CheckedInAt: '2026-06-03 16:00:00',
        IsLost: 0, ClientId: history, NeedsReconciliation: 1,
    });
    checkout(torch, 'Rhea Report', '2026-06-01 08:00:00', { CheckedInAt: '2026-06-03 16:00:00', ClientId: history, KitCheckoutId: site });
    add('KitConsumableAllocations', { KitCheckoutId: site, ConsumableItemId: battery, AllocatedQuantity: 6, UsedQuantity: 6 });
    move(battery, 'Consume', 6, '2026-06-01 08:00:00', { ClientId: history, UsedBy: 'Rhea Report', KitCheckoutId: site });
    move(battery, 'Restock', 1, '2026-06-03 16:00:00', { ClientId: history, UsedBy: 'Rhea Report', KitCheckoutId: site });

    // A kit of used items only that came back whole, one cloth line below zero: no checkout, nothing used
    const back = ids.kitCheckout.unused = add('KitCheckouts', {
        KitItemId: wrap, CheckedOutBy: 'Zoe', Quantity: 1, CheckedOutAt: '2026-07-01 08:00:00', CheckedInAt: '2026-07-02 08:00:00',
        IsLost: 0, ClientId: zoe, JobNumber: JOB.unused, NeedsReconciliation: 0, ReconciledAt: '2026-07-02 08:00:00',
    });
    const unused = { JobNumber: JOB.unused, ClientId: zoe, UsedBy: 'Zoe', KitCheckoutId: back };
    move(foil, 'Consume', 3, '2026-07-01 08:00:00', unused);
    move(foil, 'Restock', 3, '2026-07-02 08:00:00', unused);
    move(cloth, 'Consume', 1, '2026-07-01 08:00:01', unused);
    move(cloth, 'Restock', 3, '2026-07-02 08:00:01', unused);

    // An item that is gone: its checkout and its use stay
    checkout(GONE_ITEM, 'Zoe', '2026-07-10 08:00:00', { CheckedInAt: '2026-07-12 10:15:00', ClientId: zoe, JobNumber: JOB.gone });
    move(GONE_ITEM, 'Consume', 2, '2026-07-11 08:00:00', { JobNumber: JOB.gone, ClientId: zoe, UsedBy: 'Zoe' });

    // The hostile kit, which waits for its count
    const oddSite = ids.kitCheckout.hostile = add('KitCheckouts', {
        KitItemId: oddKit, CheckedOutBy: HOSTILE.single, Quantity: 1, CheckedOutAt: '2026-06-05 08:00:00', CheckedInAt: '2026-06-06 16:00:00',
        IsLost: 0, ClientId: hostile, NeedsReconciliation: 1,
    });
    add('KitConsumableAllocations', { KitCheckoutId: oddSite, ConsumableItemId: oddUsed, AllocatedQuantity: 5, UsedQuantity: 5 });

    // Lost, with and without a day of its own; the hostile texts lost and written off, the note of the second one shown on
    // the page; written off around both clock changes in Berlin
    checkout(lamp, 'Rita Report', '2026-08-01 08:00:00', {
        IsLost: 1, CheckedInAt: '2026-08-03 14:05:09.1239', Notes: 'R lost\nin the lake', JobNumber: JOB.lost,
    });
    checkout(lamp, '\rx', '2026-08-02 08:00:00', { IsLost: 1, ClientId: history });
    const oddLost = { IsLost: 1, ClientId: hostile, Notes: `${HOSTILE.attribute}\n${HOSTILE.scriptEnd}` };
    checkout(odd, HOSTILE.single, '2026-08-04 08:00:00', { ...oddLost, CheckedInAt: '2026-08-05 08:00:00' });
    checkout(odd, HOSTILE.single, '2026-08-06 08:00:00', {
        ...oddLost, CheckedInAt: '2026-08-07 08:00:00', WrittenOffAt: '2026-08-08 08:00:00', WrittenOffBy: HOSTILE.script,
    });
    for (const [day, at] of [['0328', '2026-03-28 22:59:00'], ['0329', '2026-03-29 21:59:00'], ['0330', '2026-03-30 10:00:00'],
        ['1024', '2026-10-24 21:59:00'], ['1025', '2026-10-25 22:59:00'], ['1026', '2026-10-26 10:00:00']])
        checkout(lamp, `R write-off ${day}`, '2026-03-01 08:00:00', {
            IsLost: 1, CheckedInAt: '2026-03-02 08:00:00', WrittenOffAt: at, WrittenOffBy: USERS.admin.username, Quantity: day === '0329' ? 2 : 1,
            ...(day === '0329' ? { JobNumber: JOB.lost } : {}),
            ...(day === '1025' ? { ClientId: history, Notes: '\nx' } : {}),
        });

    // The activity log: half an hour before (late) and after (early) midnight in Berlin around both clock changes and on a
    // day in June, two days to come, and a day with actions whose German names sort in another order
    const log = (Action, Details, Timestamp) => add('ActivityLogs', {
        UserId: adminId, Username: USERS.admin.username, Action, EntityType: 'InventoryItem', EntityId: drill, Details, Timestamp,
    });
    for (const [name, at] of [['0328 late', '2026-03-28 22:30:00'], ['0329 early', '2026-03-28 23:30:00'], ['0329 late', '2026-03-29 21:30:00'],
        ['0330 early', '2026-03-29 22:30:00'], ['0609 late', '2026-06-09 21:30:00'], ['0610 early', '2026-06-09 22:30:00'],
        ['0610 late', '2026-06-10 21:30:00'], ['0611 early', '2026-06-10 22:30:00'], ['1024 late', '2026-10-24 21:30:00'],
        ['1025 early', '2026-10-24 22:30:00'], ['1025 late', '2026-10-25 22:30:00'], ['1026 early', '2026-10-25 23:30:00']])
        log('Updated', `R change of ${name}`, at);
    ['2099-06-01 10:00:00', '2099-06-01 11:00:00', '2099-06-02 10:00:00']
        .forEach((at, i) => log('Updated', `R change to come ${i + 1}`, at));
    ['CheckOut', 'CheckIn', 'Consume', 'Created', 'Deleted', 'Found', 'Lost', 'Restock', 'Updated', 'WriteOff']
        .forEach((action, i) => log(action, [`R ${action}`, HOSTILE.scriptEnd, HOSTILE.entities][i % 3], `2026-06-15 1${i}:00:00`));

    // Maintenance: overdue, due in five days, away at the vendor, planned but never done
    const plan = (InventoryItemId, LastMaintainedDate) =>
        add('MaintenanceSchedules', { InventoryItemId, LastMaintainedDate, IntervalValue: 30, IntervalUnit: DAYS, UpdatedAt: T });
    plan(drill, addDays(today, -40));
    plan(torch, addDays(today, -25));
    plan(lamp, null);
    add('MaintenanceVisits', { InventoryItemId: odd, Quantity: 1, VendorId: vendor, OutForMaintenanceAt: '2026-09-01 08:00:00' });
    return { rows, ids };
}

// The ids of the rows, for the paths of the cases
export const { ids: R } = reportRows({ now: new Date(0) });

// movePump(db, today): moves the last maintenance of the seed's pump to twelve months and twenty days before today, so that
// it is overdue by twenty days on every day of a run (the seed's date would pass from due to overdue); returns its old date.
function movePump(db, today) {
    const pump = db.prepare('SELECT LastMaintainedDate AS day FROM MaintenanceSchedules WHERE InventoryItemId = ?').get(W.item.pump);
    if (!pump) throw new Error('reports: the seed has no maintenance schedule of the pump');
    setPump(db, addMonths(addDays(today, -20), -12));
    return pump.day;
}
const setPump = (db, day) => db.prepare('UPDATE MaintenanceSchedules SET LastMaintainedDate = ? WHERE InventoryItemId = ?').run(day, W.item.pump);

// checkDatabase(db, rows): the reports need the count of a kit's used items switched on, and no job number of the rows
// may be found by the job filter for another one, here or in the seed.
export function checkDatabase(db, rows) {
    const setting = db.prepare("SELECT Value FROM AppSettings WHERE Key = 'module.kits.reconcile'").get()?.Value;
    if (setting !== 'true') throw new Error(`reports: module.kits.reconcile is ${setting}, not true`);
    const seeded = db.prepare(`SELECT JobNumber AS job FROM CheckoutRecords UNION SELECT JobNumber FROM StockMovements
        UNION SELECT JobNumber FROM KitCheckouts`).all().map(r => r.job).filter(Boolean);
    const clash = jobClash([...rows.CheckoutRecords, ...rows.StockMovements, ...rows.KitCheckouts].map(r => r.JobNumber).filter(Boolean), seeded);
    if (clash) throw new Error(`reports: the job filter finds ${clash.join(' and ')} together`);
}

// jobClash(own, seeded): two different job numbers of which one is part of the other, ignoring case, at least one of them
// in own; null when there are none.
export function jobClash(own, seeded = []) {
    const fold = list => [...new Set(list.map(s => s.toLowerCase()))];
    for (const a of fold(own)) for (const b of fold([...own, ...seeded])) if (a !== b && (a.includes(b) || b.includes(a))) return [a, b];
    return null;
}

const mark = (db, table) => ({
    top: db.prepare(`SELECT coalesce(max(Id), 0) AS id FROM ${table}`).get().id,
    seq: db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table)?.seq,
});

// inWrite(file, work): work(db) in one write transaction, without foreign keys, as a row of an item that is gone needs.
export function inWrite(file, work) {
    const db = new DatabaseSync(file, { timeout: 5000, enableForeignKeyConstraints: false });
    try {
        db.prepare('BEGIN IMMEDIATE').run();
        const result = work(db);
        db.prepare('COMMIT').run();
        return result;
    } catch (error) {
        if (db.isTransaction) db.prepare('ROLLBACK').run();
        throw error;
    } finally {
        db.close();
    }
}

// addRows(db, rows): adds the rows of reportRows (or more of the same form) and returns the marks to remove them by.
export function addRows(db, rows) {
    const marks = {};
    for (const [table, list] of Object.entries(rows)) {
        marks[table] = mark(db, table);
        for (const { Id, ...row } of list) {
            const columns = Object.keys(row);
            const got = Number(db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`)
                .run(...Object.values(row)).lastInsertRowid);
            if (Id !== undefined && got !== Id) throw new Error(`${table}: id ${got}, lib/report-fixtures.mjs expects ${Id}`);
        }
    }
    return marks;
}

// setUpReports({ dataDir }, { more, restore }): adds the rows, and more ({ table: [row] }) after them; returns the
// function that removes them. restore(db) runs in the same transaction as the removal (reports-zones puts the row of the
// zone back).
export function setUpReports({ dataDir }, { more = {}, restore = () => {} } = {}) {
    const file = dbFile(dataDir);
    const was = readRows(file);
    let marks, pump;
    inWrite(file, db => {
        const { rows } = reportRows({ adminId: db.prepare('SELECT Id FROM Users WHERE Username = ?').get(USERS.admin.username).Id });
        for (const [table, list] of Object.entries(more)) rows[table].push(...list);
        checkDatabase(db, rows);
        marks = addRows(db, rows);
        pump = movePump(db, siteToday());
    });
    return function tearDown() {
        inWrite(file, db => {
            for (const table of [...TABLES].reverse()) {
                db.prepare(`DELETE FROM ${table} WHERE Id > ?`).run(marks[table].top);
                if (marks[table].seq !== undefined) db.prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?').run(marks[table].seq, table);
                else db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table);
            }
            setPump(db, pump);
            restore(db);
        });
        const now = readRows(file);
        const left = diffRows(was, now);
        const counters = Object.keys({ ...was.sequence, ...now.sequence }).filter(t => t !== 'Notifications' && was.sequence[t] !== now.sequence[t]);
        if (Object.keys(left).length || counters.length)
            throw new Error(`the reports left rows behind: ${JSON.stringify(left).slice(0, 500)} ${counters.join(', ')}`);
    };
}
