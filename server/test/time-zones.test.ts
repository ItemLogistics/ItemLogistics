// The time zones of the setup page (lib/time-zones.ts, #65 step 8j): the list the .NET app writes to zones.json, read
// once; an id counts only exactly as listed; without the file, or with one that cannot be read, an empty list and one
// warning.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadTimeZones, NO_ZONES } from '../src/lib/time-zones.ts';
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
