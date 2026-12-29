// The lists while a lot is set aside in prepared orders (#454): as many statements for one piece as for many, and names with signs that mean something in a page or
// a file. What each list says of them: orders-readers.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { scanned } from '../src/stock/list.ts';
import { itemStatus } from '../src/stock/status.ts';
import { onPrepare } from './any-db.ts';
import { withOrdersOf, type Orders } from './order-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { sql } from './stock-helpers.ts';
import { justSent, NOW } from './step7-helpers.ts';
import { pieces } from './unit-helpers.ts';

const KEY = 'orders-lists-'.padEnd(43, 'k');
const LISTS = ['/Inventory', '/Inventory?state=aside', '/Reports?tab=checkout', '/Reports?tab=checkout&show=Prepared', '/Reports?tab=pieces', '/Reports?tab=stock', '/Reports?tab=inventory', '/Reports?tab=expiry',
    '/Reports?handler=ExportCheckoutsCsv', '/Reports?handler=ExportPiecesCsv', '/api/cost/valuation', '/', '/?todo=orders', '/Orders', '/Orders?show=ended', '/api/orders', '/api/orders?show=ended'];

function switchOn(s: Orders): void {
    for (const name of ['reports', 'cost', 'asset-number']) {
        sql(s.file, 'DELETE FROM AppSettings WHERE "Key" = ?', `module.${name}.enabled`);
        sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, 'true', '2026-01-01 00:00:00')", `module.${name}.enabled`);
    }
}
async function get(s: Orders, path: string, lang = 'en'): Promise<string> {
    const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: 'Admin', ...justSent(), [SHELL_HEADER]: encodeShell(shell({ user: {}, path: path.split('?')[0]!, returnUrl: '%2F' })) };
    const res = await createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => NOW }).request(path, { headers });
    assert.equal(res.status, 200, path);
    return res.text();
}

test('no list and no answer asks once for every piece or order: 24 of them take no more statements than two', async (t) => {
    const s = withOrdersOf(pieces(t));
    switchOn(s);
    const table = s.shelf('Table'), drill = s.drill('Drill', 60), glue = s.consumable('Glue', 60), units = Array.from({ length: 24 }, (_, i) => s.add(drill, `N${i}`));
    const fill = async (some: readonly number[]): Promise<void> => {
        for (const unit of some) {
            const order = await s.make({ forName: `Miller ${unit}`, locationId: table, reviewOn: '2026-12-01' });
            await s.aside(order, drill, 1, unit);
            await s.aside(order, drill, 1);
            await s.aside(order, glue, 1);
        }
    };
    const asked = async (body: () => unknown): Promise<number> => {
        let n = 0;
        const stop = onPrepare(() => { n++; });
        try { await body(); } finally { stop(); }
        return n;
    };
    const count = async (): Promise<Record<string, number>> => {
        const each: Record<string, number> = {};
        for (const path of LISTS) each[path] = await asked(() => get(s, path));
        each['label'] = await asked(() => s.read((db) => scanned(db, `LOC${String(table).padStart(5, '0')}`, true)));
        each['drill'] = await asked(() => s.read((db) => itemStatus(db, drill)));
        each['glue'] = await asked(() => s.read((db) => itemStatus(db, glue)));
        return each;
    };
    await fill(units.slice(0, 2));
    const few = await count();
    await fill(units.slice(2));
    const many = await count();
    for (const [list, n] of Object.entries(few)) assert.ok(many[list]! <= n, `${list}: ${n}, then ${many[list]}`);
    s.fits();
    s.sound();
});

for (const name of ['=1+1', '<b>x', 'Nr; "x"']) test(`an order for ${name} at a location with that name, with an item that is called so`, async (t) => {
    const s = withOrdersOf(pieces(t));
    switchOn(s);
    const table = s.shelf(name), item = s.drill(name, 3, name), unit = s.add(item, 'A1'), glue = s.consumable(`${name} glue`, 5), order = await s.make({ forName: name, locationId: table });
    await s.aside(order, item, 1, unit);
    await s.aside(order, item, 1);
    await s.aside(order, glue, 2);
    // In an answer a name is what it is
    const ref = { id: order, name, location: name }, said = JSON.stringify([s.read((db) => itemStatus(db, item)), s.read((db) => itemStatus(db, glue)), s.read((db) => scanned(db, `LOC${String(table).padStart(5, '0')}`, true))],
        (_, v: unknown) => (typeof v === 'bigint' ? Number(v) : v));
    assert.equal(said.split(JSON.stringify(ref)).length - 1, 3, said);
    assert.ok(said.includes(JSON.stringify([{ id: order, name, pieces: 4, reviewOn: '2027-01-20' }])), said);
    await s.make({ forName: name, locationId: table, reviewOn: '2026-12-01' });    // its day has come, for the dashboard
    // In a page it is text
    for (const path of LISTS.filter((p) => !p.includes('handler=') && !p.startsWith('/api'))) for (const lang of ['en', 'de']) {
        const page = await get(s, path, lang);
        if (name !== '=1+1') assert.ok(!page.includes(name), path);
        if (path.startsWith('/?') || path === '/') assert.ok(page.includes(`href="/Orders?open=${order + 1}"`), path);
    }
    // In a file it is one cell, and nothing a table reckons with
    const cell = name === '=1+1' ? "'=1+1" : name.includes('"') ? '"Nr; ""x"""' : name;
    for (const lang of ['en', 'de']) {
        const file = await get(s, '/Reports?handler=ExportPiecesCsv', lang), comma = lang === 'en' ? ',' : ';';
        const line = file.split('\n').find((l) => l.includes(`${comma}A1${comma}`))!;
        assert.ok(line.includes(cell) || line.includes(`"${cell}"`), line);
        assert.ok(line.includes(`${comma}Prepared${comma}Prepared order ${order}${comma}`), line);
    }
    s.fits();
    s.sound();
});
