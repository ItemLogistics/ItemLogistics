// The modules (modules/registry.ts) against ModuleRegistry.cs, read as text: the same keys in the same order with the
// same defaults, names, descriptions, icons and Configure buttons. The key of the numbers module is NumberTemplateService.ModuleKey.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { enabledMap, isOn, MODULES, type Module } from '../src/modules/registry.ts';

const source = (path: string): string => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');

function dotnetModules(): Module[] {
    const numbersKey = source('InventoryStore.Application/Services/NumberTemplateService.cs').match(/ModuleKey = "([^"]+)"/)?.[1];
    assert.ok(numbersKey !== undefined);
    // new ModuleDescriptor("sds", N("name"), N("description"), "icon", HasConfigure: true[, EnabledByDefault: true]),
    const blocks = source('InventoryStore.App/Modules/ModuleRegistry.cs').split(/new\s+ModuleDescriptor\(/).slice(1);
    assert.ok(blocks.length > 0, 'no ModuleDescriptor found in ModuleRegistry.cs');
    return blocks.map((block) => {
        const first = block.slice(0, block.indexOf(','));
        const key = first.match(/^"([^"]+)"$/)?.[1] ?? (first === 'NumberTemplateService.ModuleKey' ? numbersKey : undefined);
        assert.ok(key !== undefined, `a module key that is neither a literal nor NumberTemplateService.ModuleKey: ${first}`);
        const texts = block.match(/N\("([^"]+)"\),\s*N\("([^"]+)"\),\s*"([^"]+)",\s*HasConfigure:\s*(true|false)/);
        assert.ok(texts !== null, `${key}: not N("name"), N("description"), "icon", HasConfigure`);
        return { key, name: texts[1]!, description: texts[2]!, icon: texts[3]!, configure: texts[4] === 'true',
            enabledByDefault: /EnabledByDefault:\s*true/.test(block) };
    });
}

test('the modules, their order, defaults and what the list shows of them are those of ModuleRegistry.cs', () => {
    assert.deepEqual(MODULES, dotnetModules());
    assert.equal(MODULES.length, 12);
    assert.deepEqual(MODULES.filter((m) => m.enabledByDefault).map((m) => m.key), ['lookup', 'reports']);
});

test('enabledMap and isOn read module.<key>.enabled as ModuleSwitch.IsOn', () => {
    const db = new DatabaseSync(':memory:');
    db.prepare('CREATE TABLE "AppSettings" ("Key" TEXT NOT NULL PRIMARY KEY, "Value" TEXT NULL)').run();
    const set = db.prepare('INSERT OR REPLACE INTO "AppSettings" ("Key", "Value") VALUES (?, ?)');
    const all = enabledMap(db);
    assert.deepEqual(Object.keys(all), MODULES.map((m) => m.key));
    assert.deepEqual(Object.entries(all).filter(([, on]) => on).map(([k]) => k), ['lookup', 'reports']);
    set.run('module.jobs.enabled', 'true');
    set.run('module.lookup.enabled', 'false');
    set.run('module.sds.enabled', 'True');
    assert.equal(enabledMap(db)['jobs'], true);
    assert.equal(enabledMap(db)['lookup'], false);
    assert.equal(enabledMap(db)['sds'], false);
    assert.equal(isOn(db, 'JOBS'), true);
    assert.equal(isOn(db, 'unknown'), false);
});
