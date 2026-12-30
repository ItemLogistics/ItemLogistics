// Phase B, the seals on cases and servers (#460). The module is off in the seed, as in a new installation, and the seed has none, so every other record of
// the contract test shows the app without them; the rows of lib/seal-fixtures.mjs are there for this area only, and the module is on for each request
// (`setting`), but for those that say so. First what is read, then what is done with a seal, and last what a return asks. A refusal writes nothing, so it is
// sent in both languages.
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { L, setUpSeals } from '../lib/seal-fixtures.mjs';

const ON = { 'module.seals.enabled': 'true' }, { unit, seal, record } = L;
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const get = (name, path, route, more = {}) => ({ name, method: 'GET', path, identity: 'viewer', setting: ON, ...(route === undefined ? {} : { route }), ...more });
/** The same request while the module is off. */
const off = c => ({ ...c, name: `${c.name}-off`, setting: undefined });
const post = (name, action, json, more = {}) => ({ name, path: `/api/seals/${action}`, json, identity: 'staff', setting: ON, idTable: 'Seals', ...more });
const refused = (name, action, json, more) => both(post(name, action, json, more));
/** A new seal, whose requestId is the name of its case. */
const put = (name, piece, number, more) => post(name, 'put', { requestId: name, unitId: piece, number, recordId: null }, more);
const back = (name, json, more = {}) => ({ name, path: '/api/inventory/checkin', json: { notes: null, ...json }, identity: 'staff', setting: ON, ...more });
const list = (name, rows, more = {}, how = {}) => ({ name, path: '/api/scan/move', json: { requestId: name, rows, locationId: null, clientId: null, to: null, jobNumber: null, ...more }, identity: 'staff', setting: ON, ...how });
const row = (piece, more = {}) => ({ itemId: L.item, quantity: 1, recordId: null, moveAll: false, unitId: piece, ...more });
const status = (name, piece) => get(`seals-status-${name}`, `/api/inventory/status/${L.item}?unit=${piece}`, '/api/inventory/status/{id:int}');
const scan = (name, code) => get(`seals-scan-${name}`, `/api/scan?code=${code}`);

const sheet = get('seals-labels', `/Reports?tab=barcodes&show=seals&pick=${unit.whole}`, '/Reports', { fingerprint: REPORT_FINGERPRINT });

export const setUp = setUpSeals;

const reads = [
    status('whole', unit.whole), status('broken', unit.broken), status('away', unit.away), status('bare', unit.bare), status('removed', unit.removed),
    get('seals-pieces', `/api/inventory/units/${L.item}`, '/api/inventory/units/{id:int}'),
    scan('whole', 'l-SEAL-whole'), scan('ended', 'L-seal-broken'), scan('removed', 'L-seal-removed'), scan('serial', 'L-whole'),
    get('seals-of-piece', `/api/seals/${unit.whole}`, '/api/seals/{id:int}'), get('seals-of-removed', `/api/seals/${unit.removed}`, '/api/seals/{id:int}'),
    get('seals-of-bare', `/api/seals/${unit.bare}`, '/api/seals/{id:int}'), get('seals-of-missing', `/api/seals/${F.missing}`, '/api/seals/{id:int}'),
];

export default [
    ...reads,
    ...reads.map(off),
    // The labels of the seals, that of one case ticked; while the module is off its address shows the items
    ...both(sheet), off(sheet),

    put('seals-put', unit.put, ' L-new '),
    // The same request once more: the same answer, and nothing is written
    post('seals-put-again', 'put', { requestId: 'seals-put', unitId: unit.put, number: 'L-new', recordId: null }, { after: 'seals-put' }),
    ...refused('seals-put-sealed', 'put', { requestId: 'seals-sealed', unitId: unit.whole, number: 'L-other', recordId: null }),
    ...refused('seals-put-used', 'put', { requestId: 'seals-used', unitId: unit.taken, number: 'l-seal-BROKEN', recordId: null }),
    ...refused('seals-put-serial', 'put', { requestId: 'seals-serial', unitId: unit.taken, number: 'L-whole', recordId: null }),
    ...refused('seals-put-none', 'put', { requestId: 'seals-none', unitId: unit.taken, number: ' ', recordId: null }),
    ...refused('seals-put-out', 'put', { requestId: 'seals-out', unitId: unit.away, number: 'L-other', recordId: null }),
    ...refused('seals-put-missing', 'put', { requestId: 'seals-missing', unitId: F.missing, number: 'L-other', recordId: null }),
    put('seals-put-viewer', unit.taken, 'L-other', { identity: 'viewer' }), off(put('seals-put', unit.taken, 'L-other')),

    // The app gives the number, once for each request
    post('seals-put-next', 'put', { requestId: 'seals-next', unitId: unit.taken, number: null, next: true, recordId: null }),
    post('seals-put-next-again', 'put', { requestId: 'seals-next', unitId: unit.taken, number: null, next: true, recordId: null }, { after: 'seals-put-next' }),

    post('seals-look', 'look', { sealId: seal.look, isIntact: true }), post('seals-look-broken', 'look', { sealId: seal.lookNo, isIntact: false, placeId: L.check }, { identity: 'manager' }),
    // It asks, with the places a broken one can go to
    ...refused('seals-look-ask', 'look', { sealId: seal.lookAsk }), ...refused('seals-look-ended', 'look', { sealId: seal.broken, isIntact: true }), off(post('seals-look', 'look', { sealId: seal.whole, isIntact: true })),
    post('seals-open', 'open', { sealId: seal.open }), ...refused('seals-open-ended', 'open', { sealId: seal.broken }), ...refused('seals-open-missing', 'open', { sealId: F.missing }), off(post('seals-open', 'open', { sealId: seal.whole })),
    post('seals-after-all', 'after-all', { sealId: seal.afterAll }), ...refused('seals-after-all-late', 'after-all', { sealId: seal.late }), off(post('seals-after-all', 'after-all', { sealId: seal.late })),
    post('seals-wrong-number', 'wrong-number', { sealId: seal.wrong }), ...refused('seals-wrong-number-late', 'wrong-number', { sealId: seal.whole }), off(post('seals-wrong-number', 'wrong-number', { sealId: seal.whole })),

    // A return: the question, a list with a sealed case, and each answer; a part inside a sealed one
    ...both(back('seals-back-ask', { recordId: record.lent })), ...both(list('seals-list-ask', [row(unit.lentScan)])), ...both(back('seals-back-part', { recordId: record.part })),
    back('seals-back-intact', { recordId: record.lent, sealId: seal.lent, sealIntact: true }),
    back('seals-back-broken', { recordId: record.lentNo, notes: 'L torn', sealId: seal.lentNo, sealIntact: false, sealPlaceId: L.check }),
    list('seals-list-broken', [row(unit.lentScan, { sealId: seal.lentScan, sealIntact: false })], { sealPlaceId: L.check }),
];
