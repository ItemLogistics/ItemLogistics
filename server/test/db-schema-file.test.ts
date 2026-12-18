// schema/sqlite/current.sql is up to date, applied migrations stay as they shipped, and src/db needs nothing but Node.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { m0001 } from '../src/db/migrations/m0001-adopt.ts';
import { EF_SCHEMA } from '../src/db/migrations/m0001-ef-schema.ts';
import * as m0001Tables from '../src/db/migrations/m0001-tables.ts';
import { EXTRA_INDEXES, m0002 } from '../src/db/migrations/m0002-normalize.ts';
import { CONVERSATION_OWNER, SIGNIN_TABLES } from '../src/db/migrations/m0003-signin.ts';
import { headSchema } from '../src/db/migrator.ts';
import { renderCurrentSql } from '../src/db/schema-file.ts';
import { CURRENT_SQL } from './db-helpers.ts';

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
