// Every value a template takes from data, given each text of the contract test's hostile list (data-fixtures.mjs
// HOSTILE), adds no tag, attribute or script: the page has the same structure as with a plain value, and the value
// reads back as the text it was.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attrs, html, jsonData, tHtml } from '../src/pages/html.ts';
import { errorBody } from '../src/pages/error-page.ts';
import { layout } from '../src/pages/layout/index.ts';
import { languageLinks } from '../src/pages/layout/nav.ts';
import { utcTime } from '../src/pages/utc-time.ts';
import { loginPage } from '../src/signin/pages/views.ts';
import { context, fingerprintLib, type ContextOptions } from './pages-helpers.ts';

const { HOSTILE } = (await import(new URL('../../tests/contract/lib/data-fixtures.mjs', import.meta.url).href)) as { HOSTILE: Record<string, string> };
const hostile = Object.values(HOSTILE);
const PLAIN = 'plain';

/** The structure of a page: its tags with their attribute names, without texts and attribute values. */
const structure = (page: string): string[] => fingerprintLib.normalize(page).lines.filter((l) => l.startsWith('<'))
    .map((l) => l.replace(/="(?:[^"\\]|\\.)*"/g, ''));
/** The texts and attribute values of a page, decoded. */
const values = (page: string): string => fingerprintLib.normalize(page).lines.join('\n');
/** A value as the fingerprint writes it: white space collapsed, quoted as JSON with U+2028 and U+2029 escaped. */
const readBack = (v: string): string => JSON.stringify(v.replace(/[ \t\n\f\r]+/g, ' ').trim()).slice(1, -1)
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// Every data value of the frame, one at a time
const FIELDS: Record<string, (v: string) => ContextOptions> = {
    title: () => ({}),
    displayName: (v) => ({ user: { displayName: v } }),
    name: (v) => ({ user: { name: v } }),
    account: (v) => ({ user: { account: v } }),
    returnUrl: (v) => ({ user: {}, returnUrl: v }),
    currency: (v) => ({ user: {}, currency: v }),
    tz: (v) => ({ user: {}, tz: v }),
    updateVersion: (v) => ({ user: {}, update: { version: v, url: '/release' } }),
    updateUrl: (v) => ({ user: {}, update: { version: '1', url: v } }),
    trace: (v) => ({ user: {}, trace: v }),
    sw: (v) => ({ user: {}, sw: v }),
    swAnonymous: (v) => ({ user: null, sw: v }),
};

function frame(field: string, v: string): string {
    const options = { roles: ['Admin'], ...FIELDS[field]!(v) };
    const ctx = context(options);
    return layout(ctx, { title: field === 'title' ? v : 'T', active: null, body: errorBody(ctx) }).toString();
}

test('no value of the frame adds structure, and each reads back', () => {
    for (const field of Object.keys(FIELDS)) {
        const plain = structure(frame(field, PLAIN));
        for (const v of hostile) {
            const page = frame(field, v);
            assert.deepEqual(structure(page), plain, `${field}: ${v}`);
            // The account is masked by the fingerprint (<acct>); currency and zone are JSON (the next test)
            if (!['account', 'currency', 'tz'].includes(field)) assert.ok(values(page).includes(readBack(v)), `${field}: ${v}`);
        }
    }
});

test('the app-config block holds the values as JSON and nothing ends it', () => {
    for (const v of hostile) {
        const page = layout(context({ user: {}, currency: v, tz: v }), { title: 'T', active: null, body: html`` }).toString();
        const block = page.match(/<script type="application\/json" id="app-config">([^<]*)<\/script>/);
        assert.ok(block !== null, v);
        assert.deepEqual(JSON.parse(block[1]!), { tz: v, canManage: true, modules: context({ user: {} }).modules, currency: v });
    }
});

test('the other template functions escape every value', () => {
    for (const v of hostile) {
        const ctx = context({ returnUrl: v });
        assert.deepEqual(JSON.parse(jsonData('x', { v }).toString().slice('<script type="application/json" id="x">'.length, -'</script>'.length)), { v });
        const parts = [
            html`<div>${languageLinks(ctx, v)}</div>`, attrs({ title: v, 'data-x': v }),
            tHtml('Request ID: <code>{0}</code>', [v]), utcTime(null, 'date', { empty: v, className: v }),
            utcTime('2025-07-04 09:30:00.5', 'datetime', { className: v }),
        ].map((p) => p.toString());
        for (const out of parts) {
            assert.doesNotMatch(out, /<(?:img|svg|script>)/i, `${v}: ${out}`);
            assert.doesNotMatch(out.replace(/="[^"]*"/g, ''), /"/, `${v}: ${out}`);
        }
    }
});

test('the sign-in page (#65 step 8h): its success text and return address add no structure and read back', () => {
    const login = (v: string): string => loginPage(context(), { success: v, returnUrl: v, forgotLink: false, token: 't' }).toString();
    const plain = structure(login(PLAIN));
    for (const v of hostile) {
        assert.deepEqual(structure(login(v)), plain, v);
        assert.ok(values(login(v)).includes(readBack(v)), v);
    }
});

test('utcTime writes the tag helper\'s form', () => {
    assert.equal(utcTime('2025-07-04 09:30:00.5', 'datetime').toString(),
        '<time datetime="2025-07-04T09:30:00.500Z" data-fmt="datetime" class="js-dt">Jul 4, 2025 9:30 AM</time>');
    assert.equal(utcTime('2025-03-03 14:05:09.1239', 'date').toString(),
        '<time datetime="2025-03-03T14:05:09.123Z" data-fmt="date" class="js-dt">Mar 3, 2025</time>');
    assert.equal(utcTime('2025-11-30 21:07:00', 'date').toString(),
        '<time datetime="2025-11-30T21:07:00.000Z" data-fmt="date" class="js-dt">Nov 30, 2025</time>');
    assert.equal(utcTime('2099-07-04 00:00:00', 'datetime-short').toString(),
        '<time datetime="2099-07-04T00:00:00.000Z" data-fmt="datetime-short" class="js-dt">Jul 4, 12:00 AM</time>');
    assert.equal(utcTime(null).toString(), '<time>—</time>');
});
