// The full-text search (#237): every word of the text must be in the row, in any order and in any of the columns, as a part of
// a longer word too. Words of three and more characters are found by the index, shorter ones by looking at each row that is
// left. Which columns are looked into says the module's form; a switch that needs a module that is off does nothing. A word that
// is a product code finds both of its forms (stock/code-forms.ts), the one that was asked for first.
//
// The order: that of the desk field (stock/search-rank.ts) for the text as a whole, then for its words, the worst of them
// counting; then SQLite's rank, for which a name and a number weigh more than a note; then by name.
//
// An item in a location that is inside another one (#23) is found by the names of the places around it too. The index does not
// hold these, or moving one box would write it for every item in there: they are looked up for each search (inBoxes).
//
// null: the module is off, or its index is not ready, or damaged (keep.ts). Then the search of before answers (stock/list.ts).
import { all, int, type Db } from '../../db/sqlite.ts';
import { inBoth } from '../../stock/code-forms.ts';
import { REUSABLE } from '../../stock/items.ts';
import { namesInside, placesAbove } from '../../stock/place-tree.ts';
import { searchRank } from '../../stock/search-rank.ts';
import { read } from '../manifest.ts';
import { isOn } from '../registry.ts';
import { ITEM_COLUMNS, PARTS, type PartName } from './documents.ts';
import { fold, isLong, TRIGRAM, wholeOf, wordsOf } from './fold.ts';
import { goOn, isDamage, isReady, noteDamage } from './keep.ts';
import { search } from './module.ts';

export interface Found {
    readonly ids: readonly number[];
    /** Nothing holds the words; these hold similar ones */
    readonly similar: boolean;
}

type Column = (typeof ITEM_COLUMNS)[number];
/** What a hit in each column counts, in their order. */
const WEIGHTS: Readonly<Record<Column, number>> = { Name: 10, Sku: 10, More: 4, Product: 2, Hazard: 2, Serials: 8, Who: 3, Job: 3, Notes: 1 };
const RANK = `bm25("SearchItems", ${ITEM_COLUMNS.map((column) => WEIGHTS[column]).join(', ')})`;

/** The columns of the items the settings let a search look into. */
function columns(db: Db): Column[] {
    const { product, hazard, serials, checkouts } = search.form;
    return ['Name', 'Sku', 'More', ...(read(db, product) && isOn(db, 'lookup') ? ['Product'] as const : []), ...(read(db, hazard) && isOn(db, 'sds') ? ['Hazard'] as const : []),
        ...(read(db, serials) ? ['Serials'] as const : []), ...(read(db, checkouts) ? ['Who', 'Notes', ...(isOn(db, 'jobs') ? ['Job'] as const : [])] as const : [])];
}

const phrase = (text: string): string => `"${text.replaceAll('"', '""')}"`;
const within = (names: readonly string[], phrases: readonly string[], how: 'AND' | 'OR'): string => `{${names.join(' ')}} : (${phrases.join(` ${how} `)})`;

export interface Condition {
    readonly where: string;
    readonly params: readonly string[];
    /** Whether the index is asked, which alone gives a rank */
    readonly ranked: boolean;
}
/** The condition that every word is in one of the columns of an index, which is called "s" in the statement. */
export function holds(index: string, names: readonly string[], words: readonly string[]): Condition {
    const long = words.filter(isLong), short = words.filter((word) => !isLong(word));
    const here = `(${names.map((name) => `instr("s"."${name}", ?) > 0`).join(' OR ')})`;
    return {
        where: [...(long.length > 0 ? [`"${index}" MATCH ?`] : []), ...short.map(() => here)].join(' AND '),
        params: [...(long.length > 0 ? [within(names, long.map(phrase), 'AND')] : []), ...short.flatMap((word) => names.map(() => word))], ranked: long.length > 0,
    };
}

/** What work gives, asked of an index that is ready; null else, and when it is damaged: then it is made in the background. */
export function asked<T>(db: Db, part: PartName, work: () => T): T | null {
    if (!isOn(db, 'search')) return null;
    try {
        if (isReady(db, part)) return work();
    } catch (error) {
        if (!isDamage(error)) throw error;
        noteDamage(db, error);
    }
    goOn(db.location() ?? '');
    return null;
}

interface Hit { readonly id: number; readonly name: string; readonly sku: string; readonly rank: number }
const INDEX = PARTS.items.index;

function hits(db: Db, names: readonly Column[], words: readonly string[]): Hit[] {
    const { where, params, ranked } = holds(INDEX, names, words);
    return all(db, `SELECT "s".rowid AS "Id", "s"."Name", "s"."Sku", ${ranked ? RANK : '0'} AS "Rank" FROM "${INDEX}" AS "s" WHERE ${where}`, ...params)
        .map((r) => ({ id: Number(r['Id']), name: String(r['Name']), sku: String(r['Sku']), rank: Number(r['Rank']) }));
}

/**
 * The items with every word that the index alone does not find (known: those it does), as a word is in the name of a place around
 * their own: around their usual place, or around the own shelf of a piece. Only locations that are inside another one with such a
 * name cost anything. One statement for all words, as nothing else runs meanwhile: the items there are looked through once.
 */
function inBoxes(db: Db, names: readonly Column[], words: readonly string[], known: readonly Hit[]): Hit[] {
    const above = placesAbove(db), folded = new Map([...above.values()].flat().map(({ name }) => [name, fold(name)]));
    // The words with the same places go together: an item is in one of these, or has them all itself
    const groups = new Map<string, string[]>();
    for (const word of words) {
        const inside = JSON.stringify(namesInside(above, (name) => folded.get(name)!.includes(word))), group = groups.get(inside);
        if (group === undefined) groups.set(inside, [word]);
        else group.push(word);
    }
    const places = [...groups.keys()].filter((inside) => inside !== '[]');
    if (places.length === 0) return [];
    const params: string[] = [JSON.stringify([...new Set(places.flatMap((inside) => JSON.parse(inside) as string[]))]), JSON.stringify(known.map(({ id }) => id))];
    const every = [...groups].map(([inside, group]) => {
        const long = group.filter(isLong), short = holds(INDEX, names, group.filter((word) => !isLong(word)));
        const itself = [...(long.length > 0 ? [`"s".rowid IN (SELECT rowid FROM "${INDEX}" WHERE "${INDEX}" MATCH ?)`] : []), ...(short.where === '' ? [] : [short.where])].join(' AND ');
        params.push(...(inside === '[]' ? [] : [inside]), ...(long.length > 0 ? [within(names, long.map(phrase), 'AND')] : []), ...short.params);
        return inside === '[]' ? itself : `("s".rowid IN (SELECT "Id" FROM "there" WHERE "Place" IN (SELECT "value" FROM json_each(?))) OR (${itself}))`;
    });
    return all(db, `WITH "names" AS MATERIALIZED (SELECT "value" AS "Name" FROM json_each(?)), "there" ("Id", "Place") AS MATERIALIZED (
            SELECT "Id", "Location" FROM "InventoryItems" WHERE "Location" IN (SELECT "Name" FROM "names")
            UNION SELECT "u"."InventoryItemId", "l"."Name" FROM "ItemUnits" AS "u" INNER JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id"
                INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
                WHERE "u"."RetiredAt" IS NULL AND "l"."Name" IN (SELECT "Name" FROM "names"))
        SELECT "s".rowid AS "Id", "s"."Name", "s"."Sku" FROM "${INDEX}" AS "s"
        WHERE "s".rowid IN (SELECT "Id" FROM "there") AND "s".rowid NOT IN (SELECT "value" FROM json_each(?)) AND ${every.join(' AND ')}`, ...params)
        .map((r) => ({ id: Number(r['Id']), name: String(r['Name']), sku: String(r['Sku']), rank: 0 }));
}

/** The best first; only as many are put in order as are asked for, as a short word can be in every item. */
function best(found: readonly Hit[], text: string, words: readonly string[], limit: number): number[] {
    const groups = new Map<number, Hit[]>();
    for (const hit of found) {
        const place = searchRank(hit, text) * 10 + (words.length < 2 ? 0 : Math.max(...words.map((word) => searchRank(hit, word)))), group = groups.get(place);
        if (group === undefined) groups.set(place, [hit]);
        else group.push(hit);
    }
    const ids: number[] = [];
    for (const place of [...groups.keys()].sort((a, b) => a - b)) {
        if (ids.length >= limit) break;
        ids.push(...groups.get(place)!.sort((a, b) => a.rank - b.rank || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id)).map(({ id }) => id));
    }
    return ids.slice(0, limit);
}

/** The most items that are looked at for similar words, and the most that are given. */
const LOOKED_AT = 300, MOST_SIMILAR = 20;
/**
 * Similar words cost the length of the text that is asked for times that of the texts of an item, and nothing else runs meanwhile.
 * So more letters than LONGEST find none, and only so much of an item is read, its name first: together a tenth of a second.
 */
const LONGEST = 60, READ = 1_000;
/** How many mistakes a word may have: none in a short one, and none in one with a digit, as another number is another thing. */
const mistakes = (word: string): number => (/\p{N}/u.test(word) || [...word].length < 4 ? 0 : [...word].length < 8 ? 1 : 2);

/** The fewest mistakes with which a word stands somewhere in the text: letters missing, too many, wrong, or two in the wrong order. */
export function nearest(word: string, text: string): number {
    const letters = [...word], n = letters.length;
    let older: number[] = [], before = Array.from({ length: n + 1 }, (_, i) => i), least = n, last = '';
    for (const letter of text) {
        const now = [0];
        for (let i = 1; i <= n; i++) {
            let cost = Math.min(before[i - 1]! + (letters[i - 1] === letter ? 0 : 1), before[i]! + 1, now[i - 1]! + 1);
            if (i > 1 && older.length > 0 && letters[i - 1] === last && letters[i - 2] === letter) cost = Math.min(cost, older[i - 2]! + 1);
            now.push(cost);
        }
        least = Math.min(least, now[n]!);
        [older, before, last] = [before, now, letter];
    }
    return least;
}

function similar(db: Db, names: readonly Column[], words: readonly string[]): number[] {
    const loose = words.filter((word) => mistakes(word) > 0);
    if (loose.length === 0 || words.join('').length > LONGEST) return [];
    const parts = new Set(loose.flatMap((word) => {
        const letters = [...word];
        return letters.slice(TRIGRAM - 1).map((_, i) => letters.slice(i, i + TRIGRAM).join(''));
    }));
    const text = names.map((name) => `"s"."${name}"`).join(' || char(10) || ');
    return all(db, `SELECT "s".rowid AS "Id", substr(${text}, 1, ${READ}) AS "Text" FROM "${INDEX}" AS "s" WHERE "${INDEX}" MATCH ? ORDER BY ${RANK} LIMIT ?`,
        within(names, [...parts].map(phrase), 'OR'), int(LOOKED_AT)).flatMap((r) => {
        const here = String(r['Text']);
        const wrong = words.map((word) => (mistakes(word) === 0 ? (here.includes(word) ? 0 : Infinity) : nearest(word, here)));
        return wrong.every((n, i) => n <= mistakes(words[i]!)) ? [{ id: Number(r['Id']), wrong: wrong.reduce((sum, n) => sum + n, 0) }] : [];
    }).sort((a, b) => a.wrong - b.wrong).slice(0, MOST_SIMILAR).map(({ id }) => id);
}

/** The items with every word of the text, the best first and at most limit; without a limit all of them, in no order. */
export function findItems(db: Db, query: string, limit: number | null = null): Found | null {
    const words = wordsOf(query);
    if (words.length === 0) return null;
    return asked(db, 'items', () => {
        const names = columns(db), either = words.map(inBoth), byIndex = hits(db, names, either);
        const found = [...byIndex, ...inBoxes(db, names, either, byIndex)];
        if (found.length > 0 || !read(db, search.form.similar)) return { ids: limit === null ? found.map(({ id }) => id) : best(found, wholeOf(query), words, limit), similar: false };
        const ids = similar(db, names, either).slice(0, limit ?? MOST_SIMILAR);
        return { ids, similar: ids.length > 0 };
    });
}

