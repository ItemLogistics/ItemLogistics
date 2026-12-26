// The names of the original project are gone (#344): no tracked file has one, in its text or its path, but for a short list.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const read = (path: string): string => readFileSync(join(ROOT, path), 'latin1');

/**
 * Where a name of the original project may still stand (#344): why, what of it, and the files. A file that no longer has it
 * goes from the list, or the test fails.
 */
const SETTINGS = /\b(?:INVENTORYSTORE|COZART)\b|\b(?:INVENTORYSTORE|COZART)_[A-Z_*]*/g;
const OLD_INSTALL = /\binventorystore\b(?!\.(?!service\b|timer\b)\w)/g;
const KEPT: readonly [reason: string, names: RegExp, files: readonly string[]][] = [
    ['the licence notice and the credit', /Jake Cozart\b|\bJTCozart\/inventory-store\b/g, ['LICENSE', 'NOTICES.md', 'README.md']],
    ['the applied migration, frozen, says where its SQL comes from', /InventoryStore\.Infrastructure\/Data\/DatabaseInitializer\.cs/g, ['server/src/db/migrations/m0001-tables.ts']],
    ['the guide names two headers as an older receiver of webhooks knows them', /\bX-InventoryStore-(?:Event|Signature)\b/g,
        ['de', 'en'].map((language) => `server/src/modules/guide/text/${language}/connect.ts`)],
    ['a setting under its old name is refused with the new one, and an older release still runs with it', SETTINGS, [
        'server/src/update/setting-names.ts', 'linux/system/reset-admin-password.sh', 'docs/operation.md',
        ...['cert-use', 'front-config', 'front-start', 'service-unit', 'setting-names', 'update-apply', 'update-cli'].map((name) => `server/test/${name}.test.ts`),
        'tests/scripts/install.test.mjs', 'tests/scripts/reset-admin-password.test.mjs', 'tests/linux-update/names.sh', 'tests/linux-update/scenarios.sh',
        'tests/linux-update/inventorystore.service', 'tests/fixtures/itemlogistics-dotnet.service']],
    ['the log files of older releases are removed by age', /\binventorystore(?:\/|\.log\b|(?='))/g,
        ['server/src/hosting/old-logs.ts', 'server/test/hosting-old-logs.test.ts', 'server/test/front-start.test.ts', 'tests/linux-update/names.sh', 'docs/operation.md']],
    ['install.sh --move-old finds the install of the original project by its unit, user and folders', OLD_INSTALL, ['linux/system/install.sh', 'docs/install.md', 'docs/linux-tests.md',
        ...['inventorystore.service', 'run.sh', 'scenarios.sh'].map((name) => `tests/linux-update/${name}`), 'tests/scripts/install.test.mjs']],
    ['the folder of a development run, to be moved', /\binventorystore-dev\b/g, ['docs/development.md']],
    ['the program of the releases with .NET, which a server updates from and goes back to', /\bInventoryStore\.App\b/g, ['server/test/service-unit.test.ts',
        'tests/fixtures/itemlogistics-dotnet.service', 'tests/fixtures/old-updaters.json', ...['front-switch.sh', 'inventorystore.service', 'pages.sh'].map((name) => `tests/linux-update/${name}`)]],
    ['this list and its examples', /inventory[ _-]?store|cozart/gi, ['server/test/old-names.test.ts']],
    ['a browser that comes from an older release has a cache of that name, which has to go', /'inventory-store-1\.0-older'/g, ['tests/scripts/pwa.test.mjs']],
];

test('no tracked file has a name of the original project, but for the listed ones', () => {
    const OLD = /inventory[ _-]?store|cozart/i;
    const tracked = execFileSync('git', ['-c', `safe.directory=${ROOT.replace(/\/$/, '')}`, '-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 })
        .split('\0').filter((path) => path !== '' && existsSync(join(ROOT, path)));
    assert.ok(tracked.length > 1000 && tracked.includes('README.md'), `${tracked.length} files`);
    const left = (path: string, text: string): string[] => {
        const kept = KEPT.filter(([, , files]) => files.includes(path)).reduce((rest, [, names]) => rest.replace(names, ''), text);
        return kept.split('\n').filter((line) => OLD.test(line)).map((line) => `${path}: ${line.trim().slice(0, 160)}`);
    };
    const found = tracked.flatMap((path) => left(path, `${path}\n${read(path)}`));
    assert.deepEqual(found, []);
    // It finds them, also in a listed file where another name is meant
    for (const line of ['https://www.inventorystore.app', 'Inventory Store Plus', 'INVENTORY_STORE', 'InventoryStore.App', '/var/log/cozart', 'inventory-store-e2e'])
        for (const path of ['server/src/main.ts', 'README.md', 'linux/system/install.sh']) assert.equal(left(path, line).length, 1, `${path}: ${line}`);
    // Nothing on the list that is not needed
    for (const [reason, names, files] of KEPT) {
        for (const path of files) assert.ok(tracked.includes(path) && `${path}\n${read(path)}`.search(names) >= 0, `${path} is not needed on the list: ${reason}`);
    }
});
