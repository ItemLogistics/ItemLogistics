// The shared label sizes (src/modules/labels, #14): what parseSizes takes and refuses, each rule at its limits; the row
// of AppSettings as it is read and saved; and POST /api/label-sizes with its roles, its answers in both languages, and
// the refusal of a save made from an older page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import {
    KEY, MAX_MM, MIN_MM, NONE, parseSizes, readSizes, saveSizes, sizeOf, type LabelSizes,
} from '../src/modules/labels/sizes.ts';
import { MAX_BODY } from '../src/modules/labels/routes.ts';
import { answer, JSON_TYPE, NOW, rows, setting, sql, stepApp, stepDb, type Call } from './step7-helpers.ts';

const SMALL = { name: 'Small', width: 62, height: 29 }, BOX = { name: 'Box', width: 100, height: 60 };
const given = (sizes: unknown = [SMALL, BOX], more: Record<string, unknown> = {}) =>
    ({ sizes, locations: null, uncategorized: null, categories: {}, ...more });
const parsed = (value: unknown): LabelSizes => {
    const result = parseSizes(value);
    assert.ok(!('text' in result), JSON.stringify(result));
    return result;
};
const named = (name: unknown) => parseSizes(given([{ ...SMALL, name }]));
const INVALID = { text: 'invalid' };
const stored = (file: string) => rows(file, 'SELECT Id, Value, UpdatedAt FROM AppSettings WHERE Key = ?', KEY);
const read = (file: string) => dbAccess(file).read(readSizes);

test('sizes, names and references in their canonical form; other fields are ignored', () => {
    assert.deepEqual(parsed(given([])), NONE);
    const all = given([{ height: 29, more: 1, name: ' Small\t', width: 62.04 }, BOX],
        { locations: 'Box', uncategorized: ' Small', categories: { 12: 'Box', 3: 'Small' }, rev: 'x' });
    assert.equal(JSON.stringify(parsed(all)), '{"sizes":[{"name":"Small","width":62,"height":29},{"name":"Box","width":100,"height":60}],'
        + '"locations":"Box","uncategorized":"Small","categories":{"3":"Small","12":"Box"}}');
    assert.deepEqual(parsed(parsed(all)), parsed(all));
});

test('width and height: numbers from 15 to 200 mm after rounding to 0.1', () => {
    for (const [value, mm] of [[14.95, 15], [15, 15], [62.25, 62.3], [200, 200], [200.04, 200]] as const) {
        assert.equal(parsed(given([{ ...SMALL, width: value }])).sizes[0]!.width, mm, String(value));
        assert.equal(parsed(given([{ ...SMALL, height: value }])).sizes[0]!.height, mm, String(value));
    }
    for (const value of [14.94, 200.05, 0, -62, '62', null, undefined, true, [62], JSON.parse('1e999'), NaN])
        for (const field of ['width', 'height'])
            assert.deepEqual(parseSizes(given([BOX, { ...SMALL, [field]: value }])), { text: 'size', name: 'Small' }, `${field} ${String(value)}`);
});

test('names: 1 to 40 characters without control characters, each used once ignoring case', () => {
    assert.equal(parsed(given([{ ...SMALL, name: 'n'.repeat(40) }])).sizes.length, 1);
    for (const name of ['', ' \t ', 'n'.repeat(41)]) assert.deepEqual(named(name), { text: 'name' }, JSON.stringify(name));
    for (const name of [null, undefined, 5, ['a'], 'a\u0000b', 'a\nb', 'a\u001fb', 'a\u007fb', 'a\ud800b'])
        assert.deepEqual(named(name), INVALID, JSON.stringify(name));
    for (const [one, two] of [['Box', 'box'], ['ä', 'Ä'], ['Box', ' Box ']])
        assert.deepEqual(parseSizes(given([{ ...BOX, name: one }, { ...BOX, name: two }])), { text: 'twice', name: two!.trim() }, two);
    assert.equal(parsed(given([{ ...BOX, name: '<b>"&\'' }])).sizes[0]!.name, '<b>"&\'');
});

test('at most 30 sizes', () => {
    const many = (count: number) => given(Array.from({ length: count }, (_, i) => ({ ...SMALL, name: `S${i}` })));
    assert.equal(parsed(many(30)).sizes.length, 30);
    assert.deepEqual(parseSizes(many(31)), { text: 'many' });
});

test('references: null or the name of a size of the list; categories by their number', () => {
    for (const field of ['locations', 'uncategorized'])
        for (const value of ['Shelf', 'small', '', 5, {}, undefined])
            assert.deepEqual(parseSizes(given(undefined, { [field]: value })), INVALID, `${field} ${String(value)}`);
    for (const id of ['0', '01', '1.5', '-1', '+1', ' 1', '', 'a', '12345678901', '__proto__', 'constructor'])
        assert.deepEqual(parseSizes(given(undefined, { categories: JSON.parse(`{${JSON.stringify(id)}:"Small"}`) })), INVALID, id);
    for (const value of ['Shelf', 'small', null, 5]) assert.deepEqual(parseSizes(given(undefined, { categories: { 1: value } })), INVALID, String(value));
    assert.deepEqual(parsed(given(undefined, { categories: { 1234567890: 'Small' } })).categories, { 1234567890: 'Small' });
});

test('a text much longer than a name is refused, spaces around it included', () => {
    const spaced = (count: number) => 'Small' + ' '.repeat(count);
    assert.equal(parsed(given([{ ...SMALL, name: spaced(75) }], { locations: spaced(75) })).locations, 'Small');
    assert.deepEqual(named(spaced(76)), { text: 'name' });
    for (const more of [{ locations: spaced(76) }, { uncategorized: spaced(76) }, { categories: { 1: spaced(76) } }])
        assert.deepEqual(parseSizes(given(undefined, more)), INVALID, JSON.stringify(more));
});

test('anything that is no such object is invalid', () => {
    for (const value of [undefined, null, [], 'x', 5, {}, { sizes: {} }, given([null]), given([[]]), given(['Small']),
        given(undefined, { categories: [] }), given(undefined, { categories: null })])
        assert.deepEqual(parseSizes(value), INVALID, JSON.stringify(value));
});

test('no row, a row without a value and a broken value read as no sizes', (t) => {
    const file = stepDb(t, 'maintenance');
    assert.deepEqual(read(file), { sizes: NONE, rev: '' });
    sql(file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, NULL, '2026-01-01 00:00:00')", KEY);
    assert.deepEqual(read(file), { sizes: NONE, rev: '' });
    for (const text of ['', '{', '[]', '{"sizes":[{"name":"Small"}]}']) {
        sql(file, 'UPDATE AppSettings SET Value = ? WHERE Key = ?', text, KEY);
        const { sizes, rev } = read(file);
        assert.deepEqual(sizes, NONE, text);
        assert.match(rev, /^[0-9a-f]{16}$/);
    }
});

test('saving keeps the row, drops a category that is gone, and refuses an older revision without writing', async (t) => {
    const file = stepDb(t, 'maintenance');
    const db = dbAccess(file);
    const save = (value: unknown, rev: string) => db.write(SERVER, (d) => saveSizes(d, parsed(value), rev, new Date(NOW)));
    sql(file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (901, 'Tools', 0), (902, 'Paint', 0)");
    sql(file, 'DELETE FROM Categories WHERE Id = 902');
    assert.equal(await save(given(undefined, { categories: { 901: 'Small', 902: 'Box' } }), ''), true);
    const first = stored(file)[0]!;
    assert.equal(first['UpdatedAt'], '2026-12-15 12:00:00');
    assert.equal(first['Value'], '{"sizes":[{"name":"Small","width":62,"height":29},{"name":"Box","width":100,"height":60}],"locations":null,"uncategorized":null,"categories":{"901":"Small"}}');
    const { rev, sizes } = read(file);
    assert.deepEqual(sizes, parsed(given(undefined, { categories: { 901: 'Small' } })));

    for (const old of ['', 'x', rev.toUpperCase() + '0']) assert.equal(await save(given([]), old), false, old);
    assert.deepEqual(stored(file), [first]);
    assert.equal(await save(given([SMALL]), rev), true);
    assert.equal(stored(file)[0]!['Id'], first['Id']);
    assert.equal(await save(given([BOX]), rev), false);
    assert.deepEqual(read(file).sizes.sizes, [SMALL]);
});

test('two saves of one revision at once: one is stored, the other refused', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const statuses = await Promise.all([SMALL, BOX].map(async (size) => (await post(call, { rev: '', ...given([size]) })).status));
    assert.deepEqual(statuses.sort(), [200, 409]);
    assert.equal(read(file).sizes.sizes.length, 1);
});

test('the size of an item is that of its category, or the one for items without a category', () => {
    const sizes = parsed(given(undefined, { locations: 'Box', uncategorized: 'Box', categories: { 3: 'Small' } }));
    assert.deepEqual([sizeOf(sizes, 3), sizeOf(sizes, 4), sizeOf(sizes, null)], ['Small', null, 'Box']);
    assert.deepEqual([sizeOf(NONE, 3), sizeOf(NONE, null)], [null, null]);
});

type Caller = ReturnType<typeof stepApp>['call'];
/** A save with the Content-Length a browser sends; length: another one, or null for none. */
function post(call: Caller, body: unknown, options: Call & { length?: string | null } = {}): Promise<Response> {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const { length = String(Buffer.byteLength(text)), ...rest } = options;
    return call('/api/label-sizes', { method: 'POST', body: text, ...rest, headers: length === null ? {} : { 'Content-Length': length } });
}
const error = (text: string) => JSON.stringify({ error: text });
const NOT_VALID = error('The request is not valid.');

test('the route needs the key, Admin or Manager, and a database, before it looks at the body', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    assert.equal((await post(call, '{', { key: null })).status, 401);
    for (const roles of [null, '', 'Staff', 'Viewer', 'admin', 'Admin1'])
        assert.deepEqual(await answer(await post(call, '{', { roles })), [403, null, ''], String(roles));
    assert.deepEqual(await answer(await post(stepApp(null).call, given())), [503, null, '']);
    assert.deepEqual(stored(file), []);
    assert.equal((await post(call, { rev: '', ...given() }, { roles: 'Admin' })).status, 200);
    assert.equal((await post(call, { rev: read(file).rev, ...given([]) }, { roles: 'X,Manager' })).status, 200);
});

test('while the Labels or the Reports module is off: an empty 404 after the role, and the saved sizes stay as they are', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    assert.equal((await post(call, { rev: '', ...given() })).status, 200);
    const before = stored(file), { rev } = read(file);
    for (const module of ['labels', 'reports']) {
        setting(file, `module.${module}.enabled`, 'false');
        for (const roles of ['Admin', 'Manager']) assert.deepEqual(await answer(await post(call, { rev, ...given([]) }, { roles })), [404, null, ''], `${module} ${roles}`);
        assert.deepEqual(await answer(await post(call, '{', { roles: 'Viewer' })), [403, null, '']);
        assert.deepEqual(stored(file), before);
        setting(file, `module.${module}.enabled`, 'true');
    }
    assert.equal((await post(call, { rev, ...given([]) })).status, 200);
});

test('a body that cannot be read, is too long, or has no revision: 400', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const good = { rev: '', ...given() }, text = JSON.stringify(good);
    const refusals: [unknown, Parameters<typeof post>[2]?][] = [
        ['', {}], ['{', {}], ['null', {}], ['[]', {}], ['{}', {}], [{ ...good, rev: undefined }, {}], [{ ...good, rev: 5 }, {}], [{ ...good, rev: null }, {}],
        [good, { type: null }], [good, { type: 'text/plain' }], [good, { type: 'application/json; charset=nothing' }],
        [good, { length: null }], [good, { length: 'x' }], [good, { length: String(MAX_BODY + 1) }],
        [text + ' '.repeat(MAX_BODY + 1 - text.length), {}], [text + ' '.repeat(MAX_BODY + 1 - text.length), { length: '10' }],
    ];
    for (const [body, options] of refusals)
        assert.deepEqual(await answer(await post(call, body, options)), [400, JSON_TYPE, NOT_VALID], `${String(JSON.stringify(body)).slice(0, 80)} ${JSON.stringify(options)}`);
    assert.deepEqual(await answer(await post(call, '{', { culture: 'de' })), [400, JSON_TYPE, error('Die Anfrage ist ungültig.')]);
    assert.deepEqual(stored(file), []);
    assert.equal((await post(call, text + ' '.repeat(MAX_BODY - text.length))).status, 200);
});

test('refused sizes and a changed row answer with their text, in both languages', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const many = Array.from({ length: 31 }, (_, i) => ({ ...SMALL, name: `S${i}` }));
    const cases: [unknown, string, string][] = [
        [[{ ...SMALL, name: '' }], 'Each size needs a name with at most 40 characters.', 'Jede Größe braucht einen Namen mit höchstens 40 Zeichen.'],
        [[SMALL, { ...BOX, name: 'small' }], "The name 'small' is used twice.", 'Der Name „small“ kommt doppelt vor.'],
        [[{ ...SMALL, name: '{0}<b>', width: 14 }], "The width and height of '{0}<b>' must be 15 to 200 mm.", 'Breite und Höhe von „{0}<b>“ müssen 15 bis 200 mm betragen.'],
        [many, 'At most 30 label sizes can be saved.', 'Höchstens 30 Etikettengrößen lassen sich speichern.'],
    ];
    for (const [sizes, en, de] of cases) {
        assert.deepEqual(await answer(await post(call, { rev: '', ...given(sizes) })), [400, JSON_TYPE, error(en)]);
        assert.deepEqual(await answer(await post(call, { rev: '', ...given(sizes) }, { culture: 'de' })), [400, JSON_TYPE, error(de)]);
    }
    assert.deepEqual(stored(file), []);

    assert.deepEqual(await answer(await post(call, { rev: '', ...given([SMALL], { locations: 'Small' }) })), [200, JSON_TYPE, '{"success":true}']);
    const before = stored(file);
    assert.equal(before[0]!['Value'], '{"sizes":[{"name":"Small","width":62,"height":29}],"locations":"Small","uncategorized":null,"categories":{}}');
    assert.deepEqual(await answer(await post(call, { rev: '', ...given() })),
        [409, JSON_TYPE, error('The label sizes were changed in the meantime. Reload the page and try again.')]);
    assert.deepEqual(await answer(await post(call, { rev: 'x', ...given() }, { culture: 'de' })),
        [409, JSON_TYPE, error('Die Etikettengrößen wurden inzwischen geändert. Seite neu laden und erneut versuchen.')]);
    assert.deepEqual(stored(file), before);
});

test('a broken stored value is replaced by a save that names its revision', async (t) => {
    const file = stepDb(t, 'maintenance');
    setting(file, KEY, '{broken');
    assert.equal((await post(stepApp(file).call, { rev: read(file).rev, ...given([BOX]) })).status, 200);
    assert.deepEqual(read(file).sizes.sizes, [BOX]);
});

test('the smallest and largest side are those of the Barcode Sheet', () => {
    const script = readFileSync(new URL('../src/modules/labels/js/labels.js', import.meta.url), 'utf8');
    assert.ok(script.includes(`const LABEL_MIN = ${MIN_MM}, LABEL_MAX = ${MAX_MM};`));
    const edit = readFileSync(new URL('../src/modules/labels/js/label-sizes.js', import.meta.url), 'utf8');
    assert.ok(edit.includes(`min: '${MIN_MM}', max: '${MAX_MM}'`));
});
