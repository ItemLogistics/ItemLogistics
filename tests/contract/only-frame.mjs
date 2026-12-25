// only-frame.mjs <git ref>: proof that a re-record of expected/ after a change of the frame of the pages (#199: style
// sheets, desk, navigation, menu) changed the frame and nothing else. Compares tests/contract/expected/ in the working tree
// with the same folder at <git ref>. Allowed:
//   - the shells (shells/): each one of before is replaced by exactly one of now, in every record that names it
//   - the versions in assets.json and in the entry setup-assets of first-run.json; an asset more or less only if NAMES has it
//   - in the digest of a page the entries of ENTRIES, and those only: the frame's own links, buttons, headings, forms and
//     tabs, and alerts. Each may come or go as often as the list has it; one of `moved` only stands in another place, as often as before
//   - a member more in an answer that MEMBERS has
//   - a record or a file of records more or less that NAMES has, with the parts of a page only those name, and an empty value in a
//     new column it names
//   - a page with a frame of its own from now on (NAMES has its link in the navigation as `apart`): it is drawn anew as well, and each
//     shell of before is replaced by exactly one more there
//   - a page of which only the frame is one of its own from now on (NAMES has its link as `frames`): its shell as above, its body stays
//   - in a record of CHANGED what stands there, with the parts of a page that came or went with it
//   - a page drawn anew, in the records NAMES has as `anew`: its h1, the entries of its digest, its script parts and its body, but
//     not its status, headers, title, shell and what else its record holds
//   - the body of a page (fragments/) in one of three ways: nothing but a text of BODIES became the other, once, in every record
//     that names it; or NAMES has the record; or it is replaced by exactly one other in every record that names it, and what
//     BODY_KEPT keeps of both is the same text. Without these three no body may change
// Everything else fails: any other change of a body, a script part of a page, a status, a header, a value, a part file more or less. A record or
// an asset that came or went is named, and those of both sides are compared all the same.
// Prints the lines of the shells that came and went, each with the number of shells, so a review sees what the frame
// changed. Exit 1 on any other difference. A pull request that changes the entries of the frame writes them into ENTRIES, a
// member more in an answer into MEMBERS, the assets and records that come or go with it into NAMES, and what changes in the
// body of a page into BODIES or BODY_KEPT, and a record whose answer changes into CHANGED.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** What a page digest may lose and gain in this change, and what may move, by part: the exact entries, a form as its JSON text. */
export const ENTRIES = {
    nav: { lost: [], gained: [] },
    buttons: { lost: [], gained: [] },
    headings: { lost: [], gained: [] },
    forms: { lost: [], gained: [] },
    tabs: { lost: [], gained: [] },
    alerts: { lost: [], gained: [] },
};

/** The members an answer may gain in this change, each only in an object that also has the member named after it. */
export const MEMBERS = {};

/**
 * The assets, the records ("file: record", or "file: name|" for a case with every identity) and the files of records that came
 * and went in this change, the records whose page has another body (bodies) or is drawn anew, and the new columns of a table, which are empty in every row of before.
 */
export const NAMES = {
    assets: { lost: [], gained: [] },
    // The files of the old user guide under /guide/ are gone (#200)
    records: {
        lost: [
            ...['', '-file', '-missing', '-raw', '-css', '-upper', '-index-upper', '-case', '-encoded-slash', '-trailing-slash', '-dotfile', '-backslash', '-empty']
                .map(name => `static.json: guide${name}|`),
            ...['page', 'css', 'svg', 'font', 'text', 'missing', 'anonymous'].map(name => `headers.json: guide-${name}|`),
            ...['other-case', 'file', 'prefix', 'dots', 'double', 'escaped-dots', 'internal'].map(name => `hosting.json: plain|paths/guide-${name}|`),
            ...['plain|methods', 'setup|setup-methods'].flatMap(group => ['head', 'options', 'post', 'post-token', 'put', 'put-token', 'delete', 'delete-token']
                .map(method => `hosting.json: ${group}/guide-${method}|`)),
            'hosting.json: plain|sign-in/guide|', 'hosting.json: plain|sign-in/guide-file|', 'hosting.json: setup|setup/guide|',
        ],
        gained: [],
    },
    files: { lost: [], gained: [] },
    anew: [], bodies: [], columns: {},
    // A page with a frame of its own from now on, by its link in the navigation
    apart: [],
};
const listed = (list, name) => list.some(n => n === name || (n.endsWith('|') && name.startsWith(n)));

/** The records ("file: record", the beginning) whose content changed: `order`, the same entries of a list in another order;
 *  `body`, another body of the page and nothing else of the record; `answer`, another answer, which is `is` as a whole. */
export const CHANGED = [
    // The page of the old guide is an unknown address now, for everybody
    { record: 'hosting.json: plain|paths/guide|', by: 'answer', is: { status: 404, headers: { 'referrer-policy': 'same-origin' }, body: '' } },
];

/** What changed in the body of a page: [the text of before, the text of now], as the fragments have it. */
export const BODIES = [];

/** Keeps of a body everything but the windows with these ids, each cut from its <div> to the end of it, one tag a line. */
export const withoutWindows = windows => text => {
    let depth = 0;
    return text.split('\n').filter(line => {
        const opens = depth > 0 || windows.some(id => line.startsWith('<div ') && line.includes(` id="${id}"`));
        if (opens) depth += line.startsWith('<div') ? 1 : line === '</div>' ? -1 : 0;
        return !opens;
    }).join('\n');
};
/** The part of a body that has to stay, as withoutWindows(['addItemModal']) in a change that draws these windows anew; a body without
    them has to stay as a whole. Null in a change that touches no body, or only those of BODIES. */
export const BODY_KEPT = null;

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
 * The problems between two values of a record; shells collects each shell hash of before with those of now. Its members, if
 * it has them: `replaced` holds the bodies that may change everywhere (changedBodies), `bodies` collects those of the others,
 * which then may change as compareBodies says. named, if given, collects the hashes of both bodies of a page that may have any
 * other one (NAMES); anew: whether the page is drawn anew (NAMES); columns: the new ones of each table; members: those an answer may gain;
 * own: the pages with a frame of their own (`apart` and `frames` of NAMES).
 */
export function compareValue(was, now, shells, entries = ENTRIES, path = '', { named = null, anew = false, columns = {}, members = MEMBERS, own = {} } = {}) {
    if (JSON.stringify(was) === JSON.stringify(now)) return note(was, shells);
    if (!isObject(was) || !isObject(now)) return Array.isArray(was) && Array.isArray(now) && was.length === now.length
        ? was.flatMap((v, i) => compareValue(v, now[i], shells, entries, `${path}[${i}]`, { named, anew, columns, members, own })) : [`${path || 'the record'} changed`];
    now = withoutNew(now, path, columns);
    const more = Object.keys(now).filter(key => !(key in was) && members[key] in now);
    if (Object.keys(was).join('\n') !== Object.keys(now).filter(key => !more.includes(key)).join('\n')) return [`${path || 'the record'}: other fields`];
    const digest = isDigest(was) && isDigest(now);
    return Object.keys(was).flatMap(key => {
        const at = path ? `${path}.${key}` : key, isOf = links => shells.apart && /(^|\.)fingerprint$/.test(path) && now.page?.active.some(link => links?.includes(link));
        const apart = isOf(own.apart);
        if ((apart || isOf(own.frames)) && key === 'shell') return pair(was[key], now[key], shells.apart);
        if (apart && (key === 'body' || key === 'scripts')) { shells.drawn.add(was[key]).add(now[key]); return []; }
        if (key === 'shell' && /(^|\.)fingerprint$/.test(path)) return pair(was[key], now[key], shells);
        if (key === 'body' && /(^|\.)fingerprint$/.test(path)) {
            if (now[key] && shells.replaced?.get(was[key]) === now[key]) return [];
            if (named) { named.add(was[key]).add(now[key]); return []; }
            if (shells.bodies) return pair(was[key], now[key], shells.bodies);
        }
        if (anew && digest && (key === 'h1' || key in entries)) return [];
        if (anew && key === 'scripts' && /(^|\.)fingerprint$/.test(path)) { named?.add(was[key]).add(now[key]); return []; }
        // shown: the alerts of the page after a write (lib/writes.mjs)
        if (key === 'shown' && Array.isArray(was[key]) && Array.isArray(now[key])) return comparePart('alerts', was[key], now[key], entries).map(p => `${at}: ${p}`);
        if (digest && key in entries) return comparePart(key, was[key], now[key], entries).map(p => `${path}: ${p}`);
        return compareValue(was[key], now[key], shells, entries, at, { named, anew, columns, members, own });
    });
}
const pair = (was, now, shells) => { shells.set(was, (shells.get(was) ?? new Set()).add(now)); return []; };
/** Collects the parts of a page (what: body or shell) that a value names. */
function partsOf(value, what, into) {
    if (Array.isArray(value)) for (const v of value) partsOf(v, what, into);
    else if (isObject(value)) for (const [key, v] of Object.entries(value)) if (key === 'fingerprint') into.add(v[what]); else partsOf(v, what, into);
    return into;
}
/** Two values of a record of CHANGED without what may differ there: a list in one order, or the pages without their bodies. */
function without(by, was, now, named) {
    if (by === 'order') return [was, now].map(v => (Array.isArray(v.body) ? { ...v, body: v.body.toSorted((a, b) => (textOf(a) < textOf(b) ? -1 : 1)) } : v));
    return [was, now].map(v => { partsOf(v, 'body', named); return JSON.parse(JSON.stringify(v, (key, part) => (key === 'fingerprint' ? { ...part, body: '' } : part))); });
}
// The shells of an unchanged value count too: the same shell must not be replaced in one record and kept in the next
function note(value, shells, inPrint = false) {
    if (Array.isArray(value)) for (const v of value) note(v, shells);
    else if (isObject(value)) for (const [key, v] of Object.entries(value)) {
        if (inPrint && key === 'shell') pair(v, v, shells); else if (inPrint && key === 'body' && shells.bodies) pair(v, v, shells.bodies); else note(v, shells, key === 'fingerprint');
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

/**
 * One file of records (the text of before and of now); null for a file that was not there. named collects the bodies that may come
 * or go: those of the records NAMES and CHANGED have; shells.more, if there, the shells of a file or a record that came.
 */
export function compareFile(file, was, now, shells, entries = ENTRIES, names = NAMES, named = new Set(), changed = CHANGED) {
    if (was === null && now !== null && names.files?.gained.includes(file)) { partsOf(JSON.parse(now), 'shell', shells.more ?? new Set()); partsOf(JSON.parse(now), 'body', named); return []; }
    if (was === null || now === null) return [`${file}: ${was === null ? 'added' : 'deleted'}`];
    const before = JSON.parse(was), after = JSON.parse(now);
    const assets = (a, b, at) => compareNames(Object.keys(a), Object.keys(b), names.assets).map(p => `${at}: ${p}`);
    if (file === 'assets.json') return assets(before, after, file);
    const both = Object.keys(before).filter(key => key in after), isAnew = key => listed(names.anew ?? [], `${file}: ${key}`);
    for (const key of Object.keys(after)) if (!(key in before) && listed(names.records.gained, `${file}: ${key}`)) {
        partsOf(after[key], 'body', named); partsOf(after[key], 'shell', shells.more ?? new Set());
    }
    for (const { record, by, is } of changed) for (const key of both.filter(k => `${file}: ${k}`.startsWith(record))) {
        if (by !== 'answer') [before[key], after[key]] = without(by, before[key], after[key], named);
        else if (textOf(after[key]) === textOf(is)) before[key] = after[key];
    }
    return [
        ...compareNames(Object.keys(before), Object.keys(after), names.records, `${file}: `).map(p => `${file}: ${p}`),
        ...both.flatMap(key => (file === 'first-run.json' && key.startsWith('setup-assets|') ? assets(before[key], after[key], `${file}: ${key}`)
            : compareValue(before[key], after[key], shells, entries, '', { anew: isAnew(key),
                named: isAnew(key) || listed(names.bodies ?? [], `${file}: ${key}`) ? named : null, columns: names.columns, own: names }).map(p => `${file}: ${key}: ${p}`))),
    ];
}

/** The shells: each of before has one of now, and the other way round, and the folder holds just those the records name;
 *  shells.more holds those a new file or record names, shells.apart the pairs of the pages with a frame of their own. */
export function compareShells(shells, wasFiles, nowFiles) {
    const problems = [], back = new Map();
    for (const [was, list] of [...shells, ...shells.apart ?? []]) {
        if (list.size !== 1) problems.push(`shell ${was} became ${[...list].join(' and ')}`);
        for (const now of list) back.set(now, [...(back.get(now) ?? []), was]);
    }
    for (const [now, list] of back) if (list.length !== 1) problems.push(`the shells ${list.join(' and ')} became one, ${now}`);
    const other = (named, files) => [...named].filter(n => !files.includes(n)).concat(files.filter(n => !named.has(n)));
    for (const name of other(new Set([...shells.keys(), ...shells.apart?.keys() ?? []]), wasFiles)) problems.push(`shell ${name}: named and there do not agree before`);
    for (const name of other(new Set([...back.keys(), ...shells.more ?? []]), nowFiles)) problems.push(`shell ${name}: named and there do not agree now`);
    return problems;
}

/** The bodies: each of before has one of now, whose kept part is the same. text(name, now) is the text of a part file. */
export function compareBodies(bodies, text, kept = BODY_KEPT) {
    return [...bodies].flatMap(([was, list]) => {
        if (list.size !== 1) return [`body ${was} became ${[...list].join(' and ')}`];
        const [now] = list; if (now === was) return [];
        const [before, after] = [kept?.(text(was, false)) ?? null, kept?.(text(now, true)) ?? null];
        return before !== null && before === after ? [] : [`body ${was} became ${now}: not only its windows changed`];
    });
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
    const shells = Object.assign(new Map(), { replaced, bodies: new Map(), more: new Set(), apart: new Map(), drawn: new Set() }), problems = [], named = new Set(), parts = [];
    for (const file of [...new Set([...tracked, ...files])].sort()) {
        if (file.startsWith('shells/')) continue;
        if (file.endsWith('.json')) problems.push(...compareFile(file, before(file), now(file), shells, ENTRIES, NAMES, named));
        else if (file.startsWith('fragments/') && cameOrWent(file)) parts.push(file);
        else if (before(file) !== now(file)) problems.push(`${file}: a part of a page came, went or changed`);
    }
    problems.push(...compareBodies(shells.bodies, (name, is) => (is ? now : before)(`fragments/${name}.txt`) ?? ''));
    const bodies = [...shells.bodies].filter(([was, list]) => !list.has(was)), known = new Set([...[...replaced].flat(), ...named, ...shells.drawn, ...bodies.flatMap(([was, list]) => [was, ...list])]);
    for (const file of parts) if (!known.has(nameOf(file))) problems.push(`${file}: a part of a page came or went`);
    const names = list => list.filter(f => f.startsWith('shells/')).map(f => f.slice('shells/'.length, -'.txt'.length));
    problems.push(...compareShells(shells, names(tracked), names(files)));
    for (const p of problems.slice(0, 50)) console.error(`FAIL ${p}`);
    if (problems.length) { console.error(`only-frame: ${problems.length} other differences`); process.exit(1); }
    const lines = new Map(), changed = [...shells, ...shells.apart].map(([was, [is]]) => [was, is]).filter(([was, is]) => was !== is);
    for (const [was, is] of changed)
        for (const line of lineChanges(before(`shells/${was}.txt`), now(`shells/${is}.txt`))) lines.set(line, (lines.get(line) ?? 0) + 1);
    for (const [line, n] of [...lines].sort()) console.log(`${n} shells ${line.slice(0, 200)}`);
    console.log(`only-frame: ${changed.length} of ${shells.size + shells.apart.size} shells changed (${shells.apart.size} of them the pages with a frame of their own), compared with ${ref}; nothing outside the frame but ${replaced.size} bodies as BODIES says, ${bodies.length} in what BODY_KEPT leaves out, and what NAMES has: ${named.size + shells.drawn.size} bodies of before and now`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
