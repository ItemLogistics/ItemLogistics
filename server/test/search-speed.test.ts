// How long a search of 20,000 items takes (#50), on a SQLite file and on PostgreSQL, which has no index for the parts of a word and looks at
// every item. Nothing else of the server runs meanwhile, so each stays under LIMIT_MS. Those that nobody types may take LONGEST_MS: a sentence
// of nine words that is in every item, as many words as a text may have, and the longest text similar words are looked for. Without a limit nothing is
// put in order, so no weight is worked out, and as many words take UNWEIGHED_MS at most.
//
// The limits are for a fast computer. A slower or busier one gets as much more time as it needs for PLAIN, a plain look at every item, right
// before each search. With SQLite the processor time counts, with PostgreSQL, whose work is done in another process, the clock; the best of a few.
import assert from 'node:assert/strict';
import { test, type TestOptions } from 'node:test';
import { insertMany, int, scalar, withImmediate, type Db } from '../src/db/db.ts';
import { findItems } from '../src/modules/search/find.ts';
import { wordsOf } from '../src/modules/search/fold.ts';
import { openDb } from './any-db.ts';
import { onPostgres } from './postgres-helpers.ts';
import { accessTo, onPostgresNow, ready, searchPlace, touch } from './search-helpers.ts';

const ITEMS = 20_000, LIMIT_MS = 300, LONGEST_MS = 1_000, UNWEIGHED_MS = 500, TRIES = 7;
const PLAIN = `SELECT count(*) FROM "SearchItems" AS "s" WHERE ${Array.from({ length: 8 }, (_, i) => `replace("s"."More", ?1 || '${i}', '') <> "s"."More"`).join(' OR ')}`;
/** What PLAIN takes on a fast computer that does nothing else. */
const PLAIN_MS = { sqlite: 45, postgres: 26 };
/** Names, places and descriptions as a workshop has them; each number has its own. */
const WORDS = ['Schraube', 'Mutter', 'Kabel', 'Bohrer', 'Dichtung', 'Leiste', 'Zange', 'Ventil', 'Filter', 'Riemen', 'Lager', 'Stecker', 'Pumpe'];
const COLUMNS = ['Id', 'Name', 'SKU', 'Location', 'Description', 'Quantity', 'LocationRequired', 'MinimumQuantity', 'IsPublic', 'IsMetadataMatched', 'CreatedAt', 'UpdatedAt', 'CreatedByUserId', 'ItemType'];
const row = (i: number): (string | bigint)[] => [int(i), `${WORDS[i % WORDS.length]!} M${i % 7} verzinkt ${i}`, `ART-${i}`, `Regal ${i % 300}`,
    `Für die Montage an Maschinen der Reihe ${i % 7}, geprüft nach Norm ${i % 13}. Trocken lagern, nicht über 40 Grad. Nachbestellung über den Einkauf, Lieferzeit etwa zwei Wochen, Verpackung zu je 100 Stück.`,
    1n, 0n, 0n, 0n, 0n, 'x', 'x', 1n, 0n];

/** 32 words that are in every item: no search looks for more. */
const MOST = 'für die montage an maschinen der reihe geprüft nach norm trocken lagern nicht über 40 grad nachbestellung den einkauf lieferzeit etwa zwei wochen verpackung zu je 100 stück verzinkt art- regal m';

function speed(kind: keyof typeof PLAIN_MS, options: TestOptions, begin: () => void): void {
    test(`20,000 items: an ordinary search and a misspelt one under ${LIMIT_MS} ms on a fast computer (${kind})`, options, async (t) => {
        begin();
        const file = searchPlace(t, 'jobs'), db = accessTo(file), filled = openDb(file);
        withImmediate(filled, () => insertMany(filled, 'InventoryItems', COLUMNS, Array.from({ length: ITEMS }, (_, i) => row(i + 1))));
        filled.close();
        await touch(db);
        await ready(file, ['items']);
        assert.equal(wordsOf(MOST).length, 32);
        const now = (): number => {
            const { user, system } = process.cpuUsage();
            return kind === 'sqlite' ? (user + system) / 1000 : performance.now();
        };
        const timed = <T>(d: Db, work: (d: Db) => T): [ms: number, T] => { const began = now(), result = work(d); return [now() - began, result]; };
        const took: string[] = [], slow: string[] = [];
        let fastest = Infinity;
        for (const [what, query, similar, limit] of [['one word', 'schraube', false, LIMIT_MS], ['three words', 'kabel verzinkt 19996', false, LIMIT_MS], ['nearly every item', 'e', false, LIMIT_MS], ['two words of every item', 'montage maschinen', false, LIMIT_MS], ['misspelt', 'schruabe', true, LIMIT_MS],
            ['a sentence of every item', 'geprüft nach norm trocken lagern lieferzeit etwa zwei wochen', false, LONGEST_MS], ['the most words', MOST, false, LONGEST_MS], ['the most words without a limit', MOST, false, UNWEIGHED_MS], ['misspelt, the longest', 'montgae maschnien nachbestelung verpackungg lieferzeitt wochenn', true, LONGEST_MS]] as const) {
            let best = Infinity, real = Infinity;
            for (let i = 0; i < TRIES; i++) db.read((d) => {
                const [plain] = timed(d, () => assert.equal(scalar(d, PLAIN, 'no item has this'), 0));
                const [ms, found] = timed(d, () => findItems(d, query, limit === UNWEIGHED_MS ? null : 50)!);
                [best, real] = [Math.min(best, ms / Math.max(1, plain / PLAIN_MS[kind])), Math.min(real, ms)];
                fastest = Math.min(fastest, plain);
                assert.deepEqual([found.ids.length > 0, found.similar], [true, similar], what);
            });
            took.push(`${what} ${best.toFixed(0)} ms (measured ${real.toFixed(0)})`);
            if (best > limit) slow.push(what);
        }
        t.diagnostic(`${took.join(', ')}; the plain look ${fastest.toFixed(1)}`);
        assert.deepEqual(slow, []);
    });
}
speed('sqlite', {}, () => {});
speed('postgres', onPostgres, onPostgresNow);
