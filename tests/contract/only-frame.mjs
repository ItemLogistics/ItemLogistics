// only-frame.mjs <git ref>: proof that a re-record of expected/ after a change of the frame of the pages (#199: style
// sheets, desk, navigation, menu) changed the frame and nothing else. Compares tests/contract/expected/ in the working tree
// with the same folder at <git ref>. Allowed:
//   - the shells (shells/): each one of before is replaced by exactly one of now, in every record that names it
//   - the versions in assets.json and in the entry setup-assets of first-run.json; an asset more or less only if NAMES has it
//   - in the digest of a page the entries of ENTRIES, and those only: the frame's own links, buttons, headings, forms and
//     tabs. Each may come or go as often as the list has it; one of `moved` only stands in another place, as often as before
//   - a record more or less that NAMES has
// Everything else fails: a body or script part of a page, a status, a header, a value, a part file more or less. A record or
// an asset that came or went is named, and those of both sides are compared all the same.
// Prints the lines of the shells that came and went, each with the number of shells, so a review sees what the frame
// changed. Exit 1 on any other difference. A pull request that changes the entries of the frame writes them into ENTRIES, and
// the assets and records that come or go with it into NAMES.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** What a page digest may lose and gain in this change, and what may move, by part: the exact entries, a form as its JSON text. */
export const ENTRIES = {
    // The tools and the user menu now stand before the pages, which the phone bar has too
    nav: { lost: [], gained: [], moved: ['/Inventory', '/Clients', '/Reports', '/Settings'] },
    // The menu of the phone, with its window; the theme is an entry of the user menu
    buttons: {
        lost: ['Open menu #topnav-toggle', 'Menü öffnen #topnav-toggle'],
        gained: ['Menu', 'Menü', 'Scan', 'Scannen', 'Close', 'Schließen'],
        moved: ['Toggle theme #theme-toggle', 'Hell/Dunkel umschalten #theme-toggle'],
    },
    headings: { lost: [], gained: [] }, forms: { lost: [], gained: [] },
    tabs: { lost: [], gained: ['#main', '#menuModal'] },
};

/** The assets and the records ("file: record") that came and went in this change. */
export const NAMES = {
    assets: { lost: [], gained: ['/js/phone-bar.js'] },
    records: { lost: [], gained: [] },
};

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

/** The problems between two values of a record; shells collects each shell hash of before with those of now. */
export function compareValue(was, now, shells, entries = ENTRIES, path = '') {
    if (JSON.stringify(was) === JSON.stringify(now)) return note(was, shells);
    if (!isObject(was) || !isObject(now)) return Array.isArray(was) && Array.isArray(now) && was.length === now.length
        ? was.flatMap((v, i) => compareValue(v, now[i], shells, entries, `${path}[${i}]`)) : [`${path || 'the record'} changed`];
    if (Object.keys(was).join('\n') !== Object.keys(now).join('\n')) return [`${path || 'the record'}: other fields`];
    const digest = isDigest(was) && isDigest(now);
    return Object.keys(was).flatMap(key => {
        const at = path ? `${path}.${key}` : key;
        if (key === 'shell' && /(^|\.)fingerprint$/.test(path)) return pair(was[key], now[key], shells);
        if (digest && key in entries) return comparePart(key, was[key], now[key], entries).map(p => `${path}: ${p}`);
        return compareValue(was[key], now[key], shells, entries, at);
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
        ...was.filter(n => !now.includes(n) && !allowed.lost.includes(prefix + n)).map(n => `lost ${n}`),
        ...now.filter(n => !was.includes(n) && !allowed.gained.includes(prefix + n)).map(n => `gained ${n}`),
        ...(stayed(was) === stayed(now) ? [] : ['another order']),
    ];
}

/** One file of records (the text of before and of now); null for a file that was not there. */
export function compareFile(file, was, now, shells, entries = ENTRIES, names = NAMES) {
    if (was === null || now === null) return [`${file}: ${was === null ? 'added' : 'deleted'}`];
    const before = JSON.parse(was), after = JSON.parse(now);
    const assets = (a, b, at) => compareNames(Object.keys(a), Object.keys(b), names.assets).map(p => `${at}: ${p}`);
    if (file === 'assets.json') return assets(before, after, file);
    const both = Object.keys(before).filter(key => key in after);
    return [
        ...compareNames(Object.keys(before), Object.keys(after), names.records, `${file}: `).map(p => `${file}: ${p}`),
        ...both.flatMap(key => (file === 'first-run.json' && key.startsWith('setup-assets|') ? assets(before[key], after[key], `${file}: ${key}`)
            : compareValue(before[key], after[key], shells, entries).map(p => `${file}: ${key}: ${p}`))),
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

function main(ref) {
    if (!ref) { console.error('usage: node tests/contract/only-frame.mjs <git ref>'); process.exit(2); }
    const dir = fileURLToPath(new URL('expected/', import.meta.url));
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const listed = git('ls-tree', '-r', '--name-only', ref, './').split('\n').filter(Boolean);
    const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
        .map(e => `${e.parentPath}/${e.name}`.slice(dir.length).replace(/^\/+/, ''));
    const before = file => (listed.includes(file) ? git('show', `${ref}:./${file}`) : null);
    const now = file => (files.includes(file) ? readFileSync(`${dir}/${file}`, 'utf8') : null);
    const shells = new Map(), problems = [];
    for (const file of [...new Set([...listed, ...files])].sort()) {
        if (file.startsWith('shells/')) continue;
        if (file.endsWith('.json')) problems.push(...compareFile(file, before(file), now(file), shells));
        else if (before(file) !== now(file)) problems.push(`${file}: a part of a page came, went or changed`);
    }
    const names = list => list.filter(f => f.startsWith('shells/')).map(f => f.slice('shells/'.length, -'.txt'.length));
    problems.push(...compareShells(shells, names(listed), names(files)));
    for (const p of problems.slice(0, 50)) console.error(`FAIL ${p}`);
    if (problems.length) { console.error(`only-frame: ${problems.length} other differences`); process.exit(1); }
    const lines = new Map(), changed = [...shells].map(([was, [is]]) => [was, is]).filter(([was, is]) => was !== is);
    for (const [was, is] of changed)
        for (const line of lineChanges(before(`shells/${was}.txt`), now(`shells/${is}.txt`))) lines.set(line, (lines.get(line) ?? 0) + 1);
    for (const [line, n] of [...lines].sort()) console.log(`${n} shells ${line.slice(0, 200)}`);
    console.log(`only-frame: ${changed.length} of ${shells.size} shells changed, compared with ${ref}; nothing outside the frame`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
