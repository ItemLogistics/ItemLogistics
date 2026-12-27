// race-http.mjs: the bookings of the app over HTTP against the writes of a second process (#65 step 10a), run by race.mjs. That
//   process is this one: it writes with the server's own functions on a connection of its own (secondProcess).
// round: BOOKINGS checkouts of one reusable item through POST /api/inventory/checkout (10 at a time), while two more
//   write the same item SAVES times each: the second process shows and hides it on the public page (stock/item-fields.ts), and
//   the app edits it (POST /api/inventory/edit, step 10i), each time with another minimum. A save that read before a checkout
//   or an edit and wrote after it would lose it. Wanted: a record per checkout, CheckedOutCount up by exactly as many, one
//   checkout push and one item.checkout webhook each, the last minimum and the last state of the public page in place, every
//   answer within 10 s. All the while the item's category and a tag change (step 11), in turn through the Settings page and by
//   the second process. Wanted: a row in the activity log for each change, and the last one in place. With UNSAFE=1 a save that
//   reads outside the lock takes the place of the second process's, so the check must find lost checkouts (to see that it can).
// scans (step 10c): LISTS lists of "Scan several" to a person (POST /api/scan/move), each sent twice at the same time, as a page
//   does that got no answer, every third one also asked about (GET, which discards a list that is not booked), and every
//   fourth brought back by another list, beside the same saves and edits of the item. Wanted: both copies and the question agree, a
//   list is booked once or never, and the counter, the records and the messages count each list once.
// pieces (#10): 10 people check out the same piece with a serial number at the same time, while others lie on the shelf. Wanted: one is
//   answered 200, the others 400 with its name; one record, one push and one webhook. Then it comes back, sent twice: once 200.
// parts (#11): 10 people install the same piece in one machine at the same time, 10 more another piece in one of two machines, each
//   of them as it lay on the shelf, and two machines go into each other. Wanted: one is answered 200 each time, the others 400
//   with the reason; one open record of each piece, one of the two machines is in the other, and one push and one webhook for each 200.
// restore (SQLite only): a backup is downloaded, then checkouts go on, 10 at a time, while it is restored through the Settings page
//   (the server holds its own writes back, server/src/restore/run.ts). Every checkout carries a note of its own. Wanted: each one answered 200 is in <db>.bak or in the live file, none answered otherwise is in either,
//   those answered before the restore began are all in <db>.bak, and the counters of both files match their open records.
import { dirname } from 'node:path';
import { appAt, openAppDb } from '../contract/lib/app-db.mjs';
import { afToken, send } from '../contract/lib/http.mjs';
import { signIn } from '../contract/lib/identities.mjs';
import { LIMIT_MS, WAIT_MS, again, clock } from './standstill.mjs';
import { dbAccess } from '../../server/src/lib/db-access.ts';
import { isBusy } from '../../server/src/signin/store.ts';
import { bookStock } from '../../server/src/stock/change.ts';
import { setItemCategory, setItemPublic, setItemTag } from '../../server/src/stock/item-fields.ts';

export const DRILL = 'Shared drill race', PIECE = 'Shared piece race', SERIAL = 'RACE-1';
const CATEGORIES = ['Race one', 'Race two'], TAG = 'race';
const START = 100_000, AT_ONCE = 10, SAVES = 30, CHANGES = 10, LISTS = 40, SCAN_SAVES = 20, PACE_MS = 15;
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const open = file => openAppDb(file, { readOnly: true });
export const slowest = list => Math.max(0, ...list.map(r => r.ms)).toFixed(0);

// The reusable item, added by race.mjs seed
export function seedDrill(db, now, userId) {
    db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched,
        CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
        VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?, 1, 0, 0, 0)`).run(DRILL, START, now, now, userId);
    const piece = db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched,
        CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
        VALUES (?, 20, 0, 0, 0, 0, ?, ?, ?, 1, 0, 0, 0)`).run(PIECE, now, now, userId).lastInsertRowid;
    db.prepare('INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (?, ?, ?, ?)').run(piece, SERIAL, SERIAL, now);
    for (const name of CATEGORIES) db.prepare('INSERT INTO Categories (Name, LocationRequired) VALUES (?, 0)').run(name);
    db.prepare('INSERT INTO Tags (Name) VALUES (?)').run(TAG);
    // Parts go into machines only while their module is on (#11)
    db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.machines.enabled', 'true', ?) ON CONFLICT (Key) DO UPDATE SET Value = 'true'").run(now);
}

// A signed-in browser: post(path, { json | form | files }) with the antiforgery token of its sign-in
export async function browser(baseUrl, { username, password }) {
    const jar = await signIn(baseUrl, username, password);
    const visitor = { jar, token: null };
    visitor.renew = async () => { visitor.token = afToken((await send(baseUrl, { path: '/', jar })).text); };
    visitor.get = path => visitor.post(path, { method: 'GET' });
    visitor.post = async (path, body) => {
        const answer = await again(async () => {
            const res = await send(baseUrl, { method: 'POST', path, jar, headers: { RequestVerificationToken: visitor.token ?? '' }, ...body });
            return { status: res.status, text: res.text, location: res.headers.get('location') };
        });
        return { ...answer, at: performance.now() };
    };
    await visitor.renew();
    return visitor;
}
const checkOut = (visitor, itemId, notes) =>
    visitor.post('/api/inventory/checkout', { json: { itemId, checkedOutBy: 'Race', quantity: 1, notes } });

// The second process: books with the server's functions, body(change), on a connection of its own; answers like the page
export function secondProcess(file) {
    const access = dbAccess(appAt(file), null, dirname(file)), text = (sentence, ...values) => sentence.replace(/\{(\d)\}/g, (_, i) => String(values[i]));
    const save = async body => {
        try {
            await bookStock(access, { id: null, username: 'race', origin: 'server' }, text, Date.now, body, { request: null });
            return { status: 200, text: '{"success":true}' };
        } catch (e) { return { status: 0, text: e.message, busy: isBusy(e) }; }
    };
    return async body => ({ ...await again(() => save(body), r => r.busy), at: performance.now() });
}
// It shows the item on the public page or hides it, then rests PACE_MS; the app edits it with another minimum. The rest is for
// this process, which is also the receiver of the webhooks and pushes: a save never lets the event loop go on unless the
// lock was busy, so saves without a rest keep the receiver from answering. A send that gets no answer in time (run.sh) goes out
// again with the same key, as it should: one delivery too many here.
export const saveItem = async (book, itemId, shown) => {
    const saved = await book(change => setItemPublic(change, itemId, !!shown));
    await sleep(PACE_MS);
    return saved;
};
const editItem = (visitor, itemId, minimum) =>
    visitor.post('/api/inventory/edit', { json: { id: itemId, name: DRILL, quantity: START, openingQuantity: START, minimumQuantity: minimum } });
// How many deliveries came again with the key of an earlier one (a send that got no answer); any other surplus is a real duplicate
export const repeated = (got, path = '/hook') => {
    const keys = got.filter(r => r.path === path).map(r => r.key);
    return keys.length - new Set(keys).size;
};
const isSaved = r => r.status === 200 && /"success":true/.test(r.text), isEdited = r => r.status === 200 && /"keptNumber":null/.test(r.text);

// Edits the item again and again beside the saves, until more() says no: the answers and the last minimum
async function editing(visitor, itemId, first, more) {
    const edits = [];
    while (more(edits.length)) edits.push(await editItem(visitor, itemId, first + edits.length));
    return { edits, last: first + edits.length - 1 };
}

// The item's counters as an update without the lock writes them: read, something else happens, written back
export async function saveUnsafe(file, itemId, shown) {
    const db = openAppDb(file);
    try {
        const was = db.prepare('SELECT Quantity, CheckedOutCount AS out, LostCount AS lost FROM InventoryItems WHERE Id = ?').get(itemId);
        await sleep(5);
        db.prepare('UPDATE InventoryItems SET IsPublic = ?, Quantity = ?, CheckedOutCount = ?, LostCount = ? WHERE Id = ?')
            .run(shown, was.Quantity, was.out, was.lost, itemId);
    } finally { db.close(); }
    return { status: 200, text: '{"success":true}', ms: 0, at: performance.now() };
}

// Changes the item's category and its tag, the nth time: category 1 or 2 and the tag on or off in turn, through the page or by the second process
function fieldChanges(file, visitor, book, itemId) {
    const db = open(file);
    const [one, two] = CATEGORIES.map(name => db.prepare('SELECT Id FROM Categories WHERE Name = ?').get(name).Id);
    const tag = db.prepare('SELECT Id FROM Tags WHERE Name = ?').get(TAG).Id;
    db.close();
    const page = (handler, form) => visitor.post(`/Settings?handler=${handler}`, { form });
    return async n => {
        const category = n % 2 ? two : one, assigned = n % 2 === 1;
        return n % 4 < 2
            ? [await page('SetItemCategory', { itemId: String(itemId), newCategoryId: String(category) }),
                await page('SetItemTag', { itemId: String(itemId), tagId: String(tag), assigned: String(assigned) })]
            : [await book(change => setItemCategory(change, itemId, category)), await book(change => setItemTag(change, itemId, tag, assigned))];
    };
}

export async function httpRound(file, baseUrl, admin, n, bookings, got) {
    const db = open(file), problems = [];
    const itemId = db.prepare('SELECT Id FROM InventoryItems WHERE Name = ?').get(DRILL).Id;
    const state = () => ({
        ...db.prepare('SELECT Quantity, CheckedOutCount AS out, MinimumQuantity AS minimum, IsPublic AS shown FROM InventoryItems WHERE Id = ?').get(itemId),
        records: db.prepare('SELECT count(*) AS n FROM CheckoutRecords WHERE InventoryItemId = ?').get(itemId).n,
        fields: db.prepare(`SELECT count(*) AS n FROM ActivityLogs WHERE EntityId = ? AND Action IN ('CategoryChanged', 'TagAdded', 'TagRemoved')`).get(itemId).n,
    });
    const before = state(), seen = got.length;
    const mark = db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id;
    const visitor = await browser(baseUrl, admin), book = secondProcess(file);
    let next = 0, saving = true, over = false;
    const saves = [], changed = [];
    const booking = Promise.all(Array.from({ length: AT_ONCE }, async () => {
        const answers = [];
        while (next < bookings) {
            const k = next++;
            // Spread over the saves, or a slow second process would save only once the checkouts are done
            while (saves.length < Math.floor(k * SAVES / bookings) - 3 && saving) await sleep(1);
            // And over the changes of category and tag, or a slow computer would make most of them once the checkouts are done
            while (changed.length < Math.ceil((k + 1) * CHANGES / bookings) - 2) await sleep(1);
            answers.push(await checkOut(visitor, itemId, `round ${n}, ${k}`));
        }
        return answers;
    }));
    const change = fieldChanges(file, visitor, book, itemId);
    const changing = (async () => {
        for (let k = 0; saving || !over; k++) changed.push(...await change(k));
        return changed.length;
    })();
    const edited = editing(visitor, itemId, n * 100 + 1, count => count < SAVES);
    for (let i = 1; i <= SAVES; i++) saves.push(process.env.UNSAFE ? await saveUnsafe(file, itemId, i % 2) : await saveItem(book, itemId, i % 2));
    saving = false;
    const answers = (await booking).flat(), end = performance.now();
    over = true;
    const changedBeside = await changing, { edits, last } = await edited;
    // The last two changes: the second category and the tag. They come after the edits, which name neither
    changed.push(...await change(n % 2 ? 1 : 3));
    const after = state();
    const fields = db.prepare(`SELECT (SELECT Name FROM Categories WHERE Id = i.CategoryId) AS category,
        (SELECT count(*) FROM InventoryItemTags WHERE InventoryItemId = i.Id) AS tags FROM InventoryItems i WHERE i.Id = ?`).get(itemId);
    const lastBooked = Math.max(...answers.map(r => r.at)), during = saves.filter(r => r.at < lastBooked).length;
    const rows = db.prepare('SELECT Kind, Name FROM Notifications WHERE Id > ?').all(mark);
    const queued = (kind, name) => rows.filter(r => r.Kind === kind && r.Name === name).length;
    const sent = path => got.slice(seen).filter(r => r.path === path);
    const checkouts = queued('event', 'item.checkout'), hooks = rows.filter(r => r.Kind === 'event').length;
    while ((sent('/hook').length < hooks || sent('/ntfy/race').length < queued('notice', 'checkout')) && performance.now() - end < WAIT_MS) await sleep(50);
    await sleep(300); // a delivery sent twice would come now
    db.close();

    const booked = answers.filter(r => r.status === 200).length;
    const saved = saves.filter(isSaved).length, editedOk = edits.filter(isEdited).length;
    const bad = [...answers.filter(r => r.status !== 200), ...saves.filter(r => !isSaved(r)), ...edits.filter(r => !isEdited(r))];
    if (booked !== bookings) problems.push(`${booked} of ${bookings} checkouts answered 200`);
    if (saved !== SAVES || editedOk !== SAVES) problems.push(`${saved} saves and ${editedOk} edits of the item succeeded, expected ${SAVES} each`);
    for (const r of bad.slice(0, 3)) problems.push(`answer ${r.status}: ${r.text.slice(0, 200)}`);
    if (after.records - before.records !== booked) problems.push(`${after.records - before.records} records for ${booked} checkouts`);
    if (after.out - before.out !== booked) problems.push(`CheckedOutCount ${before.out} -> ${after.out} for ${booked} checkouts: lost changes`);
    const done = changed.filter(r => r.status === 200 && /"success":true/.test(r.text)).length;
    for (const r of changed.filter(r => !/"success":true/.test(r.text)).slice(0, 3)) problems.push(`change of category or tag ${r.status}: ${r.text.slice(0, 200)}`);
    if (changedBeside < CHANGES - 2) problems.push(`only ${changedBeside} changes of category and tag beside the checkouts`);
    if (after.fields - before.fields !== done) problems.push(`${after.fields - before.fields} rows in the activity log for ${done} changes of category and tag`);
    if (fields.category !== CATEGORIES[1] || fields.tags !== 1) problems.push(`the last change of category and tag is not in place: ${JSON.stringify(fields)}`);
    if (after.Quantity !== START) problems.push(`quantity ${after.Quantity}, expected ${START}`);
    if (after.minimum !== last) problems.push(`minimum ${after.minimum}, the last one saved is ${last}`);
    if (after.shown !== SAVES % 2) problems.push(`public ${after.shown}, the last save was ${SAVES % 2}`);
    if (queued('event', 'item.updated') !== editedOk) problems.push(`${queued('event', 'item.updated')} item.updated events for ${editedOk} edits`);
    if (queued('notice', 'checkout') !== booked || checkouts !== booked)
        problems.push(`${queued('notice', 'checkout')} checkout notices and ${checkouts} item.checkout events for ${booked} checkouts`);
    const keys = new Set(sent('/hook').map(r => r.key));
    if (sent('/hook').length !== hooks || keys.size !== hooks) problems.push(`${sent('/hook').length} webhooks with ${keys.size} delivery keys for ${hooks} events`);
    if (sent('/ntfy/race').length !== booked) problems.push(`${sent('/ntfy/race').length} pushes for ${booked} checkouts`);
    if ([...answers, ...saves, ...edits, ...changed].some(r => r.ms >= LIMIT_MS)) problems.push(`an answer took ${slowest([...answers, ...saves, ...edits, ...changed])} ms`);
    console.log(`round ${n}, over HTTP: ${booked} checkouts by the app (max ${slowest(answers)} ms), ${saved} saves of the item by `
        + `${process.env.UNSAFE ? 'an unsafe writer' : 'the second process'} (max ${slowest(saves)} ms), ${during} of them before the last checkout, ${editedOk} edits by the app (max ${slowest(edits)} ms), ${done} changes of category and tag (max ${slowest(changed)} ms); checked out ${before.out} -> ${after.out}, minimum ${after.minimum}`
        + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return { ok: problems.length === 0, during };
}

export async function scanRound(file, baseUrl, admin, n, got) {
    const db = open(file), problems = [];
    const itemId = db.prepare('SELECT Id FROM InventoryItems WHERE Name = ?').get(DRILL).Id;
    const before = db.prepare('SELECT CheckedOutCount AS out FROM InventoryItems WHERE Id = ?').get(itemId).out;
    const mark = db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id, seen = got.length;
    const visitor = await browser(baseUrl, admin);
    const lists = [], saves = [], other = secondProcess(file);
    let next = 0, booking = true;
    const move = (requestId, row, to) => visitor.post('/api/scan/move', { json: { requestId, rows: [{ itemId, quantity: 1, ...row }], to } });
    const book = async k => {
        const id = `race-${n}-${k}`, who = `Scan ${n}-${k}`;
        const twice = [move(id, {}, who), move(id, {}, who)];
        if (k % 3 === 0) twice.push(visitor.get(`/api/scan/move/${id}`));
        const answers = await Promise.all(twice), records = () => db.prepare('SELECT Id, Quantity, CheckedInAt FROM CheckoutRecords WHERE CheckedOutBy = ?').all(who);
        const booked = records().length === 1, final = booked ? /^200 .*"rows":1/ : /^400 .*"discarded":true|^200 \{"booked":false/;
        const wrong = answers.filter(r => !final.test(`${r.status} ${r.text}`));
        if (wrong.length || records().length > 1) problems.push(`list ${id}, ${records().length} records: ${answers.map(r => `${r.status} ${r.text}`).join(' | ').slice(0, 400)}`);
        if (!booked && k % 3) problems.push(`list ${id} was not booked`);
        const back = booked && k % 4 === 0;
        if (back) {
            const [a, b] = await Promise.all([1, 2].map(() => move(`${id}-back`, { recordId: records()[0].Id })));
            answers.push(a, b);
            if (a.status !== 200 || b.status !== 200 || records()[0].CheckedInAt === null) problems.push(`return of ${id}: ${a.status} ${a.text} | ${b.status} ${b.text}`);
        }
        lists.push({ booked, back, answers });
    };
    const all = Promise.all(Array.from({ length: AT_ONCE / 2 }, async () => {
        while (next < LISTS) {
            const k = next++;
            // Spread over the saves, as in httpRound; the saves go on until the last list is answered
            while (saves.length < Math.floor(k * SCAN_SAVES / LISTS) - 3) await sleep(1);
            await book(k);
        }
    })).finally(() => { booking = false; });
    const edited = editing(visitor, itemId, n * 100 + 50, () => booking);
    while (booking) saves.push(process.env.UNSAFE ? await saveUnsafe(file, itemId, saves.length % 2) : await saveItem(other, itemId, saves.length % 2));
    await all;
    const { edits, last } = await edited;
    const end = performance.now(), booked = lists.filter(l => l.booked).length, back = lists.filter(l => l.back).length;
    const after = db.prepare('SELECT CheckedOutCount AS out, MinimumQuantity AS minimum FROM InventoryItems WHERE Id = ?').get(itemId);
    const rows = db.prepare('SELECT Kind, Name FROM Notifications WHERE Id > ?').all(mark);
    const queued = name => rows.filter(r => r.Name === name).length, sent = path => got.slice(seen).filter(r => r.path === path).length;
    const hooks = rows.filter(r => r.Kind === 'event').length;
    while ((sent('/hook') < hooks || sent('/ntfy/race') < queued('batch')) && performance.now() - end < WAIT_MS) await sleep(50);
    await sleep(300); // a delivery sent twice would come now, not in the next round
    db.close();
    if (after.out - before !== booked - back) problems.push(`CheckedOutCount ${before} -> ${after.out} for ${booked} lists out and ${back} back: lost changes`);
    if (after.minimum !== last) problems.push(`minimum ${after.minimum}, the last one saved is ${last}`);
    const messages = [queued('item.checkout'), queued('item.checkin'), queued('item.updated'), queued('batch'), sent('/hook'), sent('/ntfy/race')].join();
    const wanted = [booked, back, edits.length, booked + back, hooks, booked + back].join();
    if (messages !== wanted) problems.push(`item.checkout, item.checkin, item.updated, batch, webhooks, pushes: ${messages}, expected ${wanted}; ${repeated(got.slice(seen))} webhooks came again with the same key`);
    for (const r of [...saves.filter(r => !isSaved(r)), ...edits.filter(r => !isEdited(r))].slice(0, 3)) problems.push(`save ${r.status}: ${r.text.slice(0, 200)}`);
    const answers = lists.flatMap(l => l.answers), lastAnswer = Math.max(...answers.map(r => r.at)), during = saves.filter(r => r.at < lastAnswer).length;
    if ([...answers, ...saves, ...edits].some(r => r.ms >= LIMIT_MS)) problems.push(`an answer took ${slowest([...answers, ...saves, ...edits])} ms`);
    console.log(`round ${n}, scanned lists: ${booked} of ${LISTS} booked once, ${LISTS - booked} discarded, ${back} brought back (max ${slowest(answers)} ms), ${saves.length} saves and ${edits.length} edits of the item, `
        + `${during} of the saves before the last list; checked out ${before} -> ${after.out}` + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return { ok: problems.length === 0, during };
}

export async function pieceRound(file, baseUrl, admin, n, got) {
    const db = open(file), problems = [], seen = got.length;
    const { Id: itemId, Quantity: quantity } = db.prepare('SELECT Id, Quantity FROM InventoryItems WHERE Name = ?').get(PIECE);
    const unitId = db.prepare('SELECT Id FROM ItemUnits WHERE InventoryItemId = ?').get(itemId).Id;
    const out = () => db.prepare('SELECT CheckedOutCount AS out FROM InventoryItems WHERE Id = ?').get(itemId).out;
    const visitor = await browser(baseUrl, admin), mark = db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id;
    const list = answers => answers.map(r => `${r.status} ${r.text}`).join(' | ').slice(0, 400);
    const answers = await Promise.all(Array.from({ length: AT_ONCE }, (_, k) =>
        visitor.post('/api/inventory/checkout', { json: { itemId, checkedOutBy: `Piece ${n}-${k}`, quantity: 1, unitId } })));
    const records = db.prepare('SELECT Id, CheckedOutBy AS who FROM CheckoutRecords WHERE UnitId = ? AND CheckedInAt IS NULL').all(unitId);
    const refused = `S/N ${SERIAL} is already checked out to ${records[0]?.who}.`;
    if (records.length !== 1 || out() !== 1) problems.push(`${records.length} records of the piece, checked out ${out()}`);
    if (answers.filter(r => r.status === 200).length !== 1 || answers.some(r => r.status !== 200 && !(r.status === 400 && r.text === refused)))
        problems.push(`one 200 and "${refused}" expected: ${list(answers)}`);
    const back = await Promise.all([1, 2].map(() => visitor.post('/api/inventory/checkin', { json: { recordId: records[0]?.Id ?? 0, unitId } })));
    if (back.map(r => r.status).sort().join() !== '200,400' || out() !== 0) problems.push(`returned twice, checked out ${out()}: ${list(back)}`);
    const end = performance.now();
    const queued = db.prepare('SELECT Name FROM Notifications WHERE Id > ? ORDER BY Id').all(mark).map(r => r.Name).join();
    if (queued !== 'checkout,item.checkout,checkin,item.checkin') problems.push(`messages: ${queued}`);
    const sent = path => got.slice(seen).filter(r => r.path === path).length;
    while ((sent('/hook') < 2 || sent('/ntfy/race') < 2) && performance.now() - end < WAIT_MS) await sleep(50);
    await sleep(300); // a delivery sent twice would come now, not in the next round
    if (sent('/hook') - repeated(got.slice(seen)) !== 2 || sent('/ntfy/race') !== 2) problems.push(`${sent('/hook')} webhooks and ${sent('/ntfy/race')} pushes, expected 2 each`);
    db.close();
    console.log(`round ${n}, one piece for ${AT_ONCE}: ${answers.filter(r => r.status === 200).length} got it (max ${slowest(answers)} ms), ${quantity} pieces in all`
        + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return problems.length === 0;
}

export async function partRound(file, baseUrl, admin, n, got) {
    const seen = got.length, problems = [], db = openAppDb(file), now = new Date().toISOString().replace('T', ' ').replace('Z', '');
    // New ones in every round, so that nothing has to come out again
    const machine = name => {
        const itemId = Number(db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched,
            CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
            SELECT ?, 1, 0, 0, 0, 0, ?, ?, CreatedByUserId, 1, 0, 0, 0 FROM InventoryItems WHERE Name = ?`).run(name, now, now, PIECE).lastInsertRowid);
        const serial = `${name}-${n}`.toUpperCase();
        const unitId = Number(db.prepare('INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (?, ?, ?, ?)').run(itemId, serial, serial, now).lastInsertRowid);
        return { itemId, unitId, serial, text: `${name} (S/N ${serial})` };
    };
    const [a, b, disk, fan] = ['Race A', 'Race B', 'Race disk', 'Race fan'].map(machine), visitor = await browser(baseUrl, admin);
    const mark = db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id;
    const install = (part, into, k, recordId = null) => visitor.post('/api/scan/move', {
        json: { requestId: `part-${n}-${part.unitId}-${k}`, rows: [{ itemId: part.itemId, unitId: part.unitId, quantity: 1, recordId }], intoUnitId: into.unitId },
    });
    const where = part => {
        const open = db.prepare('SELECT InstalledInUnitId AS unit FROM CheckoutRecords WHERE UnitId = ? AND CheckedInAt IS NULL').all(part.unitId);
        const { out } = db.prepare('SELECT CheckedOutCount AS out FROM InventoryItems WHERE Id = ?').get(part.itemId);
        if (out !== open.length) problems.push(`${part.text}: checked out ${out}, ${open.length} open records`);
        return open.map(r => [a, b].find(m => m.unitId === r.unit));
    };
    // One of the answers is 200, and each other one is this refusal
    const oneOf = (what, answers, refusals) => {
        if (answers.filter(r => r.status === 200).length !== 1 || answers.some(r => r.status !== 200 && !(r.status === 400 && refusals.includes(JSON.parse(r.text).error))))
            problems.push(`${what}, one 200 expected: ${answers.map(r => `${r.status} ${r.text}`).join(' | ').slice(0, 400)}`);
        return answers;
    };
    const people = Array.from({ length: AT_ONCE }, (_, k) => k), answers = [];
    answers.push(...oneOf('one machine', await Promise.all(people.map(k => install(disk, a, k))), [`${disk.text} is already installed in ${a.text}.`]));
    if (where(disk).length !== 1) problems.push(`${where(disk).length} open records of ${disk.text}`);
    const two = await Promise.all(people.map(k => install(fan, k % 2 ? a : b, k, 0))), [won, ...more] = where(fan);
    if (won === undefined || more.length) problems.push(`${more.length + (won ? 1 : 0)} open records of ${fan.text}`);
    else answers.push(...oneOf('two machines', two, [`${fan.text} is already installed in ${won.text}.`, `S/N ${fan.serial} is installed in ${won.text}. Take it out first.`]));
    const inside = (x, y) => `${x.text} cannot be installed in ${y.text}, because ${y.text} is inside ${x.text}.`;
    answers.push(...oneOf('into each other', await Promise.all([install(a, b, 0), install(b, a, 0)]), [inside(a, b), inside(b, a)]));
    if (where(a).length + where(b).length !== 1) problems.push(`A is in ${where(a).length} machines and B in ${where(b).length}`);
    // Each of the three that succeeded is told once, and all of it is waited for, or it would count in the next round
    const end = performance.now(), queued = db.prepare("SELECT Name FROM Notifications WHERE Id > ? AND Name <> 'login' ORDER BY Id").all(mark).map(r => r.Name).join();
    if (queued !== Array(3).fill('item.checkout,batch').join()) problems.push(`messages: ${queued}`);
    const sent = path => got.slice(seen).filter(r => r.path === path).length;
    while ((sent('/hook') < 3 || sent('/ntfy/race') < 3) && performance.now() - end < WAIT_MS) await sleep(50);
    await sleep(300);
    if (sent('/hook') - repeated(got.slice(seen)) !== 3 || sent('/ntfy/race') !== 3) problems.push(`${sent('/hook')} webhooks and ${sent('/ntfy/race')} pushes, expected 3 each`);
    db.close();
    console.log(`round ${n}, installed: ${AT_ONCE} times one piece, ${AT_ONCE} times another in two machines, two machines in each other (max ${slowest(answers)} ms)`
        + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return problems.length === 0;
}

// The notes of an item's records (those of a scanned list have none), and where its counters differ from its open and lost records (as server/src/stock/counter-check.ts)
function stockOf(file, itemId) {
    const db = open(file);
    try {
        const item = db.prepare('SELECT CheckedOutCount AS out, LostCount AS lost FROM InventoryItems WHERE Id = ?').get(itemId);
        const sum = where => db.prepare(`SELECT coalesce(sum(Quantity), 0) AS n FROM CheckoutRecords WHERE InventoryItemId = ? AND ${where}`).get(itemId).n;
        const records = { out: sum('CheckedInAt IS NULL AND IsLost = 0'), lost: sum('IsLost = 1') };
        const notes = db.prepare('SELECT Notes FROM CheckoutRecords WHERE InventoryItemId = ? AND Notes IS NOT NULL').all(itemId).map(r => r.Notes);
        return { notes, differs: item.out === records.out && item.lost === records.lost ? null : `counters ${JSON.stringify(item)}, records ${JSON.stringify(records)}`,
            intact: db.prepare('PRAGMA integrity_check').get().integrity_check };
    } finally { db.close(); }
}

export async function restoreUnderLoad(file, baseUrl, admin, n) {
    const problems = [];
    const db = open(file);
    const itemId = db.prepare('SELECT Id FROM InventoryItems WHERE Name = ?').get(DRILL).Id;
    db.close();
    const owner = await browser(baseUrl, admin);
    const download = await fetch(`${baseUrl}/Settings?handler=DownloadBackup`, { headers: { Cookie: owner.jar.header }, redirect: 'manual' });
    if (download.status !== 200) return console.log(`restore ${n}: FAIL the backup answered ${download.status}`), false;
    const backup = Buffer.from(await download.arrayBuffer());

    // The restore ends every other sign-in, so a booking that is refused as not signed in goes on with a new one
    let visitor = await browser(baseUrl, admin), renewal = null, stop = false, count = 0;
    const answers = [];
    const load = Array.from({ length: AT_ONCE }, async () => {
        while (!stop) {
            const mine = visitor, note = `restore ${n}, ${count++}`, from = performance.now(), took = clock.watch();
            let answer;
            try { answer = await checkOut(mine, itemId, note); } catch (e) { answer = { status: 0, text: e.message, ms: took().steady }; }
            answers.push({ ...answer, note, from, to: performance.now() });
            if (answer.status === 200 || visitor !== mine) continue;
            renewal ??= browser(baseUrl, admin).then(v => { visitor = v; }, () => sleep(100)).finally(() => { renewal = null; });
            await renewal;
        }
    });
    await sleep(700);
    // One is booked before the restore begins, however slow the computer is
    for (const end = performance.now() + WAIT_MS; performance.now() < end && !answers.some(r => r.status === 200);) await sleep(20);
    const from = performance.now();
    const restored = await owner.post('/Settings?handler=RestoreBackup', {
        files: { body: { type: 'application/octet-stream', content: backup } },
    });
    const to = performance.now();
    // Until checkouts are booked again: the restore ended every sign-in, and a new one takes its time on a busy machine
    while (performance.now() - to < WAIT_MS && !answers.some(r => r.status === 200 && r.from > to)) await sleep(20);
    await sleep(300);
    stop = true;
    await Promise.all(load);

    if (restored.status !== 302 || !/success=/.test(decodeURIComponent(restored.location ?? '')))
        problems.push(`the restore answered ${restored.status} ${restored.location} ${restored.text.slice(0, 200)}`);
    const previous = stockOf(`${file}.bak`, itemId), live = stockOf(file, itemId);
    const booked = answers.filter(r => r.status === 200), refused = answers.filter(r => r.status !== 200);
    const inBak = new Set(previous.notes), inLive = new Set(live.notes);
    const list = rows => `${rows.length} (${rows.slice(0, 3).map(r => `${r.note}: ${r.status}`).join('; ')})`;
    const lost = booked.filter(r => !inBak.has(r.note) && !inLive.has(r.note));
    if (lost.length) problems.push(`confirmed checkouts in neither file: ${list(lost)}`);
    const twice = refused.filter(r => inBak.has(r.note) || inLive.has(r.note));
    if (twice.length) problems.push(`refused checkouts that were booked: ${list(twice)}`);
    const early = booked.filter(r => r.to < from), late = booked.filter(r => r.from > to);
    if (early.some(r => !inBak.has(r.note))) problems.push(`checkouts from before the restore missing in the .bak: ${list(early.filter(r => !inBak.has(r.note)))}`);
    if (late.some(r => !inLive.has(r.note))) problems.push(`checkouts from after the restore missing in the live file: ${list(late.filter(r => !inLive.has(r.note)))}`);
    // Without bookings on each side of the restore the round proves nothing
    if (!early.length || !late.length) problems.push(`${early.length} checkouts before and ${late.length} after the restore`);
    for (const [name, stock] of [['.bak', previous], ['live file', live]]) {
        if (stock.differs) problems.push(`${name}: ${stock.differs}`);
        if (stock.intact !== 'ok') problems.push(`${name}: ${stock.intact}`);
        if (new Set(stock.notes).size !== stock.notes.length) problems.push(`${name}: a checkout is in it twice`);
    }
    if (answers.some(r => r.ms >= LIMIT_MS)) problems.push(`an answer took ${slowest(answers)} ms`);
    const during = booked.length - early.length - late.length;
    console.log(`restore ${n}: ${(to - from).toFixed(0)} ms, ${backup.length >> 10} KB; checkouts answered 200: ${early.length} before, ${during} during, `
        + `${late.length} after; ${refused.length} refused (${[...new Set(refused.map(r => r.status))].join(' ')}); max ${slowest(answers)} ms`
        + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return problems.length === 0;
}
