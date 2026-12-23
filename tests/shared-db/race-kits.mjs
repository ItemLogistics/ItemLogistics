// race-kits.mjs: the bookings of kits by Node (#65 step 10e) against the writes of a second process, run by race.mjs.
// round: KITS kits go out over HTTP (POST /api/inventory/kit/checkout, 10 at a time), each with one drill and two rolls
//   of tape. One in four comes back with a count (one roll used), one in four is lost, one in four comes back without a
//   count and is counted afterwards, and the last stays out; each of those bookings is sent twice at the same time, and
//   exactly one may count. All the while the second process shows the drill and the tape in turn on the public page and hides them again
//   (secondProcess in race-http.mjs): a save that read before a booking and wrote after it would lose the booking. Wanted: the counters of both items match what was answered, their records and the
//   ledger; one message per booking; the last state of both on the public page in place; every answer within 10 s. With UNSAFE=1 a save
//   that reads outside the lock takes the place of the second process's, so the check must find lost changes (to see that it can).
import { browser, open, repeated, saveItem, saveUnsafe, secondProcess, sleep, slowest } from './race-http.mjs';
import { LIMIT_MS, WAIT_MS } from './standstill.mjs';

const KIT = 'Shared kit race', DRILL = 'Kit drill race', TAPE = 'Kit tape race';
const START = 100_000, AT_ONCE = 10, KITS = 48, SAVES = 30;

// The kit and its two members, and kits that are counted when they come back; added by race.mjs seed
export function seedKit(db, now, userId) {
    const add = (name, quantity, type) => Number(db.prepare(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired,
        IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount, AllowPartial)
        VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(name, quantity, now, now, userId, type, ...(type === 1 ? [0, 0, 0] : [null, null, null]), type === 2 ? 0 : null).lastInsertRowid);
    const kit = add(KIT, 1, 2);
    for (const [part, perKit] of [[add(DRILL, START, 1), 1], [add(TAPE, START, 0), 2]])
        db.prepare('INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, ?)').run(kit, part, perKit);
    for (const key of ['module.kits.enabled', 'module.kits.reconcile'])
        db.prepare(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, 'true', ?) ON CONFLICT (Key) DO UPDATE SET Value = 'true'`).run(key, now);
}

export async function kitRound(file, baseUrl, admin, n, got) {
    const db = open(file), problems = [], seen = got.length;
    const read = name => db.prepare('SELECT Id, Name, Quantity, IsPublic AS shown, CheckedOutCount AS out, LostCount AS lost FROM InventoryItems WHERE Name = ?').get(name);
    const [kit, drill, tape] = [KIT, DRILL, TAPE].map(read);
    const mark = db.prepare('SELECT coalesce(max(Id), 0) AS id FROM Notifications').get().id;
    const visitor = await browser(baseUrl, admin), other = secondProcess(file);
    const post = (action, json) => visitor.post(`/api/inventory/kit/${action}`, { json });
    const answers = [], saves = [], done = { out: 0, counted: 0, lost: 0, reconciled: 0 };
    let next = 0, booking = true;
    // The same booking twice at the same time: one is answered 200, the other refused
    const once = async (action, json) => {
        const both = await Promise.all([post(action, json), post(action, json)]);
        answers.push(...both);
        if (both.map(r => r.status).sort().join() !== '200,400') problems.push(`${action} of ${json.kitCheckoutId} twice: ${both.map(r => `${r.status} ${r.text}`).join(' | ').slice(0, 300)}`);
    };
    const book = async k => {
        const who = `Kit ${n}-${k}`, out = await post('checkout', { kitId: kit.Id, quantity: 1, checkedOutBy: who });
        answers.push(out);
        if (out.status !== 200 || !JSON.parse(out.text).completed) return void problems.push(`checkout ${who}: ${out.status} ${out.text.slice(0, 200)}`);
        done.out++;
        const kitCheckoutId = db.prepare('SELECT Id FROM KitCheckouts WHERE CheckedOutBy = ?').get(who).Id, usage = [{ consumableItemId: tape.Id, usedQuantity: 1 }];
        if (k % 4 === 0) { await once('checkin', { kitCheckoutId, usage }); done.counted++; }
        if (k % 4 === 1) { await once('lost', { kitCheckoutId }); done.lost++; }
        if (k % 4 === 2) { await once('checkin', { kitCheckoutId }); await once('reconcile', { kitCheckoutId, usage }); done.reconciled++; }
    };
    const all = Promise.all(Array.from({ length: AT_ONCE }, async () => {
        while (next < KITS) {
            const k = next++;
            // Spread over the saves; the saves go on until the last booking is answered
            while (saves.length < Math.floor(k * SAVES / KITS) - 3) await sleep(1);
            await book(k);
        }
    })).finally(() => { booking = false; });
    const last = {};
    while (booking) {
        // Each of the two in turn: shown, then hidden
        const item = saves.length % 2 ? tape : drill, shown = last[item.Name] = (saves.length >> 1) % 2 ? 0 : 1;
        saves.push(process.env.UNSAFE ? await saveUnsafe(file, item.Id, shown) : await saveItem(other, item.Id, shown));
    }
    await all;

    const end = performance.now(), after = [DRILL, TAPE].map(read);
    const back = done.counted + done.reconciled;
    const wanted = { out: drill.out + done.out - back - done.lost, lost: drill.lost + done.lost, tape: tape.Quantity - 2 * done.out + back };
    const found = { out: after[0].out, lost: after[0].lost, tape: after[1].Quantity };
    if (JSON.stringify(found) !== JSON.stringify(wanted)) problems.push(`drill and tape ${JSON.stringify(found)}, expected ${JSON.stringify(wanted)}: lost changes`);
    const sum = (sql, ...args) => db.prepare(sql).get(...args).n;
    const records = {
        out: sum('SELECT coalesce(sum(Quantity), 0) AS n FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL AND IsLost = 0', drill.Id),
        lost: sum('SELECT coalesce(sum(Quantity), 0) AS n FROM CheckoutRecords WHERE InventoryItemId = ? AND IsLost = 1', drill.Id),
        tape: START - sum(`SELECT coalesce(sum(CASE ChangeType WHEN 'Consume' THEN Quantity ELSE -Quantity END), 0) AS n FROM StockMovements WHERE InventoryItemId = ?`, tape.Id),
    };
    if (JSON.stringify(records) !== JSON.stringify(wanted)) problems.push(`records and ledger ${JSON.stringify(records)}, expected ${JSON.stringify(wanted)}`);
    const waiting = sum('SELECT count(*) AS n FROM KitCheckouts WHERE NeedsReconciliation = 1');
    if (waiting) problems.push(`${waiting} kits still wait for a count`);
    for (const item of after) if (item.shown !== last[item.Name]) problems.push(`public of ${item.Name} ${item.shown}, the last save was ${last[item.Name]}`);

    const rows = db.prepare('SELECT Kind, Name FROM Notifications WHERE Id > ?').all(mark);
    const queued = (kind, name) => rows.filter(r => r.Kind === kind && r.Name === name).length, sent = path => got.slice(seen).filter(r => r.path === path).length;
    const messages = [queued('event', 'kit.checkout'), queued('notice', 'checkout'), queued('notice', 'checkin'), queued('notice', 'lost')].join();
    if (messages !== [done.out, done.out, back, done.lost].join()) problems.push(`kit.checkout, checkout, checkin, lost: ${messages}, expected ${[done.out, done.out, back, done.lost]}`);
    const hooks = rows.filter(r => r.Kind === 'event').length, pushes = done.out + back + done.lost;
    while ((sent('/hook') < hooks || sent('/ntfy/race') < pushes) && performance.now() - end < WAIT_MS) await sleep(50);
    await sleep(300); // a delivery sent twice would come now, not in the next round
    if (sent('/hook') !== hooks || sent('/ntfy/race') !== pushes) problems.push(`${sent('/hook')} webhooks for ${hooks} events, ${sent('/ntfy/race')} pushes for ${pushes} notices; ${repeated(got.slice(seen))} webhooks came again with the same key`);
    db.close();
    for (const r of saves.filter(r => !/"success":true/.test(r.text)).slice(0, 3)) problems.push(`save ${r.status}: ${r.text.slice(0, 200)}`);
    const lastAnswer = Math.max(...answers.map(r => r.at)), during = saves.filter(r => r.at < lastAnswer).length;
    if ([...answers, ...saves].some(r => r.ms >= LIMIT_MS)) problems.push(`an answer took ${slowest([...answers, ...saves])} ms`);
    console.log(`round ${n}, kits: ${done.out} out, ${done.counted} back with a count, ${done.reconciled} counted later, ${done.lost} lost (max ${slowest(answers)} ms), ${saves.length} saves of the members by `
        + `${process.env.UNSAFE ? 'an unsafe writer' : 'the second process'}, ${during} of them before the last booking; tape ${tape.Quantity} -> ${found.tape}` + (problems.length ? `\n  FAIL ${problems.join('\n  FAIL ')}` : ' ok'));
    return { ok: problems.length === 0, during };
}
