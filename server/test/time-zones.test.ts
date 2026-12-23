// The time zones of the setup page (lib/time-zones.ts, #65 step 8j): the list the .NET app writes to zones.json, read
// once; an id counts only exactly as listed; without the file, or with one that cannot be read, an empty list and one
// warning.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadTimeZones, NO_ZONES, ownTimeZones, zonesFile } from '../src/lib/time-zones.ts';
import { tempFolder } from './db-helpers.ts';

const collect = () => {
    const warned: [string, Readonly<Record<string, string>>][] = [];
    return { warned, warn: (msg: string, fields: Readonly<Record<string, string>>) => void warned.push([msg, fields]) };
};

test('reads the list in its order; an id counts only exactly as listed', (t) => {
    const file = join(tempFolder(t), 'zones.json');
    // as System.Text.Json writes it: "+" escaped
    writeFileSync(file, '[{"id":"America/New_York","display":"(UTC-05:00) Eastern Time (New York)"},'
        + '{"id":"Europe/Berlin","display":"(UTC\\u002B01:00) Central European Time (Berlin)"}]');
    const { warned, warn } = collect();
    const zones = loadTimeZones(file, warn);
    assert.deepEqual(warned, []);
    assert.equal(zones.file, file);
    assert.deepEqual(zones.options, [{ id: 'America/New_York', display: '(UTC-05:00) Eastern Time (New York)' },
        { id: 'Europe/Berlin', display: '(UTC+01:00) Central European Time (Berlin)' }]);
    for (const id of ['Europe/Berlin', 'America/New_York']) assert.ok(zones.has(id), id);
    for (const id of ['europe/berlin', ' Europe/Berlin', 'W. Europe Standard Time', 'Mars/Olympus', '', 'toString', '__proto__'])
        assert.ok(!zones.has(id), id);
});

test('an empty list: no zones and one warning', (t) => {
    const file = join(tempFolder(t), 'empty.json');
    writeFileSync(file, '[]');
    const { warned, warn } = collect();
    const zones = loadTimeZones(file, warn);
    assert.deepEqual([zones.options, zones.file, warned.length], [[], file, 1]);
    assert.match(warned[0]![0], /empty/);
});

test('without --zones, without the file or with one of another shape: no zones and one warning', (t) => {
    const folder = tempFolder(t);
    const none = collect();
    assert.equal(loadTimeZones(undefined, none.warn), NO_ZONES);
    assert.equal(none.warned.length, 1);
    assert.deepEqual([NO_ZONES.options, NO_ZONES.has('Europe/Berlin')], [[], false]);
    const files: [string, string | null][] = [['missing.json', null], ['broken.json', '[{"id":'], ['object.json', '{"id":"Europe/Berlin","display":"x"}'],
        ['no-id.json', '[{"display":"x"}]'], ['empty-id.json', '[{"id":"","display":"x"}]'], ['number.json', '[{"id":"Europe/Berlin","display":1}]']];
    for (const [name, text] of files) {
        const file = join(folder, name);
        if (text !== null) writeFileSync(file, text);
        const { warned, warn } = collect();
        const zones = loadTimeZones(file, warn);
        assert.deepEqual([zones.options, zones.has('Europe/Berlin'), warned.length], [[], false, 1], name);
        assert.equal(warned[0]![1]['file'], file, name);
    }
});

const REPOSITORY = fileURLToPath(new URL('../data/zones.json', import.meta.url));

test("the list of start is the one of the repository, west to east, and Node knows every zone in it", () => {
    for (const folder of ['../src', '../dist']) assert.equal(zonesFile(fileURLToPath(new URL(folder, import.meta.url))), REPOSITORY);
    const { warned, warn } = collect();
    const zones = ownTimeZones(join(dirname(REPOSITORY), '../src'), warn);
    assert.deepEqual([warned, zones.file], [[], REPOSITORY]);
    assert.deepEqual(zones.options, JSON.parse(readFileSync(REPOSITORY, 'utf8')));
    assert.ok(zones.options.length > 400);
    assert.equal(new Set(zones.options.map((z) => z.id)).size, zones.options.length);
    for (const id of ['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'UTC']) assert.ok(zones.has(id), id);
    const minutes = zones.options.map(({ display }) => {
        const m = /^\(UTC(?:([+-])(\d\d):(\d\d))?\) \S/.exec(display);
        assert.ok(m !== null, display);
        return (m[1] === '-' ? -1 : 1) * (Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0));
    });
    assert.deepEqual(minutes, minutes.toSorted((a, b) => a - b));
});

test('in the package the list stands beside the server file; a zone Node does not know is left out', (t) => {
    const folder = tempFolder(t);
    // Asia/Calcutta: an older name, known but not in the list of the current ones
    writeFileSync(join(folder, 'zones.json'), JSON.stringify(['Mars/Olympus', 'Europe/Berlin', 'Asia/Calcutta', 'Asia/Kolkata'].map((id) => ({ id, display: id }))));
    const { warned, warn } = collect();
    const zones = ownTimeZones(folder, warn);
    assert.equal(zones.file, join(folder, 'zones.json'));
    assert.deepEqual(zones.options.map((z) => z.id), ['Europe/Berlin', 'Asia/Calcutta', 'Asia/Kolkata']);
    assert.ok(!zones.has('Mars/Olympus'));
    assert.deepEqual(warned, []);
});
