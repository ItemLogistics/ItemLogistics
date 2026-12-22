// The guard of a re-record after a removal (only-removed.mjs), without git: what it accepts and what it refuses.
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatExpected } from './lib/cases.mjs';
import { compareFile, judgeRecord, MARKERS, removedEntries, SHAPES } from './only-removed.mjs';

// The markers of 7a (the usage message), for the general rules below
const USAGE = ['Usage message', 'PostHog', 'usage-report'];

const page = (buttons, forms = []) => ({ status: 200, type: 'text/html', body: { lang: 'en', title: 'T', forms, buttons } });
const answer = status => ({ status, type: '', body: '' });
const WAS = {
    'settings-general|admin|en': page(['Save', 'Usage message', 'Record usage']),
    'usage-report|manager|en': answer(403),
    'usage-report|viewer|en': answer(403),
    'restart|manager|en': answer(403),
};
const compare = now => compareFile('a.json', formatExpected(WAS), typeof now === 'string' ? now : formatExpected(now), USAGE);

test('the markers are exact words of the removed feature, never a bare word', () => {
    assert.deepEqual(MARKERS, ['#ai-chat-', 'section=ai', 'AI Assistant', 'KI-Assistent', 'module.ai.']);
    for (const other of ['Record usage', 'Maintenance #view-tab-maintenance-btn', 'Details #edit-tab-details-btn', 'Email',
        'SaveEmailSettings', 'SendTestEmail']) {
        assert.ok(![...MARKERS, ...USAGE].some(m => other.includes(m)), other);
    }
});

test('deleted records and files are accepted and named', () => {
    const { 'usage-report|manager|en': _a, 'usage-report|viewer|en': _b, ...now } = WAS;
    assert.deepEqual(compare(now), { accepted: ['a.json: 2 records of usage-report deleted'], problems: [] });
    assert.deepEqual(compareFile('a.json', formatExpected(WAS), null), { accepted: ['a.json: file deleted'], problems: [] });
});

test('a removed digest entry with a marker is accepted, with its marker', () => {
    const now = { ...WAS, 'settings-general|admin|en': page(['Save', 'Record usage']) };
    assert.deepEqual(compare(now).problems, []);
    assert.deepEqual(compare(now).accepted, ['a.json: settings-general|admin|en: buttons lost Usage message (marker "Usage message")']);
});

test('refused: an entry without a marker (also one with a marker in another case), an added entry, another order', () => {
    for (const buttons of [['Save', 'Usage message'], ['Usage message', 'Record usage'], ['Save', 'Usage message', 'Record usage', 'New'],
        ['Save', 'Record usage', 'Usage message']]) {
        assert.equal(compare({ ...WAS, 'settings-general|admin|en': page(buttons) }).problems.length, 1, buttons.join());
    }
    const lower = page(['posthog row']);
    assert.match(judgeRecord(lower, page([]), USAGE).problem, /holds no marker/);
});

test('refused: a changed status or type, an added record or file, another order, another line form', () => {
    assert.equal(compare({ ...WAS, 'restart|manager|en': answer(404) }).problems.length, 1);
    assert.equal(compare({ ...WAS, 'restart|manager|en': { ...answer(403), type: 'text/plain' } }).problems.length, 1);
    assert.equal(compare({ ...WAS, 'restart|viewer|en': answer(403) }).problems.length, 1);
    const [first, ...rest] = Object.entries(WAS);
    assert.match(compare(Object.fromEntries([...rest, first])).problems.join(), /another order/);
    assert.match(compare(JSON.stringify(WAS)).problems.join(), /one-record-per-line/);
    assert.deepEqual(compareFile('b.json', null, '{}').problems, ['b.json: a file was added']);
});

test('a form is matched as its JSON text, and only whole lists of the body may lose entries', () => {
    const form = { method: 'post', action: '/api/usage-report', fields: [] };
    const other = { method: 'post', action: '/Auth/Logout', fields: [] };
    assert.equal(judgeRecord(page([], [other, form]), page([], [other]), USAGE).problem, null);
    assert.match(judgeRecord(page([], [other, form]), page([], [form]), USAGE).problem, /holds no marker/);
    assert.match(judgeRecord({ ...page([]), body: { ...page([]).body, title: 'U' } }, page([]), USAGE).problem, /title changed/);
    assert.match(judgeRecord(page(['a']), page(['a']), USAGE).problem, /no entry was removed/);
});

test('removedEntries: the entries left out, order kept; null when anything else differs', () => {
    assert.deepEqual(removedEntries(['a', 'b', 'a'], ['a']), ['b', 'a']);
    assert.deepEqual(removedEntries(['a', 'b'], ['a', 'b']), []);
    assert.equal(removedEntries(['a', 'b'], ['b', 'a']), null);
    assert.equal(removedEntries(['a'], ['a', 'c']), null);
});

// 7b: the assistant's widget (three buttons and a form without fields) and its module's switch and settings link
const WIDGET = ['Ask the AI Assistant #ai-chat-toggle', 'New conversation #ai-chat-new', 'Close #ai-chat-close'];
const [widgetForm, toggle] = SHAPES.map(r => r.entry);
const logout = { method: 'post', action: '/Auth/Logout', fields: ['__RequestVerificationToken'] };
const site = (buttons, forms, tabs = []) => ({ status: 200, type: 'text/html', body: { lang: 'en', forms, tabs, buttons } });

test('7b: the widget goes with its unmarked form, once per record', () => {
    const verdict = judgeRecord(site(['Save', ...WIDGET], [logout, widgetForm]), site(['Save'], [logout]));
    assert.equal(verdict.problem, null);
    assert.deepEqual(verdict.accepted.slice(-1), [`forms lost ${JSON.stringify(widgetForm)} (shape rule 1, beside "#ai-chat-")`]);
    // Not without the marked buttons beside it, and not twice
    assert.match(judgeRecord(site(['Save'], [logout, widgetForm]), site(['Save'], [logout])).problem, /holds no marker/);
    assert.match(judgeRecord(site(WIDGET, [widgetForm, widgetForm]), site([], [])).problem, /holds no marker/);
});

test('7b: one module switch goes with the link to the section, at the end of the link only', () => {
    const modules = n => Array.from({ length: n }, () => toggle);
    const tabs = ['/Settings?tab=modules&section=kits', '/Settings?tab=modules&section=ai', '/Settings?tab=modules&section=email'];
    const was = site(WIDGET, [...modules(12), widgetForm], tabs);
    const now = site([], modules(11), tabs.filter(l => !l.endsWith('=ai')));
    assert.equal(judgeRecord(was, now).problem, null);
    assert.match(judgeRecord(was, site([], modules(10), now.body.tabs)).problem, /holds no marker/);
    assert.match(judgeRecord(site([], modules(2)), site([], modules(1))).problem, /holds no marker/);
    // "section=ai" inside a longer link is no marker
    assert.match(judgeRecord(site([], [], ['/x?section=aim']), site([], [], [])).problem, /holds no marker/);
    assert.equal(judgeRecord(site(['AI Assistant'], []), site([], [])).problem, null);
});
