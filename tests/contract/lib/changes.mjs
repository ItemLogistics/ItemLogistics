// The intended changes of the contract (changes.mjs): recorded answers that are known bugs, and the answer the new
// server (#65) gives instead. The runner uses them only with CONTRACT_TARGET=next; by default (CONTRACT_TARGET=today,
// what CI runs against the C# server) expected/ is the truth and nothing here is loaded. See README.md, "Intended
// changes".
//
// An entry:
//   id        unique, lower case with dashes
//   issue     the Forgejo issue that decided the change
//   summary   one line: what changes
//   level     'must': the new server has to give the new answer, the recorded one fails
//             'may': the recorded answer and the new one both pass
//   step      for a 'must' entry, required: the step of #65 that brings the change. With CONTRACT_STEP=<n> below that
//             step, the entry counts as 'may', so a server between the steps passes with either answer
//   keys      patterns of the record addresses it covers (see patternRegex), with expect: the new answer of all of them
//   answers   instead of keys and expect: { pattern: expect }, for answers that differ by key (the language, a row id)
//   recordedStatus  optional: only the keys whose recorded status is one of these
//   except    optional: patterns of keys the entry leaves out (each must leave out at least one), for keys whose
//             recorded answer already is the new one
//   note      optional: why, and what is left open
// In answers a record takes the first pattern that matches it, so a narrow pattern listed before a wide one gives a
// few records an answer of their own.
//
// A record address is "<file>|<key>": the name of the file in expected/ and the record key, for example
// "unsafe-people|client-create-empty|admin|de", "modules-off-api|api-v1/consumable|anonymous|en|off:api" or
// "writes-page-auth|logout|p-logout|en".
//
// expect is the new answer, written as a patch of the recorded one: in an object, the fields it lists are compared
// with what it gives for them, and the fields it leaves out must stay as recorded. Arrays, strings, numbers and null
// are compared whole, and so is an object where the recorded value is none. Matchers:
//   ANY            anything, or nothing at all (for what is not decided)
//   partial({..})  an object with at least these fields (compared whole, nothing taken from the record)
//   prefix('..')   a text that starts with this one (a redirect whose message is not decided)
//   whole(v)       exactly v, nothing taken from the record: whole({}) for "no rows written" where rows were recorded
// A record of a statusOnly case (lib/cases.mjs) has no body, and neither has the answer it is compared with: its expect
// leaves the body out. An answer of 500 is recorded as its status only.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { readdirSync } from 'node:fs';
import { readExpected } from './cases.mjs';
import { maskText } from './mask.mjs';

export const ANY = Object.freeze({ $any: true });
export const partial = fields => Object.freeze({ $partial: fields });
export const prefix = text => Object.freeze({ $prefix: text });
export const whole = value => Object.freeze({ $whole: value });

export const LEVELS = ['must', 'may'];
const FIELDS = new Set(['id', 'issue', 'summary', 'level', 'step', 'keys', 'expect', 'answers', 'recordedStatus', 'except',
    'note']);
// The steps of #65
const LAST_STEP = 16;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const only = (v, key) => isObject(v) && Object.keys(v).length === 1 && key in v;
const isAny = v => only(v, '$any') && v.$any === true;
const isPartial = v => only(v, '$partial') && isObject(v.$partial);
const isPrefix = v => only(v, '$prefix') && typeof v.$prefix === 'string';
const isWhole = v => only(v, '$whole');
const isMatcher = v => isAny(v) || isPartial(v) || isPrefix(v) || isWhole(v);
// Whether a value leaves something open (holds ANY, partial or prefix)
const isOpen = v => isAny(v) || isPartial(v) || isPrefix(v)
    || (isWhole(v) ? isOpen(v.$whole) : (Array.isArray(v) || isObject(v)) && Object.values(v).some(isOpen));

// exact(expect, actual): the whole value, with the matchers in it.
function exact(expect, actual) {
    if (isAny(expect)) return true;
    if (isPrefix(expect)) return typeof actual === 'string' && actual.startsWith(expect.$prefix);
    if (isWhole(expect)) return exact(expect.$whole, actual);
    if (isPartial(expect))
        return isObject(actual) && Object.entries(expect.$partial).every(([k, v]) => exact(v, actual[k]));
    if (Array.isArray(expect))
        return Array.isArray(actual) && actual.length === expect.length && expect.every((v, i) => exact(v, actual[i]));
    if (isObject(expect)) {
        if (!isObject(actual)) return false;
        const keys = new Set([...Object.keys(expect), ...Object.keys(actual)]);
        return [...keys].every(k => (k in expect ? exact(expect[k], actual[k]) : false));
    }
    return isDeepStrictEqual(expect, actual);
}

// fits(expect, recorded, actual): whether the answer is the new one, expect being a patch of the recorded answer.
export function fits(expect, recorded, actual) {
    if (!isObject(expect) || isMatcher(expect) || !isObject(recorded)) return exact(expect, actual);
    if (!isObject(actual)) return false;
    const keys = new Set([...Object.keys(recorded), ...Object.keys(expect), ...Object.keys(actual)]);
    return [...keys].every(k => (k in expect ? fits(expect[k], recorded[k], actual[k]) : isDeepStrictEqual(recorded[k], actual[k])));
}

// The answer of a phase A record, or of a write record ({ answer, db, checks })
const answerOf = record => (isObject(record?.answer) ? record.answer : record);
// A record of a statusOnly case: below 500 (an answer of 500 is its status only) and without a body
const statusOnly = answer => isObject(answer) && Number.isInteger(answer.status) && answer.status < 500
    && !('body' in answer) && !('fingerprint' in answer);

// The best new answer an expect allows: ANY as the recorded value (or a placeholder where none is recorded), prefix
// with a text after it, partial and whole as their fields.
const PLACEHOLDER = '<any>';
function wholeOf(expect, recorded) {
    if (isAny(expect)) return recorded === undefined ? PLACEHOLDER : recorded;
    if (isPrefix(expect)) return `${expect.$prefix}${PLACEHOLDER}`;
    if (isWhole(expect)) return wholeOf(expect.$whole, recorded);
    if (isPartial(expect)) return wholeOf(expect.$partial, recorded);
    if (Array.isArray(expect)) return expect.map((v, i) => wholeOf(v, Array.isArray(recorded) ? recorded[i] : undefined));
    if (isObject(expect))
        return Object.fromEntries(Object.entries(expect).map(([k, v]) => [k, wholeOf(v, isObject(recorded) ? recorded[k] : undefined)]));
    return expect;
}
function patchOf(expect, recorded) {
    if (!isObject(expect) || isMatcher(expect) || !isObject(recorded)) return wholeOf(expect, recorded);
    const out = { ...recorded };
    for (const [k, v] of Object.entries(expect)) {
        const value = patchOf(v, recorded[k]);
        if (value === undefined) delete out[k];
        else out[k] = value;
    }
    return out;
}
// The answer as the harness records it: an answer of 500 as its status only, a statusOnly case without a body
function shaped(answer, recorded) {
    if (!isObject(answer)) return answer;
    if (Number.isInteger(answer.status) && answer.status >= 500) return { status: answer.status };
    if (statusOnly(recorded)) {
        const { body, ...rest } = answer;
        return rest;
    }
    return answer;
}

// shapeOf(answer, recorded): what keeps an answer from being one the harness can record (null: nothing), recorded being
// the recorded answer of the same case. answerDigest (lib/digest.mjs) writes an answer of 500 or more as its status
// only, and every other one with its status and its type ("" when there is none, as with a 204), a body unless the
// case is statusOnly, a page fingerprint instead of the body (lib/fingerprint.mjs), a disposition beside it in a
// download recorded byte for byte (lib/csv-records.mjs), a Location when the server sends one, and nothing else. A
// Location exactly with a 3xx is what the servers do: every recorded redirect has one, and no other recorded answer has.
// A record of 500 does not tell whether its case is statusOnly; none of them is, so its new answer needs a body (body:
// ANY allows none as well).
const DIGEST_FIELDS = new Set(['status', 'type', 'location', 'disposition', 'body', 'fingerprint']);
function shapeOf(answer, recorded) {
    if (!isObject(answer) || !Number.isInteger(answer.status)) return 'no status';
    if (answer.status >= 500) return null;
    const other = Object.keys(answer).filter(k => !DIGEST_FIELDS.has(k));
    if (other.length) return `a field the harness never records: ${other.join(', ')}`;
    if (typeof answer.type !== 'string') return 'no type';
    const redirect = answer.status >= 300 && answer.status < 400;
    if (redirect && typeof answer.location !== 'string') return `${answer.status} without a location`;
    if (!redirect && 'location' in answer) return `a location with ${answer.status}`;
    if (!statusOnly(recorded) && ('body' in answer) === ('fingerprint' in answer)) return 'no body, or a body and a fingerprint';
    return null;
}

// idealAnswer(expect, recorded): the record of a server that gives the new answer, as the harness would write it.
export function idealAnswer(expect, recorded) {
    const record = patchOf(expect, recorded);
    return isObject(recorded?.answer) && isObject(record?.answer)
        ? { ...record, answer: shaped(record.answer, recorded.answer) }
        : shaped(record, recorded);
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// patternRegex(pattern): a record address pattern as an anchored regular expression. "*" stands for any text within
// one part (no "|"), "{a,b*}" for one of the listed texts (which may hold "*" too); everything else is literal. The
// whole address must match: "unsafe-people|*-no-csrf|*|*" does not match the module-off keys, which have one part more.
export function patternRegex(pattern) {
    const star = text => text.split('*').map(escape).join('[^|]*');
    const parts = pattern.split(/(\{[^{}|]*\})/).map(part =>
        (/^\{.*\}$/.test(part) ? `(?:${part.slice(1, -1).split(',').map(star).join('|')})` : star(part)));
    return new RegExp(`^${parts.join('')}$`);
}

// alternativesOf(pattern): [{ text, re }], one for each alternative of each "{a,b}" in the pattern: the pattern with
// that group narrowed to the one alternative.
export function alternativesOf(pattern) {
    const parts = pattern.split(/(\{[^{}|]*\})/);
    return parts.flatMap((part, i) => (/^\{.*\}$/.test(part)
        ? part.slice(1, -1).split(',').map(alt => ({
            text: `${alt} of ${part}`,
            re: patternRegex(parts.map((p, j) => (j === i ? alt : p)).join('')),
        }))
        : []));
}

// allRecords(): every recorded answer, address -> record, from every file in expected/.
export function allRecords() {
    const files = readdirSync(new URL('../expected/', import.meta.url)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort();
    const records = new Map();
    for (const file of files) for (const [key, record] of Object.entries(readExpected(file))) records.set(`${file}|${key}`, record);
    return records;
}

// maskedTexts(expect): the texts of the new answer (of a write record: of its answer) that the harness records masked
// (lib/mask.mjs), so that no answer can ever give them as written: "in 15 minutes" is recorded as "<in>".
export function maskedTexts(expect) {
    const write = isObject(expect) && !isMatcher(expect) && ('answer' in expect || 'db' in expect);
    const out = [];
    const walk = v => {
        if (typeof v === 'string') { if (maskText(v) !== v) out.push(v); } else if (Array.isArray(v)) v.forEach(walk);
        else if (isObject(v)) Object.values(v).forEach(walk);
    };
    walk(write ? expect.answer : expect);
    return out;
}

// rulesOf(entry): [{ pattern, expect }], from keys and expect or from answers.
export const rulesOf = entry => (entry.answers
    ? Object.entries(entry.answers).map(([pattern, expect]) => ({ pattern, expect }))
    : (entry.keys ?? []).map(pattern => ({ pattern, expect: entry.expect })));

// problemsOf(entry): what is wrong with the form of an entry, as texts (none: well formed).
export function problemsOf(entry) {
    const at = `changes.mjs: ${entry?.id ?? '(no id)'}`;
    const problems = [];
    const fail = text => problems.push(`${at}: ${text}`);
    if (!isObject(entry)) return [`${at}: not an object`];
    for (const field of Object.keys(entry)) if (!FIELDS.has(field)) fail(`unknown field ${field}`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(entry.id ?? '')) fail('id: lower case letters, digits and dashes');
    if (!Number.isInteger(entry.issue) || entry.issue < 1) fail('issue: the number of the Forgejo issue');
    if (typeof entry.summary !== 'string' || !entry.summary.trim()) fail('summary: one line of text');
    if (!LEVELS.includes(entry.level)) fail(`level: one of ${LEVELS.join(', ')}`);
    if (entry.level === 'must' && !(Number.isInteger(entry.step) && entry.step >= 1 && entry.step <= LAST_STEP))
        fail(`step: a 'must' entry names the step of #65 (1 to ${LAST_STEP}) that brings the change`);
    if (entry.level === 'may' && 'step' in entry) fail("step: only for a 'must' entry");
    if ('answers' in entry) {
        if ('keys' in entry || 'expect' in entry) fail('answers replaces keys and expect');
        if (!isObject(entry.answers) || !Object.keys(entry.answers).length) fail('answers: { pattern: expect }');
    } else {
        if (!Array.isArray(entry.keys) || !entry.keys.length || !entry.keys.every(k => typeof k === 'string' && k))
            fail('keys: a list of record address patterns');
        if (!('expect' in entry)) fail('expect: the new answer');
    }
    if (!problems.length && rulesOf(entry).some(rule => isAny(rule.expect))) fail('expect: ANY alone pins nothing');
    if ('recordedStatus' in entry && !(Array.isArray(entry.recordedStatus) && entry.recordedStatus.length
        && entry.recordedStatus.every(Number.isInteger))) fail('recordedStatus: a list of status codes');
    if ('except' in entry && !(Array.isArray(entry.except) && entry.except.length && entry.except.every(k => typeof k === 'string' && k)))
        fail('except: a list of record address patterns');
    if ('note' in entry && typeof entry.note !== 'string') fail('note: text');
    return problems;
}

// coverage(entries, records): { covered: address -> { entry, expect }, matches: entry id -> [addresses], problems }.
// A problem: an entry that is not well formed, a duplicate id, a pattern or one of its "{a,b}" alternatives that
// covers no record, a text of the new answer the harness records masked (maskedTexts), a record covered twice, a
// record that already gives the new answer (allowed only in a 'may' entry
// whose expect leaves something open: it allows a change that is not decided yet), an expect that pins a body for a record
// without one (a statusOnly case), or an expect no answer can meet: the record of a server that gives the new answer
// (idealAnswer) must have the shape of a recorded answer (shapeOf) and be judged applied.
export function coverage(entries, records = allRecords()) {
    const covered = new Map(), matches = new Map(), problems = [], ids = new Set();
    for (const entry of entries) {
        const form = problemsOf(entry);
        problems.push(...form);
        if (form.length) continue;
        const at = `changes.mjs: ${entry.id}`;
        if (ids.has(entry.id)) problems.push(`changes.mjs: the id ${entry.id} is used twice`);
        ids.add(entry.id);
        const mine = [], taken = new Set();
        const except = (entry.except ?? []).map(pattern => ({ pattern, re: patternRegex(pattern), used: false }));
        const left = address => {
            const hit = except.filter(x => x.re.test(address));
            for (const x of hit) x.used = true;
            return !hit.length;
        };
        for (const { pattern, expect } of rulesOf(entry)) {
            for (const text of maskedTexts(expect))
                problems.push(`${at}: ${pattern}: the harness records ${JSON.stringify(text)} masked, as ${JSON.stringify(maskText(text))}`);
            const re = patternRegex(pattern);
            const hits = [...records.keys()].filter(a => re.test(a) && !taken.has(a)
                && (!entry.recordedStatus || entry.recordedStatus.includes(answerOf(records.get(a))?.status))
                && left(a));
            if (!hits.length) problems.push(`${at}: the pattern ${pattern} covers no record`);
            else for (const alt of alternativesOf(pattern))
                if (!hits.some(a => alt.re.test(a))) problems.push(`${at}: ${alt.text} in ${pattern} covers no record`);
            for (const address of hits) {
                const other = covered.get(address);
                if (other) {
                    problems.push(`changes.mjs: ${address} is covered by ${other.entry.id} and ${entry.id}`);
                    continue;
                }
                const recorded = records.get(address);
                if (fits(expect, recorded, recorded) && !(entry.level === 'may' && isOpen(expect)))
                    problems.push(`${at}: ${address} already gives the new answer, the entry changes nothing`);
                const pinned = isObject(recorded?.answer) ? expect?.answer : expect;
                if (statusOnly(answerOf(recorded)) && isObject(pinned) && !isMatcher(pinned) && 'body' in pinned && !isAny(pinned.body))
                    problems.push(`${at}: ${address} has no body (a statusOnly case), so the new answer cannot pin one`);
                else {
                    const ideal = idealAnswer(expect, recorded);
                    const shape = shapeOf(answerOf(ideal), answerOf(recorded));
                    if (shape || judge(entry, expect, recorded, ideal, null) !== 'applied')
                        problems.push(`${at}: no answer can be the new one of ${address}${shape ? ` (${shape})` : ''}: `
                            + JSON.stringify(ideal));
                }
                covered.set(address, { entry, expect });
                mine.push(address);
                taken.add(address);
            }
        }
        for (const x of except.filter(x => !x.used)) problems.push(`${at}: except ${x.pattern} leaves out no record`);
        matches.set(entry.id, mine);
    }
    return { covered, matches, problems };
}

// contractTarget(env): { target: 'today' | 'next', step: number | null } from CONTRACT_TARGET and CONTRACT_STEP.
export function contractTarget(env = process.env) {
    const target = env.CONTRACT_TARGET || 'today';
    if (!['today', 'next'].includes(target)) throw new Error(`CONTRACT_TARGET is today (the default) or next, not ${target}`);
    const step = env.CONTRACT_STEP || null;
    if (step !== null && target !== 'next') throw new Error('CONTRACT_STEP needs CONTRACT_TARGET=next');
    if (step !== null && !/^\d+$/.test(step)) throw new Error(`CONTRACT_STEP is the number of a step of #65, not ${step}`);
    return { target, step: step === null ? null : Number(step) };
}

// levelAt(entry, step): the level an entry has against a server at that step (null: every step done).
export const levelAt = (entry, step) => (entry.level === 'must' && (step === null || entry.step <= step) ? 'must' : 'may');

// judge(entry, expect, recorded, actual, step): 'applied' (the new answer), 'pending' (the recorded answer, allowed
// while the entry is 'may') or 'failed'.
export function judge(entry, expect, recorded, actual, step) {
    if (fits(expect, recorded, actual)) return 'applied';
    if (levelAt(entry, step) === 'may' && isDeepStrictEqual(actual, recorded)) return 'pending';
    return 'failed';
}

// intendedChanges({ step }): the judge of one run with CONTRACT_TARGET=next. answer(file, key, recorded, actual)
// throws like assert.deepEqual when the answer is not allowed; report(t) writes what each entry saw as diagnostics.
export async function intendedChanges({ step }) {
    const entries = (await import('../changes.mjs')).default;
    const { covered, problems } = coverage(entries);
    if (problems.length) throw new Error(`${problems[0]} (node --test tests/contract/changes.test.mjs)`);
    const tally = new Map(); // id -> { applied, pending, failed }
    const json = v => JSON.stringify(v);
    return {
        answer(file, key, recorded, actual) {
            const hit = covered.get(`${file}|${key}`);
            if (!hit) return assert.deepEqual(actual, recorded, `${key} differs from expected/${file}.json`);
            const { entry, expect } = hit;
            const state = judge(entry, expect, recorded, actual, step);
            const count = tally.get(entry.id) ?? { applied: 0, pending: 0, failed: 0 };
            count[state]++;
            tally.set(entry.id, count);
            if (state === 'failed')
                assert.fail(`${key} (expected/${file}.json) is not the answer of the intended change ${entry.id} (#${entry.issue}, `
                    + `${levelAt(entry, step)})\n  actual   ${json(actual)}\n  new      ${json(expect)}\n  recorded ${json(recorded)}`);
        },
        report(t) {
            const total = { applied: 0, pending: 0, failed: 0 };
            for (const entry of entries.filter(e => tally.has(e.id))) {
                const c = tally.get(entry.id);
                for (const k of Object.keys(total)) total[k] += c[k];
                const level = levelAt(entry, step) === entry.level ? entry.level : `may until step ${entry.step}`;
                t.diagnostic(`${entry.id} (#${entry.issue}, ${level}): applied ${c.applied}, pending ${c.pending}, failed ${c.failed}`);
            }
            t.diagnostic(`intended changes${step === null ? '' : ` at step ${step}`}: applied ${total.applied}, `
                + `pending ${total.pending}, failed ${total.failed}`);
        },
    };
}
