// schema/sqlite/current.sql is up to date, applied migrations stay as they shipped, and src/db needs nothing but Node.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { m0001 } from '../src/db/migrations/m0001-adopt.ts';
import { EF_SCHEMA } from '../src/db/migrations/m0001-ef-schema.ts';
import * as m0001Tables from '../src/db/migrations/m0001-tables.ts';
import { EXTRA_INDEXES, m0002 } from '../src/db/migrations/m0002-normalize.ts';
import { CONVERSATION_OWNER, SIGNIN_TABLES } from '../src/db/migrations/m0003-signin.ts';
import { NOTIFY_SEED, NOTIFY_TABLES } from '../src/db/migrations/m0004-notify.ts';
import { FLAG_ADD, FLAG_GET, FLAG_SEED, FLAG_SET, USAGE_ID_DELETE } from '../src/db/migrations/m0005-no-usage-id.ts';
import { KEY_GET, REMOVED_SETTINGS, REMOVED_TABLES, SECURE_DELETE } from '../src/db/migrations/m0006-no-assistant.ts';
import { LOOKUP_CACHE_TABLE } from '../src/db/migrations/m0007-lookup-cache.ts';
import { ACTIVITY_TIMESTAMP_INDEX } from '../src/db/migrations/m0008-activity-timestamp.ts';
import { CHECK_TABLES } from '../src/db/migrations/m0009-check-places.ts';
import { FILLED, TUNNEL_SETTINGS } from '../src/db/migrations/m0010-no-tunnels.ts';
import { ITEM_UNITS } from '../src/db/migrations/m0011-item-units.ts';
import { AUDIT_HISTORY } from '../src/db/migrations/m0012-audit.ts';
import { ACCENT_COLOR } from '../src/db/migrations/m0013-accent-color.ts';
import { LOCATION_PARENT } from '../src/db/migrations/m0014-location-parent.ts';
import { SEARCH_TABLES } from '../src/db/migrations/m0015-search.ts';
import { INSTALLED_PARTS } from '../src/db/migrations/m0016-installed-parts.ts';
import { AUDIT_ERASED } from '../src/db/migrations/m0017-audit-erased.ts';
import { INSTALLED_FOR } from '../src/db/migrations/m0018-installed-for.ts';
import { headSchema, migrate } from '../src/db/migrator.ts';
import { runScript } from '../src/db/sqlite.ts';
import { renderCurrentSql } from '../src/db/schema-file.ts';
import { CURRENT_SQL, tempFolder } from './db-helpers.ts';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

test('schema/sqlite/current.sql is what the migrations give (cd server && npm run schema writes it)', () => {
    assert.equal(readFileSync(CURRENT_SQL, 'utf8'), renderCurrentSql());
});

// A database that has a migration never gets it again, so an applied migration must not change. A change of the tables
// is a new migration at the end of migrations/index.ts. Should one of these ever have to change (a bug that must be
// fixed for databases that have not had it yet), the pin changes in the same pull request, with the reason.
test('the shipped migrations are as they were released', () => {
    assert.equal(sha256(EF_SCHEMA), '0953cb350c44f840f30d34590ec911b8b7db89d349012225230c76f24fea5df5');
    assert.equal(sha256(JSON.stringify(m0001Tables)), '24d32407ca443fc265711587e39a422942edc011618435a13e97a01e0df693a6');
    assert.equal(sha256(JSON.stringify(EXTRA_INDEXES)), 'a541d8729ab38d3b5e5eadbc606be7dec50b1641f4537e3c7c60948b036373e8');
    const shape = headSchema([m0001, m0002]).map((o) => o.sql).join(';\n');
    assert.equal(sha256(shape), 'd08e930773493c1f4a8709fb357c6ec89bc53ef30e773b039b5989b770f4ed38');
    assert.equal(sha256(SIGNIN_TABLES), 'b2efeff2c3131f6821c997563a1f5256f96d21f79de6d59a67c95bb94e5bcf07');
    assert.equal(sha256(CONVERSATION_OWNER), '41c6d761432d1119c097530e27978fd0ee71a87a577f725bd65bdaa5befe3528');
    assert.equal(sha256(NOTIFY_TABLES), '81fc19f4713601e9842ae0fb8c139e7875fbb3bc56fc4a1df949f07874259e95');
    assert.equal(sha256(NOTIFY_SEED), '387b0057b27f8ea08552cb4b9c750fc9db3c7bf6375623dc4dc396238a488688');
    assert.equal(sha256(USAGE_ID_DELETE), '52f918a551d1c992ede79314766b6dc0917ed5a750f60fcdbd5b28138b45926d');
    assert.equal(sha256([FLAG_GET, FLAG_ADD, FLAG_SET].join('\n')), '08d674ee49360f50e4c031d859f85d53c31afd8eae1eb185d525848aa1c9a70d');
    assert.equal(sha256(FLAG_SEED), '817b96011ac09f631732d7214e980d53a8810c013fed56bf8e3a72de3c1e12d9');
    assert.equal(sha256([SECURE_DELETE, REMOVED_SETTINGS.join(','), KEY_GET].join('\n')), '31d1b8fab089b05cf5029bdb51583737484c3fdcbaec8c3952975cae0f71b140');
    assert.equal(sha256(REMOVED_TABLES.join(',')), 'ca13a2e010e1fd77f0bbc560cee18231f7195ea10e09ebdd9c5946f5f7734d15');
    assert.equal(sha256(LOOKUP_CACHE_TABLE), '6b95a736cb88e17d8162e0603495ff019fdb3a87bada41371188fd619b922579');
    assert.equal(sha256(ACTIVITY_TIMESTAMP_INDEX), '29de4ee5c55f2f537bc3a15f56fb0097e1ea4bae89900f064c1b71828455d82b');
    assert.equal(sha256(CHECK_TABLES), 'cad55389555f992ba7f47540a6a0c17783c5cf968d2a2a83ec41a891eb62171b');
    assert.equal(sha256([TUNNEL_SETTINGS.join(','), FILLED].join('\n')), '5b0a57538708c5030dfe505d71c43349b757105519605e369ef4a3f499055470');
    assert.equal(sha256(ITEM_UNITS), 'd84fcd4fa12bb3f73737ed8b0b96b6c8d57aa504726a3136b64337d151ece6c9');
    assert.equal(sha256(AUDIT_HISTORY), '29a9e044f6f205c2c859c155776a2191766b47c2f4ba0859f1f1003cc05d303e');
    assert.equal(sha256(ACCENT_COLOR), '2878643f5bf0a2e590d5ab40d34313eed700567a7ceb57b2b9c322d23ac80af3');
    assert.equal(sha256(LOCATION_PARENT), '9b4d74b5d96736339c9c7203a65af715a6c630ee243fbf68674feb8d4035a3f6');
    assert.equal(sha256(SEARCH_TABLES), '010b7714f06bc48a7ffaf625c778406d4862a26ea4199f3c22fa4dce43dd4b22');
    assert.equal(sha256(INSTALLED_PARTS), 'fc84367e831a15d160f380f09e15e8a57d09472beaa80edec4c586a05e7be3b5');
    assert.equal(sha256(AUDIT_ERASED), 'a02036105f18855253c538e056ba03b08bfce3daeb629c390a3f80069a49414d');
    assert.equal(sha256(INSTALLED_FOR), '6e06cd3971ffff1899696df2b66d3a41c5414474b672b12746f3399fcd40b47a');
});

/** Every row of every table (SchemaMigrations by Id only), as text; without AppSettings (see below). */
function rowsOf(db: DatabaseSync): string {
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
        AND name NOT IN ('AppSettings', 'sqlite_sequence') AND name NOT LIKE 'Search%\\_%' ESCAPE '\\' ORDER BY name`).all().map((r) => String(r.name));
    return JSON.stringify(tables.map((table) => [table, db.prepare(table === 'SchemaMigrations'
        ? 'SELECT Id FROM SchemaMigrations ORDER BY Id' : `SELECT * FROM "${table}" ORDER BY rowid`).all()]));
}

// The xUnit databases and those of the sign-in tests come from current.sql and count as fully migrated, so they must
// have the rows a migration seeds (the m0004 mark, the m0005 flag), not only the tables. AppSettings is compared by key
// and value (the seed has a fixed time, run() the time of the run), without the markers m0001 writes there for its
// one-time repairs: they are no seed, since only m0001 reads them, which never runs on such a database.
test('a database made from current.sql has the rows of an empty database the migrator brought to head', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrate(file, { mode: 'start', log: () => {} }), 0);
    const migrated = new DatabaseSync(file, { readOnly: true });
    const made = new DatabaseSync(':memory:');
    try {
        runScript(made, readFileSync(CURRENT_SQL, 'utf8'));
        assert.equal(rowsOf(made), rowsOf(migrated));
        assert.deepEqual(made.prepare('SELECT Key, Value FROM NodeState').all().map((r) => ({ ...r })),
            [{ Key: 'notify.expanded-to', Value: '0' }]);
        const settings = (db: DatabaseSync): unknown[] => db.prepare(`SELECT Key, Value FROM AppSettings
            WHERE Key NOT LIKE 'migration.%' ORDER BY Key`).all().map((r) => ({ ...r }));
        assert.deepEqual(settings(made), settings(migrated));
        assert.deepEqual(settings(made), [{ Key: 'usage.prompt.resolved', Value: 'true' }]);
    } finally {
        made.close();
        migrated.close();
    }
});

// So the same code can run anywhere Node runs, also later in a check of the updater, without the server's packages.
test('src/db imports only node: modules and its own files', () => {
    const folder = new URL('../src/db/', import.meta.url).pathname;
    const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 10);
    for (const file of files) {
        for (const [, from] of readFileSync(join(folder, file), 'utf8').matchAll(/^\s*(?:import|export)[^'"]*from\s+'([^']+)'/gm)) {
            assert.ok(from!.startsWith('node:') || from!.startsWith('./') || from!.startsWith('../'), `${file}: ${from}`);
            if (from!.startsWith('../')) assert.ok(file.includes('/'), `${file} reaches outside src/db: ${from}`);
        }
    }
});
