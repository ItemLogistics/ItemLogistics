// The static gate of the intended changes (changes.mjs, lib/changes.mjs), without a server: every entry is well formed
// (a unique id, an issue, a summary, a level, a step for 'must'), each of its patterns and each "{a,b}" alternative
// covers at least one recorded answer, no answer is covered twice, its new answer differs from every recorded answer it
// covers (but where a 'may' entry leaves it open), pins no body where none is recorded (statusOnly), and can be given:
// the record of a server that gives it has the shape of a recorded answer and is judged applied. Also the matchers, the
// patterns and the levels themselves.
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ANY, alternativesOf, contractTarget, coverage, fits, idealAnswer, judge, levelAt, maskedTexts, partial, patternRegex, prefix,
    problemsOf, whole,
} from './lib/changes.mjs';
import entries from './changes.mjs';

test('changes.mjs: well formed, each pattern covers a record, no record twice, no entry without effect, each reachable', () => {
    const { matches, problems } = coverage(entries);
    assert.deepEqual(problems, []);
    assert.equal(matches.size, entries.length);
});

test('gate: unreachable answers, answer shapes, statusOnly bodies, dead alternatives, first pattern wins', () => {
    const records = new Map([
        ['a|x-no-csrf|admin|en', { status: 400, type: 'text/plain' }], // statusOnly
        ['a|y-no-csrf|admin|en', { status: 200, type: 'application/json', body: { ok: true } }],
        ['a|z|admin|en', { status: 500 }],
        ['w|case|admin|en', { answer: { status: 302, type: '', location: '/', body: '' }, db: { Users: { changed: [{ Id: 1 }] } } }],
        ['a|moved|viewer|en', { status: 302, type: '', location: '/Auth/Login', body: '' }],
        ['a|page|admin|en', { status: 200, type: 'text/html', body: { title: 'Page' } }],
    ]);
    const entry = fields => (fields.level === 'may' ? { id: 'e', issue: 1, summary: 's', ...fields }
        : { id: 'e', issue: 1, summary: 's', level: 'must', step: 5, ...fields });
    const problems = fields => coverage([entry(fields)], records).problems;
    const NO_TOKEN = { status: 400, type: '', body: '' };
    assert.match(problems({ keys: ['a|*-no-csrf|*|*'], expect: NO_TOKEN }).join('\n'), /a\|x-no-csrf\|admin\|en has no body/);
    assert.deepEqual(problems({ answers: { 'a|x-no-csrf|*|*': { status: 400, type: '' }, 'a|*-no-csrf|*|*': NO_TOKEN } }), [],
        'the first pattern that matches a record wins');
    assert.deepEqual(problems({ keys: ['a|z|*|*'], expect: { status: 400, type: ANY, body: ANY } }), [], 'a 500 may get a body');
    assert.match(problems({ keys: ['a|z|*|*'], expect: { status: 503, type: 'text/plain' } }).join(), /no answer can be the new one/,
        'an answer of 500 or more is recorded as its status only');
    assert.match(problems({ keys: ['a|{y,q}-no-csrf|*|*'], expect: NO_TOKEN }).join(), /q of \{y,q\}/);
    assert.deepEqual(problems({ keys: ['w|case|*|*'], expect: { db: whole({}) } }), []);
    assert.match(problems({ keys: ['w|case|*|*'], expect: { db: {} } }).join(), /already gives the new answer/, '{} patches nothing');
    assert.match(problems({ keys: ['a|y-no-csrf|*|*'], expect: { body: ANY } }).join(), /ANY alone|already gives/);
    assert.deepEqual(problems({ level: 'may', keys: ['a|y-no-csrf|*|*'], expect: { body: { ok: ANY } } }), [],
        "a 'may' entry may leave a recorded answer open");
    assert.match(problems({ keys: ['a|y-no-csrf|*|*'], expect: ANY }).join(), /ANY alone pins nothing/);
    assert.deepEqual(alternativesOf('m|{a,b*}|{x,y}').map(a => a.text), ['a of {a,b*}', 'b* of {a,b*}', 'x of {x,y}', 'y of {x,y}']);
    assert.ok(alternativesOf('m|{a,b*}|{x,y}')[1].re.test('m|bc|x'));
    const FORBIDDEN = { status: 403, type: 'application/json', body: { error: 'No.' } };
    assert.match(problems({ keys: ['a|moved|*|*'], expect: FORBIDDEN }).join(), /no answer can be the new one.*a location with 403/,
        'a redirect turned into another status keeps no Location');
    assert.deepEqual(problems({ keys: ['a|moved|*|*'], expect: whole(FORBIDDEN) }), []);
    assert.match(problems({ keys: ['a|page|*|*'], expect: { status: 302, body: '' } }).join(), /302 without a location/,
        'a redirect has a Location');
    assert.deepEqual(problems({ keys: ['a|page|*|*'], expect: { status: 302, type: '', location: '/', body: '' } }), []);
    assert.match(problems({ keys: ['a|z|*|*'], expect: { status: 400 } }).join(), /no type/,
        'an answer below 500 has a type and a body, which a record of 500 has not');
    assert.match(problems({ keys: ['a|z|*|*'], expect: { status: 400, type: '' } }).join(), /no body/);
    assert.match(problems({ keys: ['a|y-no-csrf|*|*'], expect: { status: 400, error: 'x' } }).join(), /never records: error/);
    assert.deepEqual(idealAnswer({ status: 400, type: ANY, body: { error: ANY } }, { status: 500 }),
        { status: 400, type: '<any>', body: { error: '<any>' } });
    assert.deepEqual(idealAnswer({ status: 400, type: '', body: '' }, { status: 400, type: 'text/plain' }), { status: 400, type: '' });
    // A text the harness masks can never be recorded as written: the gate names it, in the answer of a write record too
    assert.match(problems({ keys: ['a|y-no-csrf|*|*'], expect: { body: { error: 'Try again in 15 minutes.' } } }).join(),
        /records "Try again in 15 minutes\." masked, as "Try again <in>\."/);
    assert.deepEqual(problems({ keys: ['a|y-no-csrf|*|*'], expect: { body: { error: 'Try again <in>.' } } }), []);
    assert.match(problems({ keys: ['w|case|*|*'], expect: { answer: { body: partial({ alerts: ['Wait 2:05 PM'] }) } } }).join(),
        /masked, as "Wait <time>"/);
    assert.deepEqual(maskedTexts({ db: { Users: { changed: [{ Id: 1, CreatedAt: ['2026-01-01 00:00:00', '<ts>'] }] } } }), [],
        'only the answer: the rows are masked otherwise (lib/db-rows.mjs)');
});

test('patterns: anchored, "*" within one part, "{a,b}" alternatives', () => {
    const re = patternRegex('unsafe-*|*-no-csrf|{admin,manager}|*');
    assert.ok(re.test('unsafe-people|client-create-empty-no-csrf|admin|de'));
    assert.ok(!re.test('unsafe-people|client-create-empty-no-csrf|viewer|de'));
    assert.ok(!re.test('unsafe-people|client-create-empty|admin|de'));
    assert.ok(!re.test('modules-off-kits|unsafe-people|x-no-csrf|admin|de'), 'anchored at the start');
    assert.ok(!re.test('unsafe-people|x-no-csrf|admin|de|off:kits'), 'anchored at the end');
    assert.ok(!patternRegex('a|*|c').test('a|b|x|c'), '"*" does not span a "|"');
    assert.ok(patternRegex('m|{api-v1/by-*,smoke/v1}|x').test('m|api-v1/by-sku|x'));
    assert.ok(!patternRegex('m|a.b|x').test('m|aXb|x'), 'a dot is literal');
});

test('matchers: a patch of the recorded answer, ANY and partial', () => {
    const recorded = { status: 400, type: 'application/json', body: { error: 'x', field: 'a' } };
    assert.ok(fits({ status: 404 }, recorded, { ...recorded, status: 404 }));
    assert.ok(!fits({ status: 404 }, recorded, { ...recorded, status: 404, type: '' }), 'a field left out stays as recorded');
    assert.ok(fits({ body: { error: 'y' } }, recorded, { ...recorded, body: { error: 'y', field: 'a' } }), 'objects are patched');
    assert.ok(!fits({ body: { error: 'y' } }, recorded, { ...recorded, body: { error: 'y' } }));
    assert.ok(fits({ body: '' }, recorded, { ...recorded, body: '' }), 'a value of another kind replaces the object');
    assert.ok(fits({ status: 400, type: ANY, body: ANY }, { status: 500 }, { status: 400, type: 'text/plain', body: 'no' }));
    assert.ok(fits({ status: 400, type: ANY, body: ANY }, { status: 500 }, { status: 400 }), 'ANY allows nothing too');
    assert.ok(!fits({ status: 400, type: ANY, body: ANY }, { status: 500 }, { status: 400, location: '/' }));
    const db = { Users: { removed: [{ Id: 18 }] } };
    const expect = { db: { ActivityLogs: { added: [partial({ EntityId: 18 })] } } };
    assert.ok(fits(expect, { db }, { db: { ...db, ActivityLogs: { added: [{ Id: 1, EntityId: 18, Action: 'Deleted' }] } } }));
    assert.ok(!fits(expect, { db }, { db: { ...db, ActivityLogs: { added: [{ EntityId: 18 }, { EntityId: 18 }] } } }), 'arrays whole');
    assert.ok(!fits(expect, { db }, { db: { ActivityLogs: { added: [{ EntityId: 18 }] } } }), 'the removed user stays');
    assert.ok(!fits(expect, { db }, { db }));
    const redirect = { status: 302, location: '/S?tab=tags&success=Done' };
    assert.ok(fits({ location: prefix('/S?tab=tags&error=') }, redirect, { ...redirect, location: '/S?tab=tags&error=Nope' }));
    assert.ok(!fits({ location: prefix('/S?tab=tags&error=') }, redirect, redirect));
    assert.ok(fits({ db: whole({}) }, { db }, { db: {} }), 'whole: nothing taken from the record');
    assert.ok(!fits({ db: whole({}) }, { db }, { db }));
    // The upstream log of a phase L record (lib/upstream.mjs) is a top-level field like db: patched, or kept as recorded
    const ask = (host, query) => ({ host, path: '/p', query, userAgent: 'ua' });
    const online = { answer: { status: 200, type: 'application/json', body: [] }, db: {}, upstream: [ask('a.test', '?1'), ask('b.test', '?1')] };
    const one = { upstream: whole([ask('a.test', '?1')]) };
    assert.ok(fits(one, online, { ...online, upstream: [ask('a.test', '?1')] }));
    assert.ok(!fits(one, online, online), 'the request to the other source is gone');
    assert.ok(!fits({ db: whole({}) }, online, { ...online, db: {}, upstream: [] }), 'a field the entry leaves out stays as recorded');
});

test('levels: must fails on the recorded answer, may passes with it, a later step counts as may', () => {
    const recorded = { status: 500 };
    const expect = { status: 400, type: ANY, body: ANY };
    const must = { id: 'x', issue: 1, summary: 's', level: 'must', step: 10, keys: ['a'], expect };
    const may = { id: 'y', issue: 1, summary: 's', level: 'may', keys: ['a'], expect };
    assert.equal(judge(must, expect, recorded, recorded, null), 'failed');
    assert.equal(judge(must, expect, recorded, { status: 400, type: '', body: '' }, null), 'applied');
    assert.equal(judge(may, expect, recorded, recorded, null), 'pending');
    assert.equal(judge(may, expect, recorded, { status: 404 }, null), 'failed');
    assert.equal(levelAt(must, 9), 'may');
    assert.equal(judge(must, expect, recorded, recorded, 9), 'pending');
    assert.equal(judge(must, expect, recorded, recorded, 10), 'failed');
});

test('entries: the form is checked', () => {
    const ok = { id: 'x', issue: 1, summary: 's', level: 'must', step: 5, keys: ['a'], expect: {} };
    assert.deepEqual(problemsOf(ok), []);
    assert.equal(problemsOf({ ...ok, step: undefined }).length, 1, 'must needs a step');
    assert.equal(problemsOf({ ...ok, level: 'may' }).length, 1, 'may has no step');
    assert.equal(problemsOf({ ...ok, expected: {} }).length, 1, 'unknown field');
    assert.equal(problemsOf({ ...ok, issue: '89' }).length, 1, 'issue is a number');
    assert.equal(problemsOf({ ...ok, answers: { a: {} } }).length, 1, 'answers replaces keys and expect');
});

test('CONTRACT_TARGET and CONTRACT_STEP', () => {
    assert.deepEqual(contractTarget({}), { target: 'today', step: null });
    assert.deepEqual(contractTarget({ CONTRACT_TARGET: 'next', CONTRACT_STEP: '7' }), { target: 'next', step: 7 });
    assert.throws(() => contractTarget({ CONTRACT_TARGET: 'new' }));
    assert.throws(() => contractTarget({ CONTRACT_STEP: '7' }));
    assert.throws(() => contractTarget({ CONTRACT_TARGET: 'next', CONTRACT_STEP: 'five' }));
});
