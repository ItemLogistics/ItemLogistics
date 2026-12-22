// race-http.mjs: the bookings of Node over HTTP against the writes the .NET app still makes (#65 step 10a), run by race.mjs.
// round: BOOKINGS checkouts of one reusable item through POST /api/inventory/checkout (Node, 10 at a time), while the
//   app saves the same item SAVES times through /Inventory?handler=EditItem, each time with another minimum. EF writes
//   every column of the item, CheckedOutCount too, so a save that read before a checkout and wrote after it would lose the
//   checkout. Wanted: a record per checkout, CheckedOutCount up by exactly as many, one checkout push and one item.checkout
//   webhook each, the last minimum in place, every answer within 10 s. All the while the item's category and a tag change
//   (step 11), in turn through the Settings page and by the function of the new page (server/src/stock/item-fields.ts) on a
//   connection of its own. Wanted: a row in the activity log for each change, and the last one in place. With UNSAFE=1 a
//   save that reads outside the lock takes the place of the app's, so the check must find lost checkouts (to see that it can).
// scans (step 10c): LISTS lists of "Scan several" to a person (POST /api/scan/move), each sent twice at the same time, as a page
//   does that got no answer, every third one also asked about (GET, which discards a list that is not booked), and every
//   fourth brought back by another list, beside the same saves of the item. Wanted: both copies and the question agree, a
//   list is booked once or never, and the counter, the records and the messages count each list once.
// restore: a backup is downloaded, then checkouts go on, 10 at a time, while it is restored through the Settings page
//   (.NET holds Node's writes back through /internal/pause, server/src/lib/db-access.ts). Every checkout carries a note
//   of its own. Wanted: each one answered 200 is in <db>.bak or in the live file, none answered otherwise is in either,
//   those answered before the restore began are all in <db>.bak, and the counters of both files match their open records.
import { DatabaseSync } from 'node:sqlite';
import { afToken, send } from '../contract/lib/http.mjs';
import { signIn } from '../contract/lib/identities.mjs';
import { dbAccess } from '../../server/src/lib/db-access.ts';
import { bookStock } from '../../server/src/stock/change.ts';
import { setItemCategory, setItemTag } from '../../server/src/stock/item-fields.ts';

export const DRILL = 'Shared drill race';
const CATEGORIES = ['Race one', 'Race two'], TAG = 'race';
const START = 100_000, AT_ONCE = 10, SAVES = 30, LISTS = 40, SCAN_SAVES = 20, LIMIT_MS = 10_000, AFTER_MS = 20_000;
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const open = file => new DatabaseSync(file, { readOnly: true, timeout: 5000 });
export const slowest = list => Math.max(0, ...list.map(r => r.ms)).toFixed(0);

// The reusable item, added by race.mjs seed
export function seedDrill(db, now, userId) {
    db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched,
        CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
        VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?, 1, 0, 0, 0)`).run(DRILL, START, now, now, userId);
    for (const name of CATEGORIES) db.prepare('INSERT INTO Categories (Name, LocationRequired) VALUES (?, 0)').run(name);
    db.prepare('INSERT INTO Tags (Name) VALUES (?)').run(TAG);
}

// A signed-in browser: post(path, { json | form | files }) with the antiforgery token of its sign-in
export async function browser(baseUrl, { username, password }) {
    const jar = await signIn(baseUrl, username, password);
    const visitor = { jar, token: null };
    visitor.renew = async () => { visitor.token = afToken((await send(baseUrl, { path: '/', jar })).text); };
    visitor.get = path => visitor.post(path, { method: 'GET' });
    visitor.post = async (path, body) => {
        const s = performance.now();
        const res = await send(baseUrl, { method: 'POST', path, jar, headers: { RequestVerificationToken: visitor.token ?? '' }, ...body });
        return { status: res.status, text: res.text, location: res.headers.get('location'), ms: performance.now() - s, at: performance.now() };
    };
    await visitor.renew();
    return visitor;
}
const checkOut = (visitor, itemId, notes) =>
    visitor.post('/api/inventory/checkout', { json: { itemId, checkedOutBy: 'Race', quantity: 1, notes } });

// The .NET app saves the item with another minimum
const saveItem = (visitor, itemId, minimum) => visitor.post('/Inventory?handler=EditItem', {
    form: { id: String(itemId), name: DRILL, quantity: String(START), openingQuantity: String(START), minimumQuantity: String(minimum) },
});

// The item's counter as an update without the lock writes it: read, something else happens, written back
async function saveUnsafe(file, itemId, minimum) {
    const db = new DatabaseSync(file, { timeout: 5000 });
    try {
        const { CheckedOutCount } = db.prepare('SELECT CheckedOutCount FROM InventoryItems WHERE Id = ?').get(itemId);
        await sleep(5);
        db.prepare('UPDATE InventoryItems SET MinimumQuantity = ?, CheckedOutCount = ? WHERE Id = ?').run(minimum, CheckedOutCount, itemId);
    } finally { db.close(); }
    return { status: 200, text: '{"success":true}', ms: 0, at: performance.now() };
}

// Changes the item's category and its tag, the nth time: category 1 or 2 and the tag on or off in turn, through the page or by Node's function
function fieldChanges(file, visitor, itemId) {
    const db = open(file);
    const [one, two] = CATEGORIES.map(name => db.prepare('SELECT Id FROM Categories WHERE Name = ?').get(name).Id);
    const tag = db.prepare('SELECT Id FROM Tags WHERE Name = ?').get(TAG).Id;
    db.close();
    const access = dbAccess(file), text = (sentence, ...values) => sentence.replace(/\{(\d)\}/g, (_, i) => String(values[i]));
    const book = async body => {
        const s = performance.now();
        try {
            await bookStock(access, { id: null, username: 'race' }, text, Date.now, body, { request: null });
            return { status: 200, text: '{"success":true}', ms: performance.now() - s };
        } catch (e) { return { status: 0, text: e.message, ms: performance.now() - s }; }
    };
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
        ...db.prepare('SELECT Quantity, CheckedOutCount AS out, MinimumQuantity AS minimum FROM InventoryItems WHERE Id = ?').get(itemId),
        records: db.prepare('SELECT count(*) AS n FROM CheckoutRecords WHERE InventoryItemId = ?').get(itemId).n,
        fields: db.prepare(`SELECT count(*) AS n FROM ActivityLogs WHERE EntityId = ? AND Action IN ('CategoryChanged', 'TagAdded', 'TagRemoved')`).get(itemId).n,
    });
    const before = state(), seen = got.length;
    const mark = db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id;
    const visitor = await browser(baseUrl, admin);
    let next = 0, last = null, saving = true;
    const saves = [];
    const booking = Promise.all(Array.from({ length: AT_ONCE }, async () => {
        const answers = [];
        while (next < bookings) {
            const k = next++;
            // Spread over the saves, or a slow .NET would save only once the checkouts are done
            while (saves.length < Math.floor(k * SAVES / bookings) - 3 && saving) await sleep(1);
            answers.push(await checkOut(visitor, itemId, `round ${n}, ${k}`));
        }
        return answers;
    }));
    const change = fieldChanges(file, visitor, itemId), changed = [];
    const changing = (async () => {
        for (let k = 0; saving || next < bookings; k++) changed.push(...await change(k));
        return changed.length;
    })();
    for (let i = 1; i <= SAVES; i++) {
        last = n * 100 + i;
        saves.push(process.env.UNSAFE ? await saveUnsafe(file, itemId, last) : await saveItem(visitor, itemId, last));
    }
    saving = false;
    const answers = (await booking).flat(), end = performance.now(), changedBeside = await changing;
    // The last two changes: the second category and the tag. They come after the saves, whose form names neither
    changed.push(...await change(n % 2 ? 1 : 3));
    const after = state();
    const fields = db.prepare(`SELECT (SELECT Name FROM Categories WHERE Id = i.CategoryId) AS category,
        (SELECT count(*) FROM InventoryItemTags WHERE InventoryItemId = i.Id) AS tags FROM InventoryItems i WHERE i.Id = ?`).get(itemId);
    const lastBooked = Math.max(...answers.map(r => r.at)), during = saves.filter(r => r.at < lastBooked).length;
    const rows = db.prepare('SELECT Kind, Name FROM Notifications WHERE Id > ?').all(mark);
    const queued = (kind, name) => rows.filter(r => r.Kind === kind && r.Name === name).length;
    const sent = path => got.slice(seen).filter(r => r.path === path);
    const checkouts = queued('event', 'item.checkout'), hooks = rows.filter(r => r.Kind === 'event').length;
    while ((sent('/hook').length < hooks || sent('/ntfy/race').length < queued('notice', 'checkout')) && performance.now() - end < LIMIT_MS) await sleep(50);
    await sleep(300); // a delivery sent twice would come now
    db.close();

    const booked = answers.filter(r => r.status === 200).length;
    const saved = saves.filter(r => r.status === 200 && /"success":true/.test(r.text)).length;
    const bad = [...answers.filter(r => r.status !== 200), ...saves.filter(r => !/"success":true/.test(r.text))];
    if (booked !== bookings) problems.push(`${booked} of ${bookings} checkouts answered 200`);
    if (saved !== SAVES) problems.push(`${saved} of ${SAVES} saves of the item succeeded`);
    for (const r of bad.slice(0, 3)) problems.push(`answer ${r.status}: ${r.text.slice(0, 200)}`);
    if (after.records - before.records !== booked) problems.push(`${after.records - before.records} records for ${booked} checkouts`);
    if (after.out - before.out !== booked) problems.push(`CheckedOutCount ${before.out} -> ${after.out} for ${booked} checkouts: lost changes`);
    const done = changed.filter(r => r.status === 200 && /"success":true/.test(r.text)).length;
    for (const r of changed.filter(r => !/"success":true/.test(r.text)).slice(0, 3)) problems.push(`change of category or tag ${r.status}: ${r.text.slice(0, 200)}`);
    if (changedBeside < 8) problems.push(`only ${changedBeside} changes of category and tag beside the checkouts`);
    if (after.fields - before.fields !== done) problems.push(`${after.fields - before.fields} rows in the activity log for ${done} changes of category and tag`);
    if (fields.category !== CATEGORIES[1] || fields.tags !== 1) problems.push(`the last change of category and tag is not in place: ${JSON.stringify(fields)}`);
    if (after.Quantity !== START) problems.push(`quantity ${after.Quantity}, expected ${START}`);
    if (after.minimum !== last) problems.push(`minimum ${after.minimum}, the last one saved is ${last}`);
    if (queued('notice', 'checkout') !== booked || checkouts !== booked)
        problems.push(`${queued('notice', 'checkout')} checkout notices and ${checkouts} item.checkout events for ${booked} checkouts`);
    const keys = new Set(sent('/hook').map(r => r.key));
    if (sent('/hook').length !== hooks || keys.size !== hooks) problems.push(`${sent('/hook').length} webhooks with ${keys.size} delivery keys for ${hooks} events`);
    if (sent('/ntfy/race').length !== booked) problems.push(`${sent('/ntfy/race').length} pushes for ${booked} checkouts`);
    if ([...answers, ...saves, ...changed].some(r => r.ms >= LIMIT_MS)) problems.push(`an answer took ${slowest([...answers, ...saves, ...changed])} ms`);
    console.log(`round ${n}, over HTTP: ${booked} checkouts by Node (max ${slowest(answers)} ms), ${saved} saves of the item by `
        + `${process.env.UNSAFE ? 'an unsafe writer' : '.NET'} (max ${slowest(saves)} ms), ${during} of them before the last checkout, ${done} changes of category and tag (max ${slowest(changed)} ms); checked out ${before.out} -> ${after.out}, minimum ${after.minimum}`
        + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return { ok: problems.length === 0, during };
}

export async function scanRound(file, baseUrl, admin, n, got) {
    const db = open(file), problems = [];
    const itemId = db.prepare('SELECT Id FROM InventoryItems WHERE Name = ?').get(DRILL).Id;
    const before = db.prepare('SELECT CheckedOutCount AS out FROM InventoryItems WHERE Id = ?').get(itemId).out;
    const mark = db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id, seen = got.length;
    const visitor = await browser(baseUrl, admin);
    const lists = [], saves = [];
    let next = 0, booking = true, last = 0;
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
    while (booking) saves.push(process.env.UNSAFE ? await saveUnsafe(file, itemId, last = n * 100 + 50 + saves.length) : await saveItem(visitor, itemId, last = n * 100 + 50 + saves.length));
    await all;
    const end = performance.now(), booked = lists.filter(l => l.booked).length, back = lists.filter(l => l.back).length;
    const after = db.prepare('SELECT CheckedOutCount AS out, MinimumQuantity AS minimum FROM InventoryItems WHERE Id = ?').get(itemId);
    const rows = db.prepare('SELECT Kind, Name FROM Notifications WHERE Id > ?').all(mark);
    const queued = name => rows.filter(r => r.Name === name).length, sent = path => got.slice(seen).filter(r => r.path === path).length;
    const hooks = rows.filter(r => r.Kind === 'event').length;
    while ((sent('/hook') < hooks || sent('/ntfy/race') < queued('batch')) && performance.now() - end < LIMIT_MS) await sleep(50);
    await sleep(300); // a delivery sent twice would come now, not in the next round
    db.close();
    if (after.out - before !== booked - back) problems.push(`CheckedOutCount ${before} -> ${after.out} for ${booked} lists out and ${back} back: lost changes`);
    if (after.minimum !== last) problems.push(`minimum ${after.minimum}, the last one saved is ${last}`);
    const messages = [queued('item.checkout'), queued('item.checkin'), queued('batch'), sent('/hook'), sent('/ntfy/race')].join();
    const wanted = [booked, back, booked + back, hooks, booked + back].join();
    if (messages !== wanted) problems.push(`item.checkout, item.checkin, batch, webhooks, pushes: ${messages}, expected ${wanted}`);
    for (const r of saves.filter(r => !/"success":true/.test(r.text)).slice(0, 3)) problems.push(`save ${r.status}: ${r.text.slice(0, 200)}`);
    const answers = lists.flatMap(l => l.answers), lastAnswer = Math.max(...answers.map(r => r.at)), during = saves.filter(r => r.at < lastAnswer).length;
    if ([...answers, ...saves].some(r => r.ms >= LIMIT_MS)) problems.push(`an answer took ${slowest([...answers, ...saves])} ms`);
    console.log(`round ${n}, scanned lists: ${booked} of ${LISTS} booked once, ${LISTS - booked} discarded, ${back} brought back (max ${slowest(answers)} ms), ${saves.length} saves of the item, `
        + `${during} of them before the last list; checked out ${before} -> ${after.out}` + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return { ok: problems.length === 0, during };
}

// The notes of an item's records (those of a scanned list have none), and where its counters differ from its open and lost records (as StockCounterCheck.cs)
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
            const mine = visitor, note = `restore ${n}, ${count++}`, from = performance.now();
            let answer;
            try { answer = await checkOut(mine, itemId, note); } catch (e) { answer = { status: 0, text: e.message, ms: performance.now() - from }; }
            answers.push({ ...answer, note, from, to: performance.now() });
            if (answer.status === 200 || visitor !== mine) continue;
            renewal ??= browser(baseUrl, admin).then(v => { visitor = v; }, () => sleep(100)).finally(() => { renewal = null; });
            await renewal;
        }
    });
    await sleep(700);
    const from = performance.now();
    const restored = await owner.post('/Settings?handler=RestoreBackup', {
        files: { backupFile: { name: 'race.db', type: 'application/octet-stream', content: backup } },
    });
    const to = performance.now();
    // Until checkouts are booked again: the restore ended every sign-in, and a new one takes its time on a busy machine
    while (performance.now() - to < AFTER_MS && !answers.some(r => r.status === 200 && r.from > to)) await sleep(20);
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
