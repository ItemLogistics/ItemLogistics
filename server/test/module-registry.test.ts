// The modules (modules/registry.ts): the keys in their order, the defaults and the Configure buttons; what a stored switch means.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasScreen } from '../src/modules/manifest.ts';
import { enabledMap, isOn, MODULES } from '../src/modules/registry.ts';
import { openDb, testPlace } from './any-db.ts';

test('twenty-two modules, each key once in lower case, with a name, a description and an icon; five are on by default', () => {
    assert.deepEqual(MODULES.map((m) => m.key),
        ['sds', 'cost', 'forecast', 'webhooks', 'api', 'kits', 'jobs', 'orders', 'services', 'software', 'numbers', 'asset-number', 'maintenance', 'machines', 'seals', 'scan-views', 'email', 'lookup', 'reports', 'labels', 'search', 'audit']);
    for (const m of MODULES) {
        assert.ok(m.name.trim() !== '' && m.description.trim() !== '', m.key);
        assert.match(m.icon, /^bi-[a-z0-9-]+$/, m.key);
    }
    assert.deepEqual(MODULES.filter((m) => m.enabledByDefault).map((m) => m.key), ['lookup', 'reports', 'labels', 'search', 'audit']);
    assert.deepEqual(MODULES.filter((m) => !hasScreen(m)).map((m) => m.key), ['jobs', 'orders', 'software', 'seals', 'reports', 'labels']);
});

test('enabledMap and isOn read module.<key>.enabled: only "true" and "false" count', (t) => {
    const db = openDb(testPlace(t));
    t.after(() => db.close());
    const set = db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value");
    const all = enabledMap(db);
    assert.deepEqual(Object.keys(all), MODULES.map((m) => m.key));
    assert.deepEqual(Object.entries(all).filter(([, on]) => on).map(([k]) => k), ['lookup', 'reports', 'labels', 'search', 'audit']);
    set.run('module.jobs.enabled', 'true');
    set.run('module.lookup.enabled', 'false');
    set.run('module.sds.enabled', 'True');
    assert.equal(enabledMap(db)['jobs'], true);
    assert.equal(enabledMap(db)['lookup'], false);
    assert.equal(enabledMap(db)['sds'], false);
    assert.equal(isOn(db, 'JOBS'), true);
    assert.equal(isOn(db, 'unknown'), false);
    // A module that is off by default is on only with "true", one that is on by default is off only with "false", or with a row that
    // lost its value when somebody switched the module off while it was off by default
    for (const { key, enabledByDefault } of MODULES) for (const [value, on] of [['true', true], ['false', false], ['True', enabledByDefault], ['', enabledByDefault], [null, false]] as const) {
        set.run(`module.${key}.enabled`, value);
        assert.deepEqual([isOn(db, key), enabledMap(db)[key]], [on, on], `${key} ${JSON.stringify(value)}`);
    }
});
