// only-frame.mjs <git ref>: proof that a re-record of expected/ after a change of the frame of the pages (#199: style
// sheets, desk, navigation, menu) changed the frame and nothing else. Compares tests/contract/expected/ in the working tree
// with the same folder at <git ref>. Allowed:
//   - the shells (shells/): each one of before is replaced by exactly one of now, in every record that names it
//   - the versions in assets.json and in the entry setup-assets of first-run.json; an asset more or less only if NAMES has it
//   - in the digest of a page the entries of ENTRIES, and those only: the frame's own links, buttons, headings, forms and
//     tabs, and alerts. Each may come or go as often as the list has it; one of `moved` only stands in another place, as often as before
//   - a member more in an answer that MEMBERS has
//   - a record more or less that NAMES has, another body of a page it names, and an empty value in a new column it names
//   - a body of a page (fragments/) in which nothing but a text of BODIES became the other, once, in every record that names it
// Everything else fails: a body or script part of a page, a status, a header, a value, a part file more or less. A record or
// an asset that came or went is named, and those of both sides are compared all the same.
// Prints the lines of the shells that came and went, each with the number of shells, so a review sees what the frame
// changed. Exit 1 on any other difference. A pull request that changes the entries of the frame writes them into ENTRIES, a
// member more in an answer into MEMBERS, the assets and records that come or go with it into NAMES, and what changes in the
// body of a page into BODIES.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FORM = '{"method":"get","action":null,"fields":[]}';
/** What a page digest may lose and gain in this change, and what may move, by part: the exact entries, a form as its JSON text. */
export const ENTRIES = {
    nav: { lost: [], gained: [] },
    // The item window (U5): the way back on a phone, two ways to the product data, buttons with a word in place of a sign
    buttons: {
        lost: ['Product Details', 'Produktdetails', 'Consume (use stock)', 'Verbrauchen (Bestand verringern)', 'Restock (add stock)', 'Auffüllen (Bestand erhöhen)'],
        gained: ['Back', 'Zurück', 'Product Details #modal-image-col', 'Produktdetails #modal-image-col', 'Product Details #item-product', 'Produktdetails #item-product',
            'Consume stock', 'Verbrauchen', 'Refill', 'Auffüllen', 'Close', 'Schließen',
            'Check Out', 'Ausleihen'],    // the form that Staff has now too
    },
    // Its name and the parts of its tab "General" are headings now, and what books is a form that Enter sends
    headings: { lost: [], gained: ['Loading...', 'Wird geladen…', 'Check Out', 'Ausleihen', 'Active Checkouts', 'Aktive Ausleihen', 'Lost Items', 'Verlorene Artikel', 'Adjust Stock', 'Bestand anpassen'] },
    forms: { lost: [], gained: [FORM, FORM] },
    tabs: { lost: [], gained: [] },
    // Its scan warning is a hint of ours, no alert of Bootstrap
    alerts: { lost: ['Warning:', 'Achtung:'], gained: [] },
};

/** The members an answer may gain in this change, each only in an object that also has the member named after it. */
export const MEMBERS = { description: 'metadataDescription' };

/**
 * The assets and the records ("file: record", or "file: name|" for a case with every identity) that came and went in this
 * change, the records whose page has another body, and the new columns of a table, which are empty in every row of before.
 */
export const NAMES = {
    assets: { lost: [], gained: ['/css/item.css', '/js/item-level.js'] },
    records: { lost: [], gained: [] },
    bodies: [], columns: {},
};
const listed = (list, name) => list.some(n => n === name || (n.endsWith('|') && name.startsWith(n)));

/** What changed in the body of a page: [the text of before, the text of now], as the fragments have it. */
export const BODIES = [];

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isDigest = v => isObject(v) && Array.isArray(v.nav) && Array.isArray(v.buttons) && Array.isArray(v.forms);
const textOf = v => (typeof v === 'string' ? v : JSON.stringify(v));

const count = list => list.reduce((n, e) => n.set(e, (n.get(e) ?? 0) + 1), new Map());

/** The problems of one part of a digest: what it lost or gained beyond the allowed entries. */
export function comparePart(part, was, now, entries = ENTRIES) {
    const before = was.map(textOf), after = now.map(textOf), allowed = entries[part];
    if (!allowed) return [`${part} changed`];
    const [had, has, mayGo, mayCome] = [before, after, allowed.lost, allowed.gained].map(count);
    const extra = [...new Set([...before, ...after])].flatMap(e => {
        const more = (has.get(e) ?? 0) - (had.get(e) ?? 0);
        return more < -(mayGo.get(e) ?? 0) ? [`${part} lost ${e}`] : more > (mayCome.get(e) ?? 0) ? [`${part} gained ${e}`] : [];
    });
    const either = new Set([...allowed.lost, ...allowed.gained, ...allowed.moved ?? []]);
    const rest = list => list.filter(e => !either.has(e)).join('\n');
    // The entries that are not the frame's keep their order
    return extra.length || rest(before) === rest(after) ? extra : [`${part}: another order`];
}

/** The bodies that changed as BODIES says: a Map of the name before to the name now. was, now: { name: text } of the fragments. */
export function changedBodies(was, now, bodies = BODIES) {
    const names = new Map(Object.entries(now).map(([name, text]) => [text, name])), changed = new Map();
    for (const [name, text] of Object.entries(was)) for (const [before, after] of bodies) {
        const parts = text.split(before), other = parts.length === 2 && names.get(parts.join(after));
        if (other) changed.set(name, other);
    }
    return changed;
}

/** A row without the new columns of its table, if they are empty: db.<table>.added[0], or removed. */
function withoutNew(row, path, columns) {
    const added = columns?.[/^db\.(\w+)\.\w+\[\d+\]$/.exec(path)?.[1]] ?? [];
    return Object.fromEntries(Object.entries(row).filter(([key, value]) => !(added.includes(key) && value === null)));
}

/**
 * The problems between two values of a record; shells collects each shell hash of before with those of now, and its member
 * `replaced`, if it has one, holds the bodies that may change everywhere (changedBodies). bodies, if given, collects the
 * hashes of both bodies of a page that may have another one; columns: the new ones of each table.
 */
export function compareValue(was, now, shells, entries = ENTRIES, path = '', { bodies = null, columns = {} } = {}) {
    if (JSON.stringify(was) === JSON.stringify(now)) return note(was, shells);
    if (!isObject(was) || !isObject(now)) return Array.isArray(was) && Array.isArray(now) && was.length === now.length
        ? was.flatMap((v, i) => compareValue(v, now[i], shells, entries, `${path}[${i}]`, { bodies, columns })) : [`${path || 'the record'} changed`];
    now = withoutNew(now, path, columns);
    const more = Object.keys(now).filter(key => !(key in was) && MEMBERS[key] in now);
    if (Object.keys(was).join('\n') !== Object.keys(now).filter(key => !more.includes(key)).join('\n')) return [`${path || 'the record'}: other fields`];
    const digest = isDigest(was) && isDigest(now);
    return Object.keys(was).flatMap(key => {
        const at = path ? `${path}.${key}` : key;
        if (key === 'shell' && /(^|\.)fingerprint$/.test(path)) return pair(was[key], now[key], shells);
        if (key === 'body' && /(^|\.)fingerprint$/.test(path)) {
            if (now[key] && shells.replaced?.get(was[key]) === now[key]) return [];
            if (bodies) { bodies.add(was[key]).add(now[key]); return []; }
        }
        // shown: the alerts of the page after a write (lib/writes.mjs)
        if (key === 'shown' && Array.isArray(was[key]) && Array.isArray(now[key])) return comparePart('alerts', was[key], now[key], entries).map(p => `${at}: ${p}`);
        if (digest && key in entries) return comparePart(key, was[key], now[key], entries).map(p => `${path}: ${p}`);
        return compareValue(was[key], now[key], shells, entries, at, { bodies, columns });
    });
}
const pair = (was, now, shells) => { shells.set(was, (shells.get(was) ?? new Set()).add(now)); return []; };
// The shells of an unchanged value count too: the same shell must not be replaced in one record and kept in the next
function note(value, shells, inPrint = false) {
    if (Array.isArray(value)) for (const v of value) note(v, shells);
    else if (isObject(value)) for (const [key, v] of Object.entries(value)) {
        if (inPrint && key === 'shell') pair(v, v, shells); else note(v, shells, key === 'fingerprint');
    }
    return [];
}

/** The names that came or went beyond the allowed ones, and another order of those that stayed. */
export function compareNames(was, now, allowed, prefix = '') {
    const stayed = list => list.filter(n => was.includes(n) && now.includes(n)).join('\n');
    return [
        ...was.filter(n => !now.includes(n) && !listed(allowed.lost, prefix + n)).map(n => `lost ${n}`),
        ...now.filter(n => !was.includes(n) && !listed(allowed.gained, prefix + n)).map(n => `gained ${n}`),
        ...(stayed(was) === stayed(now) ? [] : ['another order']),
    ];
}

/** One file of records (the text of before and of now); null for a file that was not there. */
export function compareFile(file, was, now, shells, entries = ENTRIES, names = NAMES, bodies = new Set()) {
    if (was === null || now === null) return [`${file}: ${was === null ? 'added' : 'deleted'}`];
    const before = JSON.parse(was), after = JSON.parse(now);
    const assets = (a, b, at) => compareNames(Object.keys(a), Object.keys(b), names.assets).map(p => `${at}: ${p}`);
    if (file === 'assets.json') return assets(before, after, file);
    const both = Object.keys(before).filter(key => key in after);
    return [
        ...compareNames(Object.keys(before), Object.keys(after), names.records, `${file}: `).map(p => `${file}: ${p}`),
        ...both.flatMap(key => (file === 'first-run.json' && key.startsWith('setup-assets|') ? assets(before[key], after[key], `${file}: ${key}`)
            : compareValue(before[key], after[key], shells, entries, '',
                { bodies: listed(names.bodies ?? [], `${file}: ${key}`) ? bodies : null, columns: names.columns }).map(p => `${file}: ${key}: ${p}`))),
    ];
}

/** The shells: each of before has one of now, and the other way round, and the folder holds just those the records name. */
export function compareShells(shells, wasFiles, nowFiles) {
    const problems = [], back = new Map();
    for (const [was, list] of shells) {
        if (list.size !== 1) problems.push(`shell ${was} became ${[...list].join(' and ')}`);
        for (const now of list) back.set(now, [...(back.get(now) ?? []), was]);
    }
    for (const [now, list] of back) if (list.length !== 1) problems.push(`the shells ${list.join(' and ')} became one, ${now}`);
    const other = (named, files) => [...named].filter(n => !files.includes(n)).concat(files.filter(n => !named.has(n)));
    for (const name of other(new Set(shells.keys()), wasFiles)) problems.push(`shell ${name}: named and there do not agree before`);
    for (const name of other(new Set(back.keys()), nowFiles)) problems.push(`shell ${name}: named and there do not agree now`);
    return problems;
}

/** The lines a shell lost and gained, with their number: { '- line': n, '+ line': n }. */
export function lineChanges(was, now) {
    const count = new Map();
    for (const line of was.split('\n')) count.set(line, (count.get(line) ?? 0) - 1);
    for (const line of now.split('\n')) count.set(line, (count.get(line) ?? 0) + 1);
    return [...count].filter(([, n]) => n !== 0).map(([line, n]) => `${n < 0 ? '-' : '+'} ${line}`);
}

/** fragments/<name>.txt */
const nameOf = file => file.slice('fragments/'.length, -'.txt'.length);

function main(ref) {
    if (!ref) { console.error('usage: node tests/contract/only-frame.mjs <git ref>'); process.exit(2); }
    const dir = fileURLToPath(new URL('expected/', import.meta.url));
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const tracked = git('ls-tree', '-r', '--name-only', ref, './').split('\n').filter(Boolean);
    const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
        .map(e => `${e.parentPath}/${e.name}`.slice(dir.length).replace(/^\/+/, ''));
    const before = file => (tracked.includes(file) ? git('show', `${ref}:./${file}`) : null);
    const now = file => (files.includes(file) ? readFileSync(`${dir}/${file}`, 'utf8') : null);
    const cameOrWent = file => tracked.includes(file) !== files.includes(file);
    const fragments = (list, read) => Object.fromEntries(list.filter(f => f.startsWith('fragments/')).map(f => [nameOf(f), read(f)]));
    const replaced = changedBodies(fragments(tracked.filter(f => !files.includes(f)), before), fragments(files.filter(f => !tracked.includes(f)), now));
    const shells = Object.assign(new Map(), { replaced }), problems = [], bodies = new Set(), known = new Set([...replaced].flat());
    // The parts of the pages last: which of them may come and go is in the records
    for (const file of [...new Set([...tracked, ...files])].sort((a, b) => Number(b.endsWith('.json')) - Number(a.endsWith('.json')))) {
        if (file.startsWith('shells/')) continue;
        if (file.endsWith('.json')) problems.push(...compareFile(file, before(file), now(file), shells, ENTRIES, NAMES, bodies));
        else if (before(file) !== now(file) && !(cameOrWent(file) && (bodies.has(nameOf(file)) || known.has(nameOf(file)))))
            problems.push(`${file}: a part of a page came, went or changed`);
    }
    const names = list => list.filter(f => f.startsWith('shells/')).map(f => f.slice('shells/'.length, -'.txt'.length));
    problems.push(...compareShells(shells, names(tracked), names(files)));
    for (const p of problems.slice(0, 50)) console.error(`FAIL ${p}`);
    if (problems.length) { console.error(`only-frame: ${problems.length} other differences`); process.exit(1); }
    const lines = new Map(), changed = [...shells].map(([was, [is]]) => [was, is]).filter(([was, is]) => was !== is);
    for (const [was, is] of changed)
        for (const line of lineChanges(before(`shells/${was}.txt`), now(`shells/${is}.txt`))) lines.set(line, (lines.get(line) ?? 0) + 1);
    for (const [line, n] of [...lines].sort()) console.log(`${n} shells ${line.slice(0, 200)}`);
    console.log(`only-frame: ${changed.length} of ${shells.size} shells changed, compared with ${ref}; nothing outside the frame but ${replaced.size} bodies as BODIES says and what NAMES has: ${bodies.size} bodies of before and now`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
