// The intended changes of the front door (changes-hosting.mjs, #65 step 12): where the Node front answers otherwise than
// the .NET server the records were made from. They count only when that front answers, APP_FRONT=node; by default the
// records are the truth as they stand. This file imports nothing of the harness, as lib/cases.mjs reads it.
//
// An entry:
//   id       unique, lower case with dashes
//   issue    the Forgejo issue that decided the change
//   step     the step of #65 that brings it
//   summary  one line: what changes
//   drops    header names (lower case) the front never sends: they go from every record that lists headers, those of
//            expected/headers.json, first-run.json and the write records with keepHeaders (`names`) as well as those of
//            expected/hosting.json (`headers`)
//   keys     instead of drops: patterns of the record addresses it covers in expected/hosting.json, "<start>|<case>|<identity>";
//            "*" stands for any text within one part, "{a,b}" for one of the listed texts
//   expect   with keys: the new answer as a patch of the recorded one: an object is patched field by field, everything
//            else is replaced; GONE takes a field away, ANY allows any value or none
// Several entries may cover one record; their patches are applied in the order of the list.
export const ANY = Object.freeze({ $any: true });
export const GONE = Object.freeze({ $gone: true });

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function keyPattern(pattern) {
    const star = text => text.split('*').map(escape).join('[^|]*');
    return new RegExp(`^${pattern.split(/(\{[^{}|]*\})/).map(part => (/^\{.*\}$/.test(part)
        ? `(?:${part.slice(1, -1).split(',').map(star).join('|')})` : star(part))).join('')}$`);
}

export function patched(recorded, expect) {
    if (!isObject(expect) || expect === ANY || !isObject(recorded)) return expect;
    const out = { ...recorded };
    for (const [k, v] of Object.entries(expect)) {
        if (v === GONE) delete out[k];
        else out[k] = patched(recorded[k], v);
    }
    return out;
}

// What ANY stands for is taken from the answer itself, so that the rest can be compared whole
function filled(want, got) {
    if (want === ANY) return got;
    if (!isObject(want)) return want;
    return Object.fromEntries(Object.entries(want).map(([k, v]) => [k, filled(v, got?.[k])]).filter(([, v]) => v !== undefined));
}

const drops = entries => new Set(entries.flatMap(e => e.drops ?? []));

// hostingExpected(entries, key, recorded, got): the answer the Node front has to give, for the comparison with got.
export function hostingExpected(entries, key, recorded, got) {
    const gone = drops(entries);
    let want = recorded;
    if (isObject(recorded.headers))
        want = { ...recorded, headers: Object.fromEntries(Object.entries(recorded.headers).filter(([name]) => !gone.has(name))) };
    for (const e of entries) if (e.keys?.some(k => keyPattern(k).test(key))) want = patched(want, e.expect);
    return filled(want, got);
}

// withoutDropped(entries, records): the records of another file of expected/ without the dropped names in the header
// lists they hold (`names` of a header record, also as `headers` of a write record's answer).
export function withoutDropped(entries, records) {
    const gone = drops(entries);
    const walk = v => {
        if (!isObject(v)) return v;
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'names' && Array.isArray(x) && 'revalidated' in v
            ? x.filter(name => !gone.has(name)) : walk(x)]));
    };
    return walk(records);
}

// problemsOf(entries, records): what is wrong with the list, as texts, records being those of expected/hosting.json.
export function problemsOf(entries, records) {
    const problems = [], ids = new Set();
    for (const e of entries) {
        const fail = text => problems.push(`changes-hosting.mjs: ${e.id ?? '(no id)'}: ${text}`);
        for (const field of Object.keys(e)) if (!['id', 'issue', 'step', 'summary', 'drops', 'keys', 'expect'].includes(field)) fail(`unknown field ${field}`);
        if (!/^[a-z0-9][a-z0-9-]*$/.test(e.id ?? '') || ids.has(e.id)) fail('id: lower case letters, digits and dashes, used once');
        ids.add(e.id);
        if (!Number.isInteger(e.issue) || !Number.isInteger(e.step)) fail('issue and step are numbers');
        if (typeof e.summary !== 'string' || !e.summary.trim()) fail('summary: one line of text');
        if (e.drops) {
            if (e.keys || 'expect' in e) fail('drops stands alone, without keys and expect');
            for (const name of e.drops)
                if (!Object.values(records).some(r => name in (r.headers ?? {}))) fail(`no record has the header ${name}`);
            continue;
        }
        if (!Array.isArray(e.keys) || !e.keys.length || !isObject(e.expect)) {
            fail('keys (patterns) with expect (a patch), or drops');
            continue;
        }
        for (const pattern of e.keys) {
            const hits = Object.keys(records).filter(key => keyPattern(pattern).test(key));
            if (!hits.length) fail(`${pattern} covers no record`);
            for (const key of hits)
                if (JSON.stringify(patched(records[key], e.expect)) === JSON.stringify(records[key])) fail(`${key} already is the new answer`);
        }
    }
    return problems;
}
