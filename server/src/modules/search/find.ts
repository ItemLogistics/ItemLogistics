// The full-text search (#237): every word of the text must be in the row, in any order and in any of the columns, as a part of
// a longer word too. With SQLite words of three and more characters are found by the index, shorter ones by looking at each row that is
// left; PostgreSQL looks at each row for every word, and finds the same. Which columns are looked into says the module's form; a switch
// that needs a module that is off does nothing. A word that is a product code finds both of its forms (stock/code-forms.ts), the one that
// was asked for first.
//
// The order: that of the desk field (stock/search-rank.ts) for the text as a whole, then for its words, the worst of them
// counting; then for each word what the columns that hold it weigh, a name and a number more than a note; then by name, then by Id. It is
// the same with both databases, so nothing in it comes from an index.
//
// An item in a location that is inside another one (#23) is found by the names of the places around it too. The index does not
// hold these, or moving one box would write it for every item in there: they are looked up for each search (inBoxes).
//
// null: the module is off, or its index is not ready, or damaged (keep.ts). Then the search of before answers (stock/list.ts).
import { all, int, type Db, type Row } from '../../db/db.ts';
import { rowIdOf, type SearchIndex } from '../../db/search-names.ts';
import { inBoth } from '../../stock/code-forms.ts';
import { idsIn, textsIn } from '../../stock/in-list.ts';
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
    /** The values ?1, ?2 and so on: first the words in their order, then what else the condition needs. */
    readonly params: readonly string[];
}
const contains = (name: string, word: number): string => `instr("s"."${name}", ?${word + 1}) > 0`;
/** The condition that each word, a number in the list of those the statement has as ?1, ?2 and so on, is in one of the columns. */
const inColumns = (names: readonly string[], words: readonly number[]): string => words.map((word) => `(${names.map((name) => contains(name, word)).join(' OR ')})`).join(' AND ');
/** The condition that every word is in one of the columns of an index, which is called "s" in the statement. */
export function holds(db: Db, index: SearchIndex, names: readonly string[], words: readonly string[]): Condition {
    const every = words.map((_, i) => i), long = db.postgres === undefined ? words.filter(isLong) : [];
    if (long.length === 0) return { where: inColumns(names, every), params: words };
    const short = every.filter((i) => !isLong(words[i]!));
    return { where: `"s"."${index}" MATCH ?${words.length + 1}${short.length > 0 ? ` AND ${inColumns(names, short)}` : ''}`, params: [...words, within(names, long.map(phrase), 'AND')] };
}

/** What work gives, asked of an index that is ready; null else, and when it is damaged: then it is made in the background. */
export function asked<T>(db: Db, part: PartName, work: () => T): T | null {
    if (!isOn(db, 'search')) return null;
    try {
        if (isReady(db, part)) return work();
    } catch (error) {
        if (!isDamage(db, error)) throw error;
        noteDamage(db, error);
    }
    goOn(db.location() ?? '');
    return null;
}

interface Hit { readonly id: number; readonly name: string; readonly sku: string }
const INDEX = PARTS.items.index;
const hitOf = (r: Row): Hit => ({ id: Number(r['Id']), name: String(r['Name']), sku: String(r['Sku']) });

function hits(db: Db, names: readonly Column[], words: readonly string[]): Hit[] {
    const { where, params } = holds(db, INDEX, names, words);
    return all(db, `SELECT "s".${rowIdOf(db)} AS "Id", "s"."Name", "s"."Sku" FROM "${INDEX}" AS "s" WHERE ${where} -- any order`, ...params).map(hitOf);
}

/**
 * The items with every word that the index alone does not find (known: those it does), as a word is in the name of a place around
 * their own: around their usual place, or around the own shelf of a piece. Only locations that are inside another one with such a
 * name cost anything. One statement for all words, as nothing else runs meanwhile: the items there are looked through once.
 */
function inBoxes(db: Db, names: readonly Column[], words: readonly string[], known: readonly Hit[]): Hit[] {
    const above = placesAbove(db), folded = new Map([...above.values()].flat().map(({ name }) => [name, fold(name)]));
    // The words with the same places go together: an item is in one of these, or has them all itself
    const groups = new Map<string, number[]>();
    words.forEach((word, i) => {
        const inside = JSON.stringify(namesInside(above, (name) => folded.get(name)!.includes(word))), group = groups.get(inside);
        if (group === undefined) groups.set(inside, [i]);
        else group.push(i);
    });
    const places = [...groups.keys()].filter((inside) => inside !== '[]');
    if (places.length === 0) return [];
    const id = rowIdOf(db), params: string[] = [...words, JSON.stringify([...new Set(places.flatMap((inside) => JSON.parse(inside) as string[]))]), JSON.stringify(known.map((hit) => hit.id))];
    const every = [...groups].map(([inside, group]) => {
        const long = db.postgres === undefined ? group.filter((i) => isLong(words[i]!)) : [], short = group.filter((i) => !long.includes(i));
        const itself = [...(long.length > 0 ? [`"s".${id} IN (SELECT ${id} FROM "${INDEX}" WHERE "${INDEX}" MATCH ?${params.push(within(names, long.map((i) => phrase(words[i]!)), 'AND'))})`] : []),
            ...(short.length > 0 ? [inColumns(names, short)] : [])].join(' AND ');
        return inside === '[]' ? itself : `("s".${id} IN (SELECT "Id" FROM "there" WHERE "Place" IN ${textsIn(`?${params.push(inside)}`)}) OR (${itself}))`;
    });
    return all(db, `WITH "names" ("Name") AS MATERIALIZED ${textsIn(`?${words.length + 1}`)}, "there" ("Id", "Place") AS MATERIALIZED (
            SELECT "Id", "Location" FROM "InventoryItems" WHERE "Location" IN (SELECT "Name" FROM "names")
            UNION SELECT "u"."InventoryItemId", "l"."Name" FROM "ItemUnits" AS "u" INNER JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id"
                INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
                WHERE "u"."RetiredAt" IS NULL AND "l"."Name" IN (SELECT "Name" FROM "names"))
        SELECT "s".${id} AS "Id", "s"."Name", "s"."Sku" FROM "${INDEX}" AS "s"
        WHERE "s".${id} IN (SELECT "Id" FROM "there") AND "s".${id} NOT IN ${idsIn(`?${words.length + 2}`)} AND ${every.join(' AND ')} -- any order`, ...params).map(hitOf);
}

/** Stands between the columns of a row that is read as one text and so is taken out of them; and as many rows are read at once. */
const BETWEEN = '\x1f', AT_ONCE = 1_000;
/** Up to so many words the statement counts them. */
const FEW = 5;
/**
 * What the columns that hold a word count, for all words together, by Id. A few words are looked for in the statement, so that the texts stay in
 * the database. That reads each column again for every word, which with many words takes several times as long as looking for them here.
 */
function weights(db: Db, names: readonly Column[], words: readonly string[], found: readonly Hit[]): Map<number, number> {
    const id = rowIdOf(db);
    if (words.length <= FEW) {
        const sum = names.flatMap((name) => words.map((_, word) => `CASE WHEN ${contains(name, word)} THEN ${WEIGHTS[name]} ELSE 0 END`)).join(' + ');
        return new Map(all(db, `SELECT "s".${id} AS "Id", ${sum} AS "Weight" FROM "${INDEX}" AS "s" WHERE "s".${id} IN ${idsIn(`?${words.length + 1}`)} -- any order`,
            ...words, JSON.stringify(found.map((hit) => hit.id))).map((r) => [Number(r['Id']), Number(r['Weight'])]));
    }
    const text = names.map((name) => `replace("s"."${name}", '${BETWEEN}', ' ')`).join(` || '${BETWEEN}' || `), sums = new Map<number, number>();
    for (let at = 0; at < found.length; at += AT_ONCE) {
        const ids = JSON.stringify(found.slice(at, at + AT_ONCE).map((hit) => hit.id));
        for (const r of all(db, `SELECT "s".${id} AS "Id", ${text} AS "Text" FROM "${INDEX}" AS "s" WHERE "s".${id} IN ${idsIn()} -- any order`, ids))
            sums.set(Number(r['Id']), String(r['Text']).split(BETWEEN).reduce((sum, here, i) => (here === '' ? sum : sum + words.filter((word) => here.includes(word)).length * WEIGHTS[names[i]!]), 0));
    }
    return sums;
}

/** The best first; only as many are weighed and put in order as are asked for, as a short word can be in every item. */
function best(db: Db, names: readonly Column[], found: readonly Hit[], text: string, words: readonly string[], limit: number): number[] {
    const groups = new Map<number, Hit[]>();
    for (const hit of found) {
        const place = searchRank(hit, text) * 10 + (words.length < 2 ? 0 : Math.max(...words.map((word) => searchRank(hit, word)))), group = groups.get(place);
        if (group === undefined) groups.set(place, [hit]);
        else group.push(hit);
    }
    const ids: number[] = [];
    for (const place of [...groups.keys()].sort((a, b) => a - b)) {
        if (ids.length >= limit) break;
        const group = groups.get(place)!, sums = group.length < 2 ? new Map<number, number>() : weights(db, names, words.map(inBoth), group);
        const weight = (hit: Hit): number => sums.get(hit.id) ?? 0;
        ids.push(...group.sort((a, b) => weight(b) - weight(a) || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id)).map(({ id }) => id));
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

/** The items with the most of these parts of a word in the columns, those with as many by Id, and the beginning of their text. */
function alike(db: Db, names: readonly Column[], parts: readonly string[]): Row[] {
    const id = rowIdOf(db), text = names.map((name) => `"s"."${name}"`).join(" || '\n' || ");
    if (db.postgres !== undefined) return all(db, `WITH "texts" ("Id", "Text") AS MATERIALIZED (SELECT "s"."Id", ${text} FROM "${INDEX}" AS "s")
        SELECT "m"."Id", "m"."Text" FROM (SELECT "x"."Id", substr("x"."Text", 1, ${READ}) AS "Text", ${parts.map((_, i) => `CASE WHEN instr("x"."Text", ?${i + 1}) > 0 THEN 1 ELSE 0 END`).join(' + ')} AS "Parts"
            FROM "texts" AS "x" ORDER BY "Parts" DESC, "x"."Id" LIMIT ?${parts.length + 1}) AS "m" WHERE "m"."Parts" > 0 ORDER BY "m"."Parts" DESC, "m"."Id"`, ...parts, int(LOOKED_AT));
    return all(db, `SELECT "s".${id} AS "Id", substr(${text}, 1, ${READ}) AS "Text" FROM (SELECT "i".${id} AS "Id", count(*) AS "Parts" FROM ${textsIn()} AS "p" CROSS JOIN "${INDEX}" AS "i"
            WHERE "i"."${INDEX}" MATCH "p"."value" GROUP BY "i".${id} ORDER BY count(*) DESC, "i".${id} LIMIT ?) AS "most"
        INNER JOIN "${INDEX}" AS "s" ON "s".${id} = "most"."Id" ORDER BY "most"."Parts" DESC, "most"."Id"`, JSON.stringify(parts.map((part) => within(names, [phrase(part)], 'OR'))), int(LOOKED_AT));
}

function similar(db: Db, names: readonly Column[], words: readonly string[]): number[] {
    const loose = words.filter((word) => mistakes(word) > 0);
    if (loose.length === 0 || words.join('').length > LONGEST) return [];
    const parts = new Set(loose.flatMap((word) => {
        const letters = [...word];
        return letters.slice(TRIGRAM - 1).map((_, i) => letters.slice(i, i + TRIGRAM).join(''));
    }));
    return alike(db, names, [...parts]).flatMap((r) => {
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
        if (found.length > 0 || !read(db, search.form.similar)) return { ids: limit === null ? found.map(({ id }) => id) : best(db, names, found, wholeOf(query), words, limit), similar: false };
        const ids = similar(db, names, either).slice(0, limit ?? MOST_SIMILAR);
        return { ids, similar: ids.length > 0 };
    });
}

