// The lines of the activity log in the language of the page (src/activity/text.ts, sentences.ts): every sentence with each of its tails,
// in English byte for byte what is stored; names and notes with quotes, brackets and line breaks; every line the contract test
// recorded; that no writer of a line, and no end it can give one, is missing in the list; and that the index of the search is made
// anew when a translation changes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SENTENCES, TAILS, type Tail } from '../src/activity/sentences.ts';
import { inOthers, searchLogIn, shownDetails } from '../src/activity/text.ts';
import { format } from '../src/lib/texts.ts';
import { VERSION } from '../src/modules/search/keep.ts';
import { DEFAULT_LANGUAGE, LANGUAGES, type Translate } from '../src/modules/texts/catalog.ts';
import { STORED_TEXTS } from '../src/modules/texts/stored.ts';
import type { RecordRow } from '../src/stock/dto.ts';
import { linkedText } from '../src/stock/unit-write.ts';
import { NOT_OUT, UNIT_LOG } from '../src/stock/units.ts';
import { computing } from './helpers.ts';
import { REPOSITORY, repositoryTexts } from './texts-helpers.ts';

const [en, de] = ['en', 'de'].map((lang) => repositoryTexts().translator(lang)) as [Translate, Translate];
/** What was read out of a line: the sentences with their values; null when it is shown as it is stored. */
function read(action: string, details: string): unknown[] | null {
    const got: unknown[] = [];
    shownDetails((text, ...values) => (got.push([text, ...values]), text), action, details);
    return got.length === 0 ? null : got;
}
const both = (action: string, stored: string, german: string): void => {
    assert.equal(shownDetails(en, action, stored), stored);
    assert.equal(shownDetails(de, action, stored), german);
};

const COUNTED = /\{(\d)\}(?=x | items | per kit )/g;
/** Values for a sentence: a count where one belongs, else names nobody would like to read back. */
function valuesFor(text: string): string[] {
    const counts = new Set([...text.matchAll(COUNTED)].map((m) => Number(m[1])));
    return [...text.matchAll(/\{\d\}/g)].map((_, i) => (counts.has(i) ? '12' : ['Bohrer "5\' lang" (S/N A-1)', '<b>Regal</b> & Co: 3', 'O\'Neill: {0}', 'Zeile\nzwei'][i]!));
}
const TAIL_VALUES: Readonly<Record<Tail, string[]>> = { job: ['J-7 (b)'], qty: ['3'], notOut: [], gone: [], without: ["A'1"], until: ['B, 2'], role: ['Viewer', 'Admin'] };

test('every sentence, alone and with each of its tails: the values are read back, and English is what is stored', () => {
    let lines = 0;
    for (const [action, sentences] of Object.entries(SENTENCES)) for (const { text, tails } of sentences) {
        const values = valuesFor(text), several = tails.length > 1 ? [[...tails]] : [];
        assert.deepEqual([...text.matchAll(/\{(\d)\}/g)].map((m) => Number(m[1])), values.map((_, i) => i), `${text}: its values in the order of their numbers`);
        for (const behind of [[], ...tails.map((tail) => [tail]), ...several]) {
            const line = format(text, ...values) + behind.map((tail) => format(TAILS[tail], ...TAIL_VALUES[tail])).join('');
            assert.deepEqual(read(action, line)?.filter((got) => !STORED_TEXTS.includes((got as string[])[0]!)), [[text, ...values], ...behind.map((tail) => [TAILS[tail], ...TAIL_VALUES[tail]])], line);
            assert.equal(shownDetails(en, action, line), line);
            const german = de(text, ...values) + behind.map((tail) => de(TAILS[tail], ...TAIL_VALUES[tail].map((v) => (tail === 'role' ? de(v) : v)))).join('');
            assert.equal(shownDetails(de, action, line), german);
            assert.notEqual(german, line);
            lines++;
        }
    }
    assert.ok(lines > 95, `${lines} lines`);
});

test('in German', () => {
    both('CheckOut', "'Max' checked out 2x 'Bohrer'", '„Max“ hat 2x „Bohrer“ ausgeliehen');
    both('CheckOut', "'Max' checked out 2x 'Bohrer' (job J-7)", '„Max“ hat 2x „Bohrer“ ausgeliehen (Auftrag J-7)');
    both('CheckInUndone', "1x 'Bohrer' in check again at 'Rücklauf', without S/N 5", '1x „Bohrer“ wieder in Prüfung an „Rücklauf“, ohne S/N 5');
    both('Lost', "1x 'Bohrer (S/N 5)' marked as lost (checked out by 'In check: Rücklauf')", '1x „Bohrer (S/N 5)“ als verloren gemeldet (zuletzt bei „In Prüfung: Rücklauf“)');
    both('WriteOff', "1x 'Bohrer' written off (lost by 'Max'), quantity is now 3", '1x „Bohrer“ abgeschrieben (zuletzt bei „Max“), die Menge ist jetzt 3');
    both('LocationChanged', "'Bohrer' location changed from 'none' to 'Regal'", 'Lagerort von „Bohrer“ gesetzt auf „Regal“, vorher keiner');
    both('LocationChanged', "'Bohrer' location changed from 'Regal' to 'none'", 'Lagerort von „Bohrer“ entfernt, vorher „Regal“');
    both('UnitRemoved', "Removed serial number '5' from 'Bohrer', the piece is gone, quantity is now 3", 'Seriennummer „5“ von „Bohrer“ entfernt, das Stück ist weg, die Menge ist jetzt 3');
    both('Updated', "User 'max' updated, role changed from Viewer to Staff", 'Benutzer „max“ geändert, Rolle von Betrachter auf Mitarbeiter geändert');
    both('LocationMoved', "Location 'Kiste' with 1 item moved from 'none' to 'Regal'", 'Lagerort „Kiste“ mit 1 Artikel in „Regal“ gelegt');
    both('KitComponentQuantity', "Set 'Schraube' to 4 per kit in 'Koffer'", 'Menge von „Schraube“ im Kit „Koffer“ auf 4 je Kit geändert');
    // None of these is in the records of the contract test
    both('CheckDone', "1x 'Bohrer' checked and back in stock", '1x „Bohrer“ geprüft und wieder auf Lager');
    both('PasswordResetRequested', 'Password reset link emailed', 'Link zum Zurücksetzen des Passworts per E-Mail gesendet');
    both('System', 'Initial admin account created', 'Erstes Administratorkonto angelegt');
});

const asStored = (action: string, lines: readonly string[]): void => {
    for (const details of lines) {
        assert.equal(read(action, details), null, `${action} ${details}`);
        both(action, details, details);
    }
};

test('the note of a use is free text: it stays as it is, also with brackets, a job number and quotes in it', () => {
    both('Consume', "Consumed 1x 'Glue': Bracket 'L' for O'Neill, hall 3", "1x „Glue“ verbraucht: Bracket 'L' for O'Neill, hall 3");
    both('Consume', "Consumed 1x 'Glue' for 'ACME': see: 'A' for 'B' (5)", "1x „Glue“ für „ACME“ verbraucht: see: 'A' for 'B' (5)");
    both('Consume', "Consumed 1x 'Glue' for 'ACME' (job J-1): (job 2): 'x' for 'y' (job: 3)", "1x „Glue“ für „ACME“ verbraucht (Auftrag J-1): (job 2): 'x' for 'y' (job: 3)");
    both('Consume', "Consumed 1x 'O'Neill (job 1)' for 'A: B'", "1x „O'Neill (job 1)“ für „A: B“ verbraucht");
    both('Consume', "Consumed 1x 'Glue' (job J-1)", '1x „Glue“ verbraucht (Auftrag J-1)');
    both('Restock', "Restocked 5x 'Glue': \"one\"\n<two> {0}", '5x „Glue“ aufgefüllt: "one"\n<two> {0}');
    both('Restock', "Restocked 5x 'Glue': ", '5x „Glue“ aufgefüllt: ');
    // The note could begin at two places: which part of it is the name cannot be known
    asStored('Restock', ["Restocked 5x 'Rohr 'A': 5m'", "Restocked 5x 'Glue': Bracket 'L'", "Restocked 5x 'Rohr 'A': 5m': new"]);
    asStored('Consume', ["Consumed 1x 'Glue 'X': blau' for 'Max'", "Consumed 1x 'Glue' for 'ACME': see ': 'A' for 'B'", "Consumed 1x 'Glue' (job 1)' (job 2)", "Consumed 1x 'Glue' (job 1): 'A' (job 2)",
        "Consumed 1x 'Glue' or so: x"]);
});

test('a line that fits one sentence in two ways is not taken for another sentence of the action', () => {
    asStored('Consume', ["Consumed 1x 'Glue' for 'Hall 3' for 'ACME'", "Consumed 2x 'A' for 'B' for 'Max' (job 5): x"]);
    asStored('UnitMoved', ["'Saw' moved from 'Shelf' to 'Box' moved from 'none' to 'Bin'", "'Saw' moved from 'none' to 'Box' moved from 'Shelf' to 'Bin'"]);
    asStored('LocationMoved', ["Location 'Box' with 3 items moved from 'Hall' to 'Bin' moved from 'none' to 'Yard'", "Location 'Box' with 1 item moved from 'A' to 'B' with 2 items moved from 'none' to 'C'"]);
    asStored('LocationChanged', ["'Saw' location changed from 'none' to 'A' location changed from 'B' to 'none'"]);
    asStored('MaintenanceOut', ["Sent 1x 'Saw' out for maintenance to 'A' out for maintenance to 'B'"]);
    asStored('UnitLinked', ["'Saw' is the piece held by 'A' is the piece lost by 'B'"]);
    // One way only: the name of the vendor would end with a quote
    both('MaintenanceOut', "Sent 1x 'A' out for maintenance to 'B' out for maintenance", "1x „A' out for maintenance to 'B“ in Wartung gegeben");
    both('MaintenanceOut', "Sent 1x 'Saw' out for maintenance to 'ACME'", '1x „Saw“ an „ACME“ in Wartung gegeben');
});

test('names with quotes and brackets; what is no known sentence, or could be read in two ways, is shown as it is stored', () => {
    both('CheckOut', "'O'Neill' checked out 1x '5' Kabel (rot)'", "„O'Neill“ hat 1x „5' Kabel (rot)“ ausgeliehen");
    both('CheckOut', "''' checked out 1x ''''", "„'“ hat 1x „''“ ausgeliehen");
    both('UnitRenamed', "Changed serial number 'A' of 'B' to '<i>\"'", 'Seriennummer „A“ von „B“ geändert in „<i>"“');
    const same: [action: string, details: string][] = [
        ['CheckOut', "'A' checked out 1x 'B' checked out 1x 'C'"], ['CheckOut', "'Max' checked out 1x 'Saw' (job A)' (job B)"], ['LocationRenamed', "Location 'A' renamed to 'B' renamed to 'C'"],
        ['CheckOut', "'Max' checked out 1x 'Saw' and more"], ['CheckOut', "'Max' checked out 12345678901x 'Saw'"], ['CheckOut', "'Max' checked out -1x 'Saw'"], ['CheckOut', " 'Max' checked out 1x 'Saw'"],
        ['WriteOff', "1x 'Saw' written off (lost by 'Max'), quantity is now 3 or so"], ['Updated', "User 'max' updated, role changed from A to B to C"], ['Login', 'User logged in twice'],
        ['CheckIn', "'Max' checked out 1x 'Saw'"], ['LocationCleared', "'Saw' location cleared"], ['constructor', "'Max'"], ['__proto__', 'x'], ['CheckOut', ''], ['', ''],
    ];
    for (const [action, details] of same) asStored(action, [details]);
    assert.equal(shownDetails(de, 'CheckOut', null), null);
});

test('no text takes long, however it is made', () => {
    const parts = ["' for '' (job ", "': ", "' (job ", '): ', "'", "' checked out 1x '", "' to '", "' moved from '", "' updated, role changed from  to ", ' (job ', ', without S/N ', '1'], long = 65_536;
    const lines = parts.flatMap((part) => {
        const text = part.repeat(Math.ceil(long / part.length));
        return Object.entries(SENTENCES).flatMap(([action, list]) => list.flatMap(({ text: sentence }) => {
            const line = format(sentence, ...valuesFor(sentence).map((value) => (value === '12' ? value : text)));
            return [[action, line], [action, `${line}: ${text}`]] as const;
        }));
    });
    let slowest = 0;
    for (const [action, line] of lines) {
        const took = computing();
        assert.equal(shownDetails(en, action, line), line);
        slowest = Math.max(slowest, took());
    }
    // A few milliseconds each at most; one expression for the whole sentence took minutes
    assert.ok(slowest < 1_000, `${Math.round(slowest)} ms for one of ${lines.length}`);
});

test('every line the contract test recorded is known, and in English it is what is stored', () => {
    const found = new Map<string, readonly [string, string]>(), folder = join(REPOSITORY, 'tests/contract/expected');
    const look = (value: unknown): void => {
        if (typeof value !== 'object' || value === null) return;
        const { action, Action = action, details, Details = details } = value as Record<string, unknown>;
        if (typeof Action === 'string' && typeof Details === 'string') found.set(JSON.stringify([Action, Details]), [Action, Details]);
        Object.values(value).forEach(look);
    };
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.json'))) look(JSON.parse(readFileSync(join(folder, name), 'utf8')));
    assert.ok(found.size >= 260, `${found.size} lines`);
    for (const [action, details] of found.values()) {
        assert.notEqual(read(action, details), null, `${action}: ${details}`);
        assert.equal(shownDetails(en, action, details), details);
    }
});

/** From an opening bracket to the one that closes it, over strings and templates. */
function closing(source: string, from: number): number {
    const open: string[] = [];
    for (let i = from; i < source.length; i++) {
        const c = source[i]!, inside = open.at(-1);
        if (inside === "'" || inside === '`') {
            if (c === '\\') i++;
            else if (c === inside) open.pop();
            else if (inside === '`' && c === '$' && source[i + 1] === '{') { open.push('}'); i++; }
        } else if (c === "'" || c === '`') open.push(c);
        else if (c === '(' || c === '{' || c === '[') open.push(c === '(' ? ')' : c === '{' ? '}' : ']');
        else if (c === inside) {
            open.pop();
            if (open.length === 0) return i;
        }
    }
    throw new Error('no closing bracket');
}
function closingQuote(source: string, from: number): number {
    for (let i = from + 1; i < source.length; i++) {
        if (source[i] === '\\') i++;
        else if (source[i] === source[from]) return i;
        else if (source[from] === '`' && source.startsWith('${', i)) i = closing(source, i + 1);
    }
    throw new Error('no end of the text');
}

const FILES = readdirSync(join(REPOSITORY, 'server/src'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts')).sort()
    .map((file) => [file, readFileSync(join(REPOSITORY, 'server/src', file), 'utf8')] as const);
const SOURCE = new Map(FILES);
/** The words a line gets from elsewhere in the source, by what stands in the template: where they are written. */
const WORDS: readonly (readonly [expression: RegExp, file: string, written: RegExp])[] = [
    [/^jobSuffix\(job\)$/, 'stock/borrower.ts', /const jobSuffix = .*/],
    [/^ofClient\(/, 'stock/client-machines.ts', /const ofClient = .*/],
    [/^TYPE_NAMES\[item\.type\]$/, 'stock/item-write.ts', /const TYPE_NAMES = .*/],
    [/^what$/, 'stock/locations.ts', /what = items === 0 .*/],
    [/^without$/, 'stock/reopen.ts', /const without = .*/],
    [/^more$/, 'stock/unit-edit.ts', /(?<=function changeQuantity[^]*?return '';[^]*?)return .*(?=\n\})/],
    [/^(from|to)$/, 'stock/item-convert.ts', /const \[from, to\] = .*/],
];
/** What stands in a line without quotes around it and is no wording: counts, roles, the job number, a number of a piece, the note. */
const BARE = /^(?:(?:\w+\.)*quantity|left|items|notes|job|role\((?:user|edit)\.role\)|(?:before|old\.unit!)\.serialNumber)$/;

/** The texts written in a piece of the source, each with everything it can become. */
function textsIn(code: string): string[] {
    const found: string[] = [];
    for (let i = 0; i < code.length; i++) {
        if (code[i] !== "'" && code[i] !== '`') continue;
        const end = closingQuote(code, i), text = code.slice(i + 1, end);
        found.push(...(code[i] === '`' ? madeOf(text) : [text]));
        i = end;
    }
    return found;
}
/** Every line a template can make, with {} for a value. */
function madeOf(template: string): string[] {
    let made = [''], i = 0;
    while (i < template.length) {
        let next = [template[i]!], end = i + 1;
        if (template.startsWith('${', i)) {
            end = closing(template, i + 1) + 1;
            const code = template.slice(i + 2, end - 1), elsewhere = WORDS.find(([expression]) => expression.test(code));
            const written = textsIn(code.replace(/\['\w+'\]/g, ''));
            if (template[i - 1] === "'" && template[end] === "'") {
                assert.deepEqual(written.filter((text) => text !== 'none'), [], `a word in the place of a value: ${code}`);
                next = ['{}'];
            } else if (elsewhere !== undefined) next = textsIn(elsewhere[2].exec(SOURCE.get(elsewhere[1])!)![0]);
            else if (written.length > 0) next = written;
            else {
                assert.match(code, BARE, 'words from a place this test does not know: add it to WORDS');
                next = ['{}'];
            }
        }
        [made, i] = [made.flatMap((start) => next.map((text) => start + text)), end];
    }
    return made;
}
/** Every line of the list for an action, with {} for a value: each sentence with any of its tails in their order. */
const listed = (action: string): Set<string> => new Set((SENTENCES[action] ?? []).flatMap(({ text, tails }) => {
    const lines = tails.reduce<string[]>((before, tail) => [...before, ...before.map((line) => line + TAILS[tail])], [text]).map((line) => line.replace(' with 1 item ', ' with {} item ').replace(/\{\d\}/g, '{}'));
    return action === 'Consume' || action === 'Restock' ? [...lines, ...lines.map((line) => `${line}: {}`)] : lines;
}));

test('every line the source writes is in the list of the sentences', () => {
    // PART_LOG.in and so on, with the action it is
    const names = new Map<string, string>(FILES.flatMap(([, source]) => [...source.matchAll(/const (\w+_LOG) = \{([^}]*)\}/g)]
        .flatMap(([, name, body]) => [...body!.matchAll(/(\w+): (?:N\()?'(\w+)'/g)].map(([, key, action]) => [`${name}.${key}`, action!] as const))));
    const wrong: string[] = [], seen = new Set<string>(), elsewhere: string[] = [];
    const known = (file: string, actions: readonly string[], lines: readonly string[]): void => {
        const lists = actions.map((action) => [action, listed(action)] as const);
        for (const [action, list] of lists) {
            seen.add(action);
            if (!lines.some((line) => list.has(line))) wrong.push(`${file}: ${action} has none of ${lines.join(' | ')}`);
        }
        for (const line of lines) if (!lists.some(([, list]) => list.has(line))) wrong.push(`${file}: ${actions.join(', ')} ${line}`);
    };
    for (const [file, source] of FILES) {
        for (const call of source.matchAll(/(?:\bchange\.log|\binto\.line|(?<![.\w])log)\((?!\w+: )(?=change|db,|'[A-Z]|\w+_LOG|assigned|id,)/g)) {
            const at = call.index + call[0].length - 1, args = source.slice(at + 1, closing(source, at)), details = args.indexOf('`');
            const actions = [...args.matchAll(/'([A-Z]\w+)'(?=\s*[:,)])|\b(\w+_LOG\.\w+)/g)].map((m) => m[1] ?? names.get(m[2]!)!).filter((action) => action !== undefined && !['User'].includes(action));
            if (actions.length === 0) continue; // a line of the server's own log
            if (details < 0) {
                elsewhere.push(`${file}: ${args}`);
                continue;
            }
            // The template, and what is added to it; a type is converted to the other one only
            const end = closingQuote(args, details), added = textsIn(args.slice(end + 1));
            known(file, actions, madeOf(args.slice(details + 1, end)).flatMap((line) => (added.length === 0 ? [line] : added.map((text) => line + text))).filter((line) => !/ from (\w+) to \1$/.test(line)));
        }
        for (const [, action, details] of source.matchAll(/VALUES \(\?, \?, '(\w+)', NULL, NULL, '([^']+)'/g)) known(file, [action!], [details!]);
    }
    assert.deepEqual(wrong, []);
    // The text comes from elsewhere: from the parameter of setPassword, with what local-reset.ts gives it, and from linkedText
    assert.deepEqual(elsewhere, ["accounts/users.ts: db, user, 'PasswordReset', details, now, false", 'stock/unit-write.ts: UNIT_LOG.linked, item.id, linkedText(item, linked, record.unit)']);
    const given = [/details = (`Password reset [^`]*`)/.exec(SOURCE.get('accounts/users.ts')!)![1]!, /setPassword\(.*, ('[^']+')\)/.exec(SOURCE.get('accounts/local-reset.ts')!)![1]!];
    known('accounts', ['PasswordReset'], given.flatMap(textsIn));
    // The end of a line about a new number is given to enter: the quantity as above, or this one
    assert.deepEqual([...SOURCE.get('stock/unit-edit.ts')!.matchAll(/= enter\(change, item, serial, removed, (.*)\);/g)].map((m) => m[1]),
        ['changeQuantity(change, item, quantity)', "record === undefined && places.length > 1 ? NOT_OUT : ''"]);
    assert.equal(NOT_OUT, TAILS.notOut);
    const all = [...SOURCE.values()].join('\n');
    assert.equal(all.match(/\bsetPassword\(/g)?.length, 4, 'another call may bring another text');
    for (const isLost of [true, false]) for (const before of [null, { serialNumber: '5' }]) {
        const text = linkedText({ name: 'Saw' }, { isLost, checkedOutBy: 'Max', unit: { serialNumber: '7' } } as RecordRow, before);
        assert.notEqual(read(UNIT_LOG.linked, text), null, text);
    }
    seen.add(UNIT_LOG.linked);
    assert.deepEqual(wrong, []);
    assert.equal(all.match(/INSERT INTO "?ActivityLogs|insertMany\(db, 'ActivityLogs'/g)?.length, 10, 'another place that writes lines: this test must read them too');
    assert.deepEqual([...seen].sort(), Object.keys(SENTENCES).sort());
});
/** The translated sentences of the log, as a hash, of each VERSION of the index that has them. A line is added and never changed: a database
    out there has an index with those words, which only another VERSION makes anew. */
const LOG_TEXTS: Readonly<Record<number, string>> = {
    2: 'b90654b595dc',
    3: '41be4610717e',
    4: 'ea66bc4b0a76',
    5: '24e101c6a697',
    6: 'c07f227a8f91',
    7: '8e285eca24c3',
};
test('the full-text search has the languages it was told, and gets a new index when one of their texts changes', () => {
    const line = "'Max' checked out 2x 'Bohrer'";
    searchLogIn(repositoryTexts());
    assert.deepEqual(inOthers('CheckOut', line), ['„Max“ hat 2x „Bohrer“ ausgeliehen']);
    assert.deepEqual(inOthers('CheckOut', 'something else'), []);
    const texts = [...Object.values(SENTENCES).flat().map(({ text }) => text), ...Object.values(TAILS), 'In check: {0}', 'Prepared order {0}', 'Admin', 'Manager', 'Viewer', 'Staff'];
    const said = LANGUAGES.filter((lang) => lang !== DEFAULT_LANGUAGE).map((lang) => texts.map((text) => repositoryTexts().catalog(lang)!.get(text)));
    const now = createHash('sha256').update(JSON.stringify(said)).digest('hex').slice(0, 12), at = Object.keys(LOG_TEXTS).length + 1;
    assert.equal(VERSION, at, 'each VERSION of modules/search/keep.ts has its line in LOG_TEXTS');
    assert.ok(LOG_TEXTS[VERSION] === now, `a sentence of the log or its translation changed: raise VERSION in modules/search/keep.ts, so that the index gets the new words, and add the line ${at + 1}: '${now}' to LOG_TEXTS`);
});
