// The full-text search (#237, modules/search): what is found and in which order, each switch of the module, what stays out of the
// index, and the search of before while the module is off or its index is not there. How the index is kept is in search-index.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchLogIn } from '../src/activity/text.ts';
import { SERVER } from '../src/audit/who.ts';
import { all, run } from '../src/db/db.ts';
import { holdWrites, releaseWrites } from '../src/lib/db-access.ts';
import { findItems, nearest } from '../src/modules/search/find.ts';
import { fold, isLong, wordsOf } from '../src/modules/search/fold.ts';
import { searchItems } from '../src/stock/list.ts';
import { accessTo } from './any-db.ts';
import { indexState } from './db-helpers.ts';
import { fill, LATER, mass, PLACES, ready, searchDb } from './search-helpers.ts';
import { addItem, CONSUMABLE } from './stock-read-helpers.ts';
import { sql, stepApp, stepDb } from './step7-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

searchLogIn(repositoryTexts()); // as at the start (start-parts.ts)

test('folding: case, umlauts, accents, compatible characters; the words of a query', () => {
    for (const [text, want] of [['Überkabel', 'uberkabel'], ['ÉCLAIR à la', 'eclair a la'], ['5 m²', '5 m2'], ['Straße', 'strasse'], ['STRASSE', 'strasse'], ['Łódź', 'lodz'], ['Øre Æ', 'ore ae'],
        ['ﬁn', 'fin'], ['ΟΔΟΣ', 'οδοσ'], ['οδος', 'οδοσ'], ['İstanbul', 'istanbul'], ['u\u0308ber', 'uber'], ['', '']] as const) assert.equal(fold(text), want, text);
    for (const text of ['ΟΔΟΣ Straße İ ﬁ ½ ㎡ ǅ', 'Ⅷ ﷺ', '\u1e9b\u0323']) assert.equal(fold(fold(text)), fold(text), text);
    assert.deepEqual(wordsOf(' Kabel  ROT\tkabel\nlang '), ['kabel', 'rot', 'lang']);
    assert.deepEqual([wordsOf(' '), wordsOf(''), wordsOf('\u0301'), wordsOf('a\0b')], [[], [], [], ['a', 'b']]);
    assert.equal(wordsOf(Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ')).length, 32);
    assert.deepEqual(['ab', 'abc', '😀😀', '😀😀😀'].map(isLong), [false, true, false, true]);
});

test('each place is searched, and a word that is in one place only finds that item', async (t) => {
    const { found } = await searchDb(t, 'sds');
    const only: Record<string, number> = {
        zebraname: PLACES.name, uberkabel: PLACES.name, ZEBRASKU: PLACES.sku, zebraplace: PLACES.location, zebratext: PLACES.description, zebracategory: PLACES.category, zebratag: PLACES.tag,
        zebrashelf: PLACES.shelf, zebraproduct: PLACES.product, zebrabrand: PLACES.product, zebraabout: PLACES.product, zebrachemical: PLACES.hazard, '64-17-5': PLACES.hazard,
        zebraserial: PLACES.serial, zebraborrower: PLACES.borrower, zebrajob: PLACES.borrower, zebranote: PLACES.borrower, zebrafirst: PLACES.client, 'zebrafirst zebralast': PLACES.client,
        zebranumber: PLACES.client, zebrakitter: PLACES.kit, zebrakitnote: PLACES.kit,
    };
    for (const [word, id] of Object.entries(only)) assert.deepEqual(found(word), [id], word);
});

test('what no role may read here, and what is over, is in no index', async (t) => {
    const { found, set, db } = await searchDb(t, 'sds');
    await set('search.closed', true);
    await set('search.log', true);
    await set('search.similar', false);
    for (const word of ['zebrasecret', 'zebrastreet', '0815zebraphone', 'zebra@mail', '1990-01-02', '1990', 'zebragone', 'zebraformer', 'zebraended', 'zebraoldjob', 'zebracheck', 'zebralogone', 'in check'])
        assert.deepEqual(found(word), [], word);
    const text = db.read((d) => JSON.stringify([all(d, 'SELECT * FROM SearchItems'), all(d, 'SELECT * FROM SearchCheckouts')]));
    for (const secret of ['secret', 'street', 'phone', '@', '1990']) assert.ok(!text.includes(secret), secret);
    assert.ok(text.includes('zebraended'));
});

test('several words in any order and in different places, parts of words, short ones, signs', async (t) => {
    const { found, db, set } = await searchDb(t);
    await set('search.similar', false);
    for (const [query, want] of [['kabel zebraname', [1]], ['ZEBRANAME ÜBERKABEL', [1]], ['ubErkab', [1]], ['berkab nam', [1]], ['m2', [1]], ['m²', [1]], ['5 m2 zebra', [1]], ['ku zebra', [2]], ['s-4 text', [4]],
        ['zebraname zebrasku', []], ['kabel, 5', [1]], ['zebraserial s-10', [10]]] as const) assert.deepEqual(found(query), want, query);
    // Nothing of a query is syntax
    for (const query of ['"', '""" OR x', 'zebra*', 'Name:zebra', '{Name}', '(zebra', 'zebra)', 'zebra AND', 'NEAR(a b)', '-zebra', '^zebra', "'; --", '%', '_', 'a\0b', '\0', '\ud800', '\ud800\ud800\ud800', '😀'])
        assert.ok(Array.isArray(found(query)) || found(query) === null, query);
    assert.equal(found('  '), null, 'no word: the search of before');
    db.read((d) => assert.equal(searchItems(d, 'kabel zebraname').length, 0));
});

test('the best first: the order of the desk field for the whole text, then for the words, then a hit in the name', async (t) => {
    const file = stepDb(t, 'kits');
    for (const [id, Name, SKU, Description] of [[1, 'Netzkabel rot', 'N-1', null], [2, 'Kabel rot', 'N-2', null], [3, 'Rotes Kabel', 'N-3', null], [4, 'Zange', 'kabel rot', null], [5, 'Hammer', 'N-5', 'Kabel in Rot'], [6, 'Kabel rot lang', 'N-6', null]] as const)
        addItem(file, id, CONSUMABLE, { Name, SKU, Description });
    const { call } = stepApp(file);
    const ids = async (query: string): Promise<number[]> => (await (await call(`/api/inventory/search?${query}`)).json() as { id: number }[]).map((r) => r.id);
    await accessTo(file).write(SERVER, () => undefined);
    assert.deepEqual(await ids('q=Kabel%20rot&limit=50'), [4, 2, 6, 3, 1, 5]);
    assert.deepEqual(await ids('q=rot%20kabel&limit=2'), (await ids('q=rot%20kabel&limit=50')).slice(0, 2));
    assert.deepEqual((await ids('q=kabel%20rot')).toSorted(), [1, 2, 4, 6], 'without a limit as ever: the text as a whole');
    // A word that comes twice is twice in the text that is compared with the SKU
    addItem(file, 20, CONSUMABLE, { Name: 'A', SKU: '10' });
    addItem(file, 21, CONSUMABLE, { Name: 'B', SKU: '10 10' });
    await accessTo(file).write(SERVER, () => undefined);
    assert.deepEqual([await ids('q=10%20%2010&limit=9'), await ids('q=10&limit=9')], [[21, 20], [20, 21]]);
});

test('among equally good hits the place of the word counts: the name and a number, then what describes the item, then a note', async (t) => {
    const { best, write } = await searchDb(t);
    // In the middle of a word, so that no other rule tells them apart; the names would put them the other way round
    // A few words are weighed by the database, more of them in the code: MANY are the same place in the same word
    const MANY = 'qua uar ark qu ua rk';
    for (const [id, name] of [[60, 'e'], [61, 'd'], [62, 'c'], [63, 'b xquark'], [64, 'a']] as const)
        await write("INSERT INTO InventoryItems (Id, Name, SKU, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType) VALUES (?, ?, ?, 1, 0, 0, 0, 0, 'x', 'x', 1, 1)", id, name, `T-${id}`);
    await write("UPDATE InventoryItems SET Name = 'xquark b' WHERE Id = 63");
    await write("INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (62, 'xquark c', 'xquark c', 'x')");
    await write("UPDATE InventoryItems SET Location = 'xquark a' WHERE Id = 64");
    await write("INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (61, 'xquark d', 1, 'x', 0)");
    await write("INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, Notes) VALUES (60, 'x', 1, 'x', 0, 'xquark e')");
    for (const query of ['quark', MANY]) assert.deepEqual(best(query), [63, 62, 64, 61, 60], query);
    // The same for what a word finds only by the places around the item: its own words count as ever
    await write("INSERT INTO Locations (Id, Name) VALUES (20, 'Kellerregal')");
    await write("INSERT INTO Locations (Id, Name, ParentId) VALUES (21, 'Schachtel', 20)");
    await write("UPDATE InventoryItems SET Location = 'Schachtel' WHERE Id IN (60, 61, 63)");
    assert.deepEqual(best('kellerregal quark'), [63, 61, 60]);
    assert.deepEqual(best('quark kellerregal', 2), [63, 61]);
    // The sign that stands between the columns where they are weighed, in a text of an item: it is no other column
    await write('UPDATE InventoryItems SET Description = ? WHERE Id = 64', `a${'\x1fxquark'.repeat(12)}`);
    for (const query of ['quark', MANY]) assert.deepEqual(best(query), [63, 62, 64, 61, 60], query);
});

test('a table of searches: the same items in the same order with every database, whatever is typed', async (t) => {
    const { best, write } = await searchDb(t, 'sds');
    for (const [id, name, parent] of [[30, 'Halle West', null], [31, 'Regal 9', 30], [32, 'Kiste 100 %', 31]] as const) await write('INSERT INTO Locations (Id, Name, ParentId) VALUES (?, ?, ?)', id, name, parent);
    for (const [id, name, sku, location, description] of [
        [100, 'Kabel rot', 'K-1', null, null], [101, 'Netzkabel rot', 'NK-1', 'Regal 9', null], [102, 'Rotes Kabel 5 m²', 'K-20', 'Kiste 100 %', null], [103, 'Trommel', 'K_1', null, 'für Kabel in rot, blau und grün'],
        [104, 'Schraube M4 x 20', '036000291452', 'Kiste 100 %', 'verzinkt'], [105, 'Schraube M4x20', '0036000291452', 'Halle West', 'Edelstahl'], [106, 'Übergangsstück', 'C%D', null, '100 % dicht'],
        [107, 'Handschuh "Größe L"', "O'NEIL", 'Regal 9', null], [108, 'Müller\\Pfad', 'a_b', null, 'Straße'], [109, 'kabel rot', 'Z-9', null, null], [110, 'Kabel', 'Z-8', null, 'rot'], [111, 'Öl 5W-40', 'OEL', 'Halle West', 'für Rotkabel'],
    ] as const) await write(`INSERT INTO InventoryItems (Id, Name, SKU, Location, Description, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType)
        VALUES (?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 'x', 'x', 1, 0)`, id, name, sku, location, description);
    const searches: Record<string, readonly number[]> = {
        'kabel': [110, 100, 109, 102, 101, 1, 111, 103], 'rot kabel': [100, 109, 102, 101, 110, 111, 103], 'kabel rot': [100, 109, 102, 101, 110, 111, 103],
        'KABEL  ROT': [100, 109, 102, 101, 110, 111, 103], 'rotes': [102], 'rot': [102, 100, 109, 101, 110, 111, 103], 'ro': [102, 100, 109, 101, 103, 107, 110, 111, 11, 8],
        'k': [102, 100, 103, 110, 109, 101, 2, 106, 1, 13, 111, 104], 'k-': [100, 102, 101], 'k-1': [100, 101], 'K_1': [103], '_': [108, 103], '%': [106, 102, 104], '100 %': [106, 102, 104],
        'c%d': [106], 'a_b': [108], 'schraube': [104, 105], 'm4': [104, 105], 'm4 x': [104, 105], 'm4x20': [105], 'schraube 20 verzinkt': [104], '036000291452': [104, 105],
        '0036000291452': [105, 104], 'schraube 0036000291452': [105, 104], '036000291453': [], 'übergang': [106], 'ubergang': [106], 'ÜBERGANGSSTÜCK': [106], 'größe': [107], 'grosse': [107],
        'strasse straße': [108], 'müller\\pfad': [108], '\\': [108], '"': [107], '"größe l"': [107], 'o\'neil': [107], '\'': [107], 'halle': [111, 105, 107, 101, 102, 104],
        'halle schraube': [105, 104], 'west regal': [107, 101, 102, 104], 'kiste 5': [102, 104], 'regal 9 rot': [101, 102], 'halle west kabel m2': [102], 'öl': [111], 'ol 5w': [111],
        'kabeel': [1, 100, 101, 102, 103, 109, 110, 111], 'schruabe': [104, 105], 'netzkable rot': [101], 'handschuhe': [107], 'ubergangstueck': [106], 'schraubbe m5': [],
        'zebra': [2, 1, 10, 11, 13, 3, 4, 5, 6, 7, 12, 8, 9], 'zebra e': [2, 10, 11, 1, 13, 3, 4, 5, 6, 7, 12, 8, 9], 'ebra zeb': [2, 1, 10, 11, 13, 3, 4, 5, 6, 7, 12, 8, 9], '64-17': [9],
        'x': [104, 105, 4], '😀': [], 'kabel kabel kabel ': [110, 100, 109, 101, 102, 1, 111, 103], 'rot blau gruen': [103], 'NEAR(rot kabel)': [], 'a b c d e': [106, 105, 8],
        'i t e m 1': [10, 12, 13, 11, 14, 15, 103, 9, 102, 104], 'k a b e l r o t s u m 1 2 3 4 5 6 7 8 9 0 - x y z w v g h i j': [],
    };
    const answers = Object.fromEntries(Object.keys(searches).map((query) => [query, best(query)]));
    assert.deepEqual(answers, searches);
    assert.ok(Object.keys(searches).length >= 40);
});

test('each switch: on finds what is only there, off does not; at once, without a new index', async (t) => {
    const { found, set, file } = await searchDb(t, 'sds');
    await set('search.similar', false);
    const switches: [key: string, words: string[], id: number][] = [
        ['search.product', ['zebraproduct', 'zebrabrand'], PLACES.product], ['search.hazard', ['zebrachemical', '64-17-5', '64'], PLACES.hazard], ['search.serials', ['zebraserial'], PLACES.serial],
        ['search.checkouts', ['zebraborrower', 'zebrajob', 'zebranote'], PLACES.borrower], ['search.checkouts', ['zebranumber'], PLACES.client],
        // A module that is off takes its switch along
        ['lookup.enabled', ['zebraproduct'], PLACES.product], ['sds.enabled', ['zebrachemical'], PLACES.hazard], ['jobs.enabled', ['zebrajob'], PLACES.borrower],
    ];
    for (const [key, words, id] of switches) {
        await set(key, false);
        const before = indexState(file);
        for (const word of words) assert.deepEqual(found(word), [], `${key} off: ${word}`);
        assert.deepEqual(found('zebraname'), [1]);
        await set(key, true);
        for (const word of words) assert.deepEqual(found(word), [id], `${key} on: ${word}`);
        assert.deepEqual(indexState(file), before);
    }
});

test('a word that is a product code finds both of its forms, the one that was asked for first', async (t) => {
    const { best, found, set, write, db } = await searchDb(t), upc = '036000291452', ean = `0${upc}`;
    for (const [id, name, sku] of [[60, 'Drill', upc], [61, 'Axe', ean], [62, `Box of ${upc}`, 'B-1'], [63, 'Saw', '036000291453']] as const)
        await write("INSERT INTO InventoryItems (Id, Name, SKU, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType) VALUES (?, ?, ?, 1, 0, 0, 0, 0, 'x', 'x', 1, 1)", id, name, sku);
    assert.deepEqual([found(ean), found(upc), best(ean)[0], best(upc)[0]], [[60, 61, 62], [60, 61, 62], 61, 60]);
    assert.deepEqual([best(`drill ${ean}`), best(ean, 1)], [[60], [61]], 'beside another word, and only as many as are asked for');
    assert.deepEqual([found('0036000291453'), found('0036000291453 saw')], [[], []], 'no check digit');
    // The search of before finds the same ones, also without a limit, as after the scan of a code nobody has
    const whole = (query: string): number[] => db.read((d) => searchItems(d, query).map((row) => (row as { id: number }).id)).sort((a, b) => a - b);
    assert.deepEqual([whole(ean), whole(upc)], [[60, 61, 62], [60, 61, 62]]);
    await set('search.enabled', false);
    assert.deepEqual([best(ean).toSorted(), best(ean)[0], best(upc)[0]], [[60, 61, 62], 61, 60]);
});

test('similar words: only when nothing is found, only for words with letters, only while the switch is on', async (t) => {
    const { best, set, db } = await searchDb(t), { call } = stepApp(db.place);
    for (const word of ['zebranmae', 'zebrname', 'zebrannames', 'uberkabbel', 'Überkbel']) assert.equal(best(word)[0], 1, word);
    assert.deepEqual(best('zebraname'), [1]);
    for (const word of ['zbrame', 'zebrasku-3', '64-17-6', 'nme', 'xylophon']) assert.deepEqual(best(word), [], word);
    assert.equal(best('zebranmae 5')[0], 1);
    assert.deepEqual(best('zebranmae 7'), [], 'a number is compared exactly');
    const rows = async (q: string): Promise<{ id: number; similar?: boolean }[]> => await (await call(`/api/inventory/search?q=${q}&limit=9`)).json() as never;
    assert.ok((await rows('zebranmae')).every((r) => r.similar === true));
    assert.deepEqual((await rows('zebraname')).map((r) => [r.id, 'similar' in r]), [[1, false]]);
    await set('search.similar', false);
    assert.deepEqual(best('zebranmae'), []);
});

test('similar words: a text of a length nobody types finds none, and only the beginning of an item is compared', async (t) => {
    const { best, write } = await searchDb(t);
    // Each with one mistake
    const wrong = Array.from('zebraname', (_, i) => `${'zebraname'.slice(0, i)}x${'zebraname'.slice(i + 1)}`);
    assert.deepEqual([best(wrong.slice(0, 6).join(' ')), best(wrong.join(' '))], [[1], []]);
    // The longest a request can carry, on more items with more text than are looked at: this took half a minute without a limit
    await write("UPDATE InventoryItems SET Description = 'zebra ' || Id || ?", ' zebraname'.repeat(4000));
    const began = performance.now();
    assert.deepEqual(best('zebranamx'.repeat(900)), []);
    assert.ok(performance.now() - began < 10_000);
    await write('UPDATE InventoryItems SET Description = ? WHERE Id = 3', `${'abc '.repeat(1000)}xylophon`);
    assert.deepEqual([best('xylophon'), best('xylofphon')], [[3], []], 'far behind: exactly only');
    await write("UPDATE InventoryItems SET Description = 'abc xylophon' WHERE Id = 3");
    assert.deepEqual(best('xylofphon'), [3]);
});

test('similar words: the 300 items with the most parts of the word in common are looked at, those with as many by Id', async (t) => {
    const { best, write, file } = await searchDb(t);
    /** Items with this name and the Ids from one to another */
    const add = (from: number, to: number, name: string): Promise<unknown> => write(`INSERT INTO InventoryItems (Id, Name, SKU, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType)
        WITH RECURSIVE "n" ("i") AS (SELECT ${from} UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < ${to}) SELECT "i", '${name}', 'T-' || "i", 1, 0, 0, 0, 0, 'x', 'x', 1, 0 FROM "n"`);
    // The parts of schruabe: sch chr hru rua uab abe. The first 400 have one of them and are not similar, the three behind them have two, two and three, each with one mistake
    await add(1000, 1399, 'sch');
    await add(5000, 5001, 'Schraube');
    await add(5002, 5002, 'Schruobe');
    await ready(file);
    assert.deepEqual(best('schruabe'), [5002, 5000, 5001]);
    // 298 with four, not similar either: beside them there is room for two
    await add(2000, 2297, 'hru - - rua - - uab - - abe');
    await ready(file);
    assert.deepEqual(best('schruabe'), [5002, 5000]);
});

test('the distance of a word to the nearest part of a text', () => {
    for (const [word, text, want] of [['kabel', 'ein netzkabel', 0], ['kable', 'kabel', 1], ['kbel', 'kabel', 1], ['kaabel', 'kabel', 1], ['kobel', 'kabel', 1], ['', 'x', 0], ['abc', '', 3], ['schraube', 'schrabue m4', 1]] as const)
        assert.equal(nearest(word, text), want, `${word} in ${text}`);
});

test('what is in a box is found by the places around it, every word somewhere, and moving the box writes nothing to the index (#23)', async (t) => {
    const { file, db, best, found, write } = await searchDb(t);
    for (const [id, name] of [[20, 'Kellerregal Süd'], [21, 'Kiste 7'], [22, 'Schachtel']] as const) await write('INSERT INTO Locations (Id, Name) VALUES (?, ?)', id, name);
    await write("UPDATE InventoryItems SET Location = 'Schachtel' WHERE Id = 1");
    await write("UPDATE InventoryItems SET Location = 'Kellerregal Süd' WHERE Id = 2");
    await write('UPDATE ItemUnits SET LocationId = 22 WHERE InventoryItemId = 10');
    await ready(file);
    assert.deepEqual([found('kellerregal'), found('schachtel')], [[2], [1, 10]]);
    const index = indexState(file);
    await write('UPDATE Locations SET ParentId = 21 WHERE Id = 22');
    await write('UPDATE Locations SET ParentId = 20 WHERE Id = 21');
    assert.deepEqual(indexState(file), index);
    assert.deepEqual([found('kellerregal'), found('KELLERREGAL sud'), found('kiste'), found('schachtel')], [[1, 2, 10], [1, 2, 10], [1, 10], [1, 10]]);
    assert.deepEqual([found('zebraname kellerregal'), found('zebraserial 7 süd'), found('zebraname zebrasku-2'), found('kellerregal nothing-5')], [[1], [10], [], []], 'one word there and one of the item');
    assert.deepEqual([best('kellerregal')[0], best('kellerregal').toSorted((a, b) => a - b), best('kellerregal', 1)], [2, [1, 2, 10], [2]], 'after what lies there itself, each once');
    // Short words and long ones, each there or in the item, in two places that are not the same
    for (const [query, ids] of [['7 5', [1]], ['7 sud ke', [1, 10]], ['5 ke kiste zebraname', [1]], ['m2 kellerregal zz', []], ['zz 7 ke', []], ['kiste 2 ke', [1]], ['kiste 9 ke', []]] as const) assert.deepEqual(found(query), ids, query);
    // Nothing else runs meanwhile, so many words cost no more statements than one
    const statements = (query: string): number => db.read((d) => {
        let n = 0;
        const counted = new Proxy(d, { get: (on, name) => { if (name === 'prepare') n++; const value: unknown = Reflect.get(on, name); return typeof value === 'function' ? value.bind(on) : value; } });
        findItems(counted, query);
        return n;
    });
    assert.equal(statements('k i s t e 7 l r g ke er kiste kellerregal'), statements('kiste'));
    await write('UPDATE ItemUnits SET RetiredAt = ? WHERE InventoryItemId = 10', LATER);
    await write('UPDATE Locations SET ParentId = NULL WHERE Id = 21');
    await ready(file);
    assert.deepEqual([found('kellerregal'), found('kiste')], [[2], [1]]);
});

test('the filter of the Inventory page gets the items its search shows', async (t) => {
    const { file, set } = await searchDb(t), { call } = stepApp(file);
    const items = async (q: string, roles = 'Viewer'): Promise<unknown> => (await call(`/api/search/items?q=${encodeURIComponent(q)}`, { roles })).json();
    assert.deepEqual(await items('ZEBRABORROWER zebranote'), { ids: [PLACES.borrower], similar: false });
    assert.deepEqual(await items('zebrabrnad', 'Staff'), { ids: [PLACES.product], similar: true });
    assert.deepEqual([await items('xylophon'), await items(' ')], [{ ids: [], similar: false }, { ids: null, similar: false }]);
    assert.equal(((await items('e')) as { ids: number[] }).ids.length, 15, 'all of them, without a limit');
    assert.equal((await call('/api/search/items?q=x', { roles: null })).status, (await call('/api/search/past?q=x', { roles: null })).status);
    await set('search.enabled', false);
    assert.equal((await call('/api/search/items?q=zebra')).status, 404);
});

test('the module off: the answers of before, byte for byte, on every way to the search', async (t) => {
    t.after(releaseWrites);
    const { file, set } = await searchDb(t);
    await set('search.enabled', false);
    assert.deepEqual(indexState(file), { parts: [], queue: 0, items: 0, checkouts: 0, log: 0 });
    const off = stepApp(file);
    const queries = ['zebra', 'Überkabel', 'uberkabel', 'zebraname 5', 'zebranmae', 'ZEBRASERIAL', 'm²', '%'];
    // The rule of before: the whole text in one place, umlauts and accents count
    const ids = async (q: string, more: string): Promise<number[]> => (await (await off.call(`/api/inventory/search?q=${encodeURIComponent(q)}${more}`)).json() as { id: number }[]).map((r) => r.id);
    for (const q of queries) assert.deepEqual((await ids(q, '&limit=50')).toSorted(), (await ids(q, '')).toSorted(), q);
    assert.deepEqual([await ids('zebraname überkabel', '&limit=50'), await ids('berkabel, 5', '&limit=50'), await ids('uberkabel', '&limit=50'), await ids('zebraname 5', '&limit=50'), await ids('zebranmae', '&limit=50')], [[], [1], [], [], []]);
    assert.equal((await off.call('/api/search/past?q=zebra')).status, 404);
    // The first page of the search while the module is on, but nothing is indexed yet, nor can it be: the same answers
    holdWrites();
    sql(file, "UPDATE AppSettings SET Value = 'true' WHERE Key = 'module.search.enabled'");
    for (const q of queries) assert.deepEqual((await ids(q, '&limit=50')).toSorted(), (await ids(q, '')).toSorted(), `${q}, not ready`);
});

test('without a limit, for a scan and in the Public API nothing changes', async (t) => {
    const { file, set } = await searchDb(t), { call } = stepApp(file);
    const paths = ['/api/inventory/search?q=zebraname%205&limit=9&whole=true', '/api/inventory/search?q=zebranmae&limit=9&whole=true', '/api/inventory/search?q=zebra', '/api/inventory/search?q=kabel%20zebraname', '/api/scan?code=zebraname', '/api/scan?code=ZEBRASKU-2', '/api/scan?code=ZEBRASERIAL-1'];
    const answers = async (): Promise<string[]> => Promise.all(paths.map(async (path) => (await call(path)).text()));
    const on = await answers();
    await set('search.enabled', false);
    assert.deepEqual(await answers(), on);
    assert.deepEqual([on[0], on[1], on[3]], ['[]', '[]', '[]']);
    assert.equal((await call('/api/inventory/search?q=zebra&limit=9&whole=x')).status, 400);
});

test('closed checkouts and the log: groups of their own, only while their switch is on, and only for who may see them', async (t) => {
    const { file, set } = await searchDb(t), { call } = stepApp(file);
    type Past = { on: boolean; checkouts: { id: number; itemId: number; standing: string }[] | null; log: { id: number; day: string }[] | null };
    const past = async (q: string, roles: string): Promise<Past> => await (await call(`/api/search/past?q=${q}`, { roles })).json() as Past;
    const seen = async (q: string, roles: string) => { const p = await past(q, roles); return [p.on, p.checkouts?.map((r) => r.id) ?? null, p.log?.map((r) => r.id) ?? null]; };
    assert.deepEqual(await seen('zebra', 'Admin'), [false, null, null]);
    await set('search.closed', true);
    assert.deepEqual(await seen('zebraended', 'Admin'), [true, [4, 3], null]);
    assert.deepEqual(await seen('zebraoldjob', 'Admin'), [true, [4], null]);
    assert.deepEqual(await seen('zebraborrower', 'Admin'), [true, [], null], 'one that is out is not among them');
    assert.deepEqual(await seen('zebraended', 'Staff'), [true, [4], null], 'only the checkouts of a client, which its window lists for everybody');
    await set('search.log', true);
    for (const role of ['Admin', 'Manager', 'Viewer']) assert.deepEqual(await seen('zebralog', role), [true, [], [2, 1]], role);
    assert.deepEqual(await seen('zebralog', 'Staff'), [true, [], null]);
    assert.deepEqual(await seen('%20', 'Admin'), [true, null, null]);
    const { checkouts } = await past('zebraendedtoo', 'Viewer'), { log } = await past('zebralogone', 'Viewer');
    assert.deepEqual([checkouts![0]!.itemId, checkouts![0]!.standing, log![0]!.day], [14, 'Returned', '2026-01-05']);
    await set('jobs.enabled', false);
    assert.deepEqual(await seen('zebraoldjob', 'Admin'), [true, [], []]);
    await set('reports.enabled', false);
    assert.deepEqual([await seen('zebraended', 'Admin'), await seen('zebralog', 'Admin')], [[true, [4], null], [true, [], null]]);
    assert.equal((await call('/api/search/past?q=x', { roles: null })).status, (await call('/api/inventory/search?q=x', { roles: null })).status);
    // They are never among the items
    assert.deepEqual(await (await call('/api/inventory/search?q=zebralogone&limit=9')).json(), []);
});

test('closed checkouts and the log: five of each, the newest first', async (t) => {
    const { file, set, write } = await searchDb(t), { call } = stepApp(file);
    await set('search.closed', true);
    await set('search.log', true);
    for (let i = 0; i < 7; i++) {
        await write("INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost) VALUES (?, 14, 'Quagga', 1, '2026-01-05 08:00:00', '2026-01-06 08:00:00', 0)", 100 + i);
        await write("INSERT INTO ActivityLogs (Id, UserId, Username, Action, EntityType, EntityId, Details, Timestamp) VALUES (?, 1, 'alex', 'Updated', 'Item', 1, 'quagga', '2026-01-05 08:00:00')", 100 + i);
    }
    const past = await (await call('/api/search/past?q=quagga')).json() as Record<'checkouts' | 'log', { id: number }[]>;
    for (const group of [past.checkouts, past.log]) assert.deepEqual(group.map((r) => r.id), [106, 105, 104, 103, 102]);
});

test('the log: an entry is found by its words in either language, and shown in that of the page', async (t) => {
    const { file, set, write } = await searchDb(t), { call } = stepApp(file);
    await set('search.log', true);
    await write("INSERT INTO ActivityLogs (Id, UserId, Username, Action, EntityType, EntityId, Details, Timestamp) VALUES (200, 1, 'alex', 'CheckOut', 'Item', 1, ?, '2026-01-05 08:00:00')", "'Max' checked out 2x 'Quaggabohrer'");
    const lines = async (q: string, culture: string): Promise<unknown> => (await (await call(`/api/search/past?q=${q}`, { culture })).json() as { log: { details: string }[] }).log.map((r) => r.details);
    for (const q of ['quaggabohrer%20ausgeliehen', 'quaggabohrer%20checked%20out']) {
        assert.deepEqual(await lines(q, 'de'), ['„Max“ hat 2x „Quaggabohrer“ ausgeliehen'], q);
        assert.deepEqual(await lines(q, 'en'), ["'Max' checked out 2x 'Quaggabohrer'"], q);
    }
    assert.deepEqual(await lines('quaggabohrer%20zurückgegeben', 'de'), []);
});

test('a piece written off in check: the group names the check place as the report does, in the language and under its name of now', async (t) => {
    const { file, set, write } = await searchDb(t), { call } = stepApp(file);
    await set('search.closed', true);
    await write("UPDATE CheckoutRecords SET IsLost = 0, CheckedInAt = '2026-01-06 08:00:00', WrittenOffAt = '2026-01-07 08:00:00' WHERE Id = 5");
    const holders = async (q: string, culture = 'en'): Promise<string[]> => ((await (await call(`/api/search/past?q=${q}`, { culture })).json()) as { checkouts: { checkedOutBy: string }[] }).checkouts.map((r) => r.checkedOutBy);
    assert.deepEqual([await holders('zebracheck'), await holders('zebracheck', 'de')], [['In check: Zebracheck'], ['In Prüfung: Zebracheck']]);
    await write("UPDATE Locations SET Name = 'Quaggacheck' WHERE Id = 2");
    assert.deepEqual([await holders('zebracheck'), await holders('quaggacheck')], [[], ['In check: Quaggacheck']]);
    await write('UPDATE CheckRecords SET LocationId = NULL WHERE CheckoutRecordId = 5');
    assert.deepEqual(await holders('quaggacheck'), []);
});

test('a site hosted for others keeps the entries of the first admin to itself', async (t) => {
    const { file, set } = await searchDb(t), { call } = stepApp(file);
    await set('search.log', true);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'True';
    t.after(() => void delete process.env['PROFESSIONAL_SERVICES_HOSTED']);
    const { log } = await (await call('/api/search/past?q=zebralog')).json() as { log: { id: number }[] };
    assert.deepEqual(log.map((r) => r.id), [2]);
});

test('a new switch or a new module: made in the background, with the search of before until then', async (t) => {
    const file = stepDb(t, 'jobs');
    fill(file);
    mass(file, 100, 899);
    const { call } = stepApp(file), db = accessTo(file);
    const ids = async (q: string): Promise<number> => (await (await call(`/api/inventory/search?q=${q}&limit=50`)).json() as unknown[]).length;
    await db.write(SERVER, () => undefined);
    assert.ok(indexState(file).queue > 0);
    assert.deepEqual([await ids('Teil%20100'), await ids('Mass%20100')], [0, 1], 'the search of before');
    await db.write(SERVER, (d) => run(d, "UPDATE InventoryItems SET Name = 'Changed meanwhile' WHERE Id = 899"));
    await ready(file);
    assert.deepEqual([await ids('Teil%20100'), await ids('meanwhile%20chang'), await ids('teil%20899')], [1, 1, 0]);
    assert.equal(indexState(file).items, 815);
});
