// PubChem in Node (src/modules/sds/pubchem.ts, #65 step 7g): the CID, GHS and CAS answers read as PubChemSdsFetcher
// read them (each part kept up to where .NET threw), the suggestions, the escaped name and CID, GHS and CAS at the
// same time, what makes a result complete (and so saved; one view without data is not), and the budget and the down
// state as the lookup meets them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cidOf, readCas, readGhs, readSuggestions, type Sheet } from '../src/modules/sds/pubchem.ts';
import { Drop, Num, reviver } from '../src/modules/lookup/sources.ts';
import { ended } from './lookup-helpers.ts';
import { answered, LIMIT, reached, testClock } from './outbound-clock.ts';
import { ACETONE, fixtureJson, sdsApp, SDS_UA, SECOND } from './sds-helpers.ts';

const empty = (): Sheet => ({ cid: '1', casNumber: null, signalWord: null, pictograms: null, hazardStatements: null, precautionaryStatements: null,
    sdsUrl: 'u' });
const info = (Name: unknown, strings: unknown[], extra?: unknown[]) =>
    ({ Name, Value: { StringWithMarkup: strings.map((s) => (typeof s === 'string' ? { String: s, ...(extra ? { Markup: extra } : {}) } : s)) } });
const ghs = (...information: unknown[]) => ({ Record: { Section: [{ Section: [{ Information: information }] }] } });
const CIDS = '/rest/pug/compound/name/Acetone/cids/JSON';

test('the fixtures read as .NET read them: GHS, CAS, the CID and the suggestions', () => {
    const sheet = empty();
    assert.equal(readGhs(fixtureJson('/rest/pug_view/data/compound/180/JSON?heading=GHS+Classification'), sheet), true);
    assert.equal(readCas(fixtureJson('/rest/pug_view/data/compound/180/JSON?heading=CAS'), sheet), true);
    const { cid, sdsUrl, ...fields } = ACETONE;
    assert.deepEqual({ ...sheet, cid, sdsUrl }, { ...fields, cid, sdsUrl });
    // An answer over 64 KiB
    const benzene = empty();
    assert.equal(readGhs(fixtureJson('/rest/pug_view/data/compound/241/JSON?heading=GHS+Classification'), benzene), true);
    assert.equal(benzene.pictograms, 'Flammable; Health Hazard; Irritant');
    assert.equal(benzene.precautionaryStatements, 'P201, P202, P210, P233, P280, P308+P313, P405, and P501');
    assert.equal(cidOf((JSON.parse as (text: string, r: unknown) => unknown)(JSON.stringify(fixtureJson(CIDS)), reviver)), '180');
    assert.deepEqual(readSuggestions(fixtureJson('/rest/autocomplete/compound/Pool%20Bleach/json?limit=6')),
        { suggestions: ['Sodium hypochlorite', 'Household bleach', 'Calcium hypochlorite'], complete: true });
});

test('the CID as JsonElement.ToString wrote it; what .NET threw on is unreadable', () => {
    const cid = (first: unknown) => cidOf({ IdentifierList: { CID: [first, 2] } });
    assert.equal(cid(new Num(180, '180')), '180');
    assert.equal(cid(new Num(180, '1.8e2')), '1.8e2', 'as written');
    assert.equal(cid('x/1'), 'x/1');
    assert.equal(cid(true), 'True');
    assert.equal(cid(false), 'False');
    assert.equal(cid(null), null, 'an empty text is no CID');
    assert.equal(cid({}), null);
    assert.equal(cid([1]), null);
    assert.equal(cidOf({ IdentifierList: { CID: [] } }), null);
    assert.equal(cidOf({ IdentifierList: { CID: 180 } }), null);
    assert.equal(cidOf({ Fault: {} }), null);
    for (const bad of [[], 'x', { IdentifierList: [] }, { IdentifierList: 5 }, { IdentifierList: { CID: ['\uD800'] } }])
        assert.throws(() => cidOf(bad), Drop, JSON.stringify(bad));
});

test('GHS: each field kept up to where .NET threw; Contains ignoring case, trimmed, distinct, the first string lazily', () => {
    // The pictogram search meets an Information that is no object: the signal word stays, the rest is not set
    let sheet = empty();
    assert.equal(readGhs(ghs(info('Signal', [' Warning ']), 5, info('Pictogram(s)', [' '], [{ Extra: 'Flammable' }])), sheet), false);
    assert.deepEqual([sheet.signalWord, sheet.pictograms, sheet.hazardStatements], ['Warning', null, null]);
    // The first string of the signal word is taken before the bad entry after it; the statements read them all and throw
    sheet = empty();
    assert.equal(readGhs(ghs(info('SIGNAL word', [' ', 'Danger', 7]), info('Pictogram', [' '], [{ Extra: 'A' }, { Extra: ' ' }, { Extra: 'A' }, { Extra: ' B ' }]),
        info('GHS Hazard Statements', ['H1', 3])), sheet), false);
    assert.deepEqual([sheet.signalWord, sheet.pictograms, sheet.hazardStatements], ['Danger', 'A;  B ', null]);
    sheet = empty();
    assert.equal(readGhs(ghs(info('ghs hazard statements', [' H1 ', 'H2', 'H1', '　']), info('Precautionary Statement Codes', ['P1'])), sheet), true);
    assert.deepEqual(sheet, { ...empty(), hazardStatements: 'H1\nH2', precautionaryStatements: 'P1' });
    // A Name that is no string is passed over; nothing found is null
    sheet = empty();
    assert.equal(readGhs(ghs({ Name: 5 }, { Name: 'Signal', Value: {} }), sheet), true);
    assert.deepEqual(sheet, empty());
    // Value not an object, a nesting deeper than JsonDocument's 64, a root that is no object: read as .NET did
    assert.equal(readGhs(ghs({ Name: 'Signal', Value: [] }), empty()), false);
    let deep: unknown = 1;
    for (let i = 0; i < 70; i++) deep = [deep];
    assert.equal(readGhs({ Record: { Section: deep } }, empty()), false);
    assert.equal(readGhs([], empty()), true, 'a root that is no object holds no Information');
    assert.equal(readGhs(undefined, empty()), false, 'no data: not complete');
    assert.equal(readCas(undefined, empty()), false, 'no data: not complete');
    sheet = empty();
    assert.equal(readCas(ghs(info('CAS', ['', ' 67-64-1 ', 5])), sheet), true);
    assert.equal(sheet.casNumber, '67-64-1');
});

test('suggestions: strings that are not blank, at most 6, kept up to where .NET threw', () => {
    const terms = (compound: unknown) => readSuggestions({ dictionary_terms: { compound } });
    assert.deepEqual(terms(['a', 5, ' ', 'b', 'c', 'd', 'e', 'f', 'g']), { suggestions: ['a', 'b', 'c', 'd', 'e', 'f'], complete: true });
    assert.deepEqual(terms(['a', '\uDC00', 'b']), { suggestions: ['a'], complete: false });
    assert.deepEqual(terms({}), { suggestions: [], complete: true });
    assert.deepEqual(readSuggestions({}), { suggestions: [], complete: true });
    assert.deepEqual(readSuggestions({ dictionary_terms: [] }), { suggestions: [], complete: false });
    assert.deepEqual(readSuggestions(undefined), { suggestions: [], complete: false });
});

test('the calls: the name and the CID escaped, GHS and CAS at the same time, the User-Agent', async (t) => {
    let waiting: (() => void)[] = [];
    const app = await sdsApp(t, async (path) => {
        if (path.includes('/cids/')) return [200, { IdentifierList: { CID: ['7/x'] } }];
        // Each view waits for the other: asked one after the other, they would hang until the budget
        await new Promise<void>((resolve) => {
            waiting.push(resolve);
            if (waiting.length === 2) for (const w of waiting) w();
        });
        return [200, path.endsWith('CAS') ? { Record: { Information: [info('CAS', ['1-2-3'])] } } : ghs(info('Signal', ['Danger']))];
    });
    const res = await app.lookUp(" Weird/Name?(x)!' ");
    const body = await res.json() as { success: boolean; sheets: Record<string, unknown>[] };
    assert.equal(body.success, true);
    assert.deepEqual([body.sheets[0]!['cid'], body.sheets[0]!['signalWord'], body.sheets[0]!['casNumber'], body.sheets[0]!['chemicalName']],
        ['7/x', 'Danger', '1-2-3', "Weird/Name?(x)!'"]);
    assert.equal(body.sheets[0]!['sdsUrl'], 'https://pubchem.ncbi.nlm.nih.gov/compound/7/x#section=Safety-and-Hazards', 'the link as .NET built it');
    assert.deepEqual(app.got.sort(), ['/rest/pug/compound/name/Weird%2FName%3F%28x%29%21%27/cids/JSON', '/rest/pug_view/data/compound/7%2Fx/JSON?heading=CAS',
        '/rest/pug_view/data/compound/7%2Fx/JSON?heading=GHS+Classification']);
    assert.deepEqual(new Set(app.agents), new Set([SDS_UA]));
    waiting = [];
    // No log line holds the name or the CID
    assert.ok(app.lines.every((l) => !JSON.stringify(l).includes('Weird') && !JSON.stringify(l).includes('7/x')));
    assert.ok(app.lines.some((l) => l.fields['event'] === 'lookup' && l.fields['service'] === 'pubchem'));
});

test('one view without data (5xx, 404, no JSON): attached with the other view\'s fields, not saved; both read: saved', async (t) => {
    let fail: readonly [string, number, unknown] = ['', 0, null];
    const app = await sdsApp(t, (path) => {
        if (path.includes('/cids/')) return [200, { IdentifierList: { CID: [180] } }];
        return fail[0] !== '' && path.endsWith(fail[0]) ? [fail[1], fail[2]] : undefined;
    });
    const { cid, sdsUrl, casNumber, ...ghsFields } = ACETONE;
    const cases = [['GHS+Classification', 503, {}], ['GHS+Classification', 404, { Fault: {} }], ['GHS+Classification', 200, 'not json'],
        ['CAS', 503, {}], ['CAS', 404, { Fault: {} }], ['CAS', 200, 'not json']] as const;
    for (const [i, c] of cases.entries()) {
        fail = c;
        const body = await (await app.lookUp(`Half ${i}`)).json() as { success: boolean; sheets: Record<string, unknown>[] };
        const s = body.sheets[0]!;
        const got = { cid: s['cid'], sdsUrl: s['sdsUrl'], casNumber: s['casNumber'], signalWord: s['signalWord'], pictograms: s['pictograms'],
            hazardStatements: s['hazardStatements'], precautionaryStatements: s['precautionaryStatements'] };
        const nulls = { signalWord: null, pictograms: null, hazardStatements: null, precautionaryStatements: null };
        assert.deepEqual(got, c[0] === 'CAS' ? { cid, sdsUrl, casNumber: null, ...ghsFields } : { cid, sdsUrl, casNumber, ...nulls }, `${c[0]} ${c[1]}`);
        assert.equal(app.sheets().length, 1, 'attached');
    }
    assert.deepEqual(app.cache(), [], 'a sheet with one view missing is never saved');
    fail = ['', 0, null];
    await app.lookUp('Half 0');
    assert.deepEqual(app.cache().map((r) => [r['Query'], r['Outcome']]), [['half 0', 'found']], 'both read: saved');
    assert.equal(app.lookups.isDown('pubchem'), false);
});

test('GHS and CAS ended by the budget after a slow CID: answered without them, not saved, PubChem not marked down', LIMIT, async (t) => {
    const clock = testClock();
    let release = (): void => {};
    const app = await sdsApp(t, async (path) => {
        if (!path.includes('/cids/')) return 'hang';
        await new Promise<void>((resolve) => (release = resolve));
        return [200, { IdentifierList: { CID: [180] } }];
    }, { clock });
    // The first lookup's two calls keep their slots, so of the second's only one goes out and the other waits for a slot
    for (const [name, hanging] of [['Acetone', 2], ['Ethanol', 1]] as const) {
        const before = ended(app.lines).length, hung = app.hung.length;
        app.got.length = 0;
        const lookup = app.lookUp(name);
        await reached(() => app.got.length === 1, 'the CID is asked');
        await clock.advance(8 * SECOND);
        release();
        await reached(() => app.hung.length === hung + hanging, 'GHS and CAS are asked');
        // The budget began with the CID: 2 of its 10 s are left
        await clock.advance(2 * SECOND - 1);
        assert.deepEqual(ended(app.lines).slice(before), [['ok', 8 * SECOND]], 'the budget has not ended yet');
        await clock.advance(1);
        const body = await (await answered(lookup, 'the end of the budget')).json() as { success: boolean; sheets: Record<string, unknown>[] };
        assert.deepEqual(ended(app.lines).slice(before + 1), Array(2).fill(['budget', 2 * SECOND]), 'both ended by the budget');
        assert.deepEqual([body.success, body.sheets[0]!['cid'], body.sheets[0]!['signalWord'], body.sheets[0]!['casNumber']], [true, '180', null, null]);
        assert.equal(app.lookups.isDown('pubchem'), false, name);
    }
    assert.deepEqual(app.cache(), [], 'a sheet without GHS or CAS is not saved');
    assert.equal(app.sheets().length, 1, 'attached, the earlier one replaced');
});

test('without a connection: "Lookup failed: no connection.", no suggestions asked; PubChem down at once', async (t) => {
    const app = await sdsApp(t);
    Object.assign(app.services, { pubchem: { origin: 'http://127.0.0.1:9', domain: 'x.invalid' } });
    for (const [culture, error] of [['en', 'Lookup failed: no connection.'], ['de', 'Suche fehlgeschlagen: keine Verbindung.']] as const)
        assert.deepEqual(await (await app.lookUp('Acetone', { culture })).json(), { success: false, error, suggestions: [] });
    assert.equal(app.lookups.isDown('pubchem'), true);
    assert.equal(app.lines.filter((l) => l.fields['event'] === 'lookup-down').length, 1);
    assert.deepEqual([app.sheets().length, app.cache().length], [0, 0]);
});

test('a CID answer of 5xx or one that is no JSON: the suggestions, "No exact chemical match", nothing saved', async (t) => {
    let cids: readonly [number, unknown] = [503, {}];
    const app = await sdsApp(t, (path) => (path.includes('/cids/') ? cids : path.includes('autocomplete') ? [200, { dictionary_terms: { compound: ['Acetone'] } }] : undefined));
    const miss = { success: false, error: 'No exact chemical match for "Azeton".', suggestions: ['Acetone'] };
    assert.deepEqual(await (await app.lookUp('Azeton')).json(), miss);
    cids = [200, 'not json'];
    assert.deepEqual(await (await app.lookUp('Azeton')).json(), miss);
    cids = [200, { IdentifierList: 'x' }];
    assert.deepEqual(await (await app.lookUp('Azeton')).json(), miss);
    assert.deepEqual(app.cache(), []);
    assert.equal(app.lookups.isDown('pubchem'), false);
    // A real miss (404, as PubChem answers a name it does not know) is saved with its suggestions
    cids = [404, { Fault: {} }];
    assert.deepEqual(await (await app.lookUp('Azeton', { culture: 'de' })).json(), { ...miss, error: 'Kein genauer Treffer für den Stoff „Azeton“.' });
    assert.deepEqual(app.cache().map((r) => [r['Query'], r['Outcome'], r['Result']]), [['azeton', 'miss', '{"suggestions":["Acetone"]}']]);
});
