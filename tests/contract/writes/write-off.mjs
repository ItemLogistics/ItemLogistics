// Phase B, writing off without "lost" (#455): what was written off so on the card of the piece, in the report and in the files, then a free piece and
// pieces in check are written off, with every question and every refusal. A refusal writes nothing, so it is sent in both languages.
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';
import { O, setUpWriteOffs } from '../lib/write-off-fixtures.mjs';

const { item, unit, record, place } = O, de = { lang: 'de' };
const both = c => [c, { ...c, name: `${c.name}-de`, ...de }];
const get = (name, path, more = {}) => ({ name, method: 'GET', path, identity: 'viewer', ...more });
const file = (name, query) => both(get(name, `/Reports?${query}`, { bytes: true }));
const shelf = (name, json, more = {}) => ({ name, path: '/api/inventory/writeoff/shelf', json, identity: 'manager', ...more });
const check = (name, recordId, quantity, inCheck, more = {}, body = {}) =>
    ({ name, path: '/api/inventory/writeoff/check', json: { recordId, quantity, placeId: place, inCheck, ...body }, identity: 'manager', ...more });

const OFF = `show=writtenoff&from=${O.day}&to=${O.day}`;

export const setUp = setUpWriteOffs;

export default [
    // One was on the shelf and nobody had it, the other one was in check. Neither is in the list of the checkouts, whose file ends with the check place
    get('write-off-status-shelf', `/api/inventory/status/${item.read}?unit=${unit.readShelf}`, { route: '/api/inventory/status/{id:int}' }),
    get('write-off-status-check', `/api/inventory/status/${item.read}?unit=${unit.readCheck}`, { route: '/api/inventory/status/{id:int}' }),
    ...both(get('write-off-report', `/Reports?tab=lost&${OFF}`, { fingerprint: REPORT_FINGERPRINT })),
    ...file('write-off-csv', `handler=ExportLostCsv&${OFF}`),
    ...file('write-off-checkouts-csv', 'handler=ExportCheckoutsCsv&show=All&from=&q=o+read'),

    shelf('write-off-shelf', { unitId: unit.shelf, notes: 'motor burnt out' }),
    ...both(shelf('write-off-shelf-again', { unitId: unit.shelf }, { after: 'write-off-shelf' })),
    // One is out without a number, so it is asked where this one was; 0: on the shelf
    ...both(shelf('write-off-shelf-uncertain', { unitId: unit.maybe })),
    shelf('write-off-shelf-certain', { unitId: unit.maybe, recordId: 0 }, { identity: 'admin' }),
    ...both(shelf('write-off-shelf-taken', { unitId: unit.taken })),
    ...both(shelf('write-off-shelf-out', { unitId: unit.out })),
    ...both(shelf('write-off-shelf-in-check', { unitId: unit.numbered })),

    ...both(check('write-off-check-out', record.out, 1, 1)),
    ...both(check('write-off-check-changed', record.some, 1, 4)),
    ...both(check('write-off-check-too-many', record.some, 6, 5)),
    ...both(check('write-off-check-none', record.some, 0, 5)),
    check('write-off-check', record.numbered, 1, 1, { identity: 'admin' }, { notes: 'cracked' }),
    ...both(check('write-off-check-again', record.numbered, 1, 1, { after: 'write-off-check' })),
    // Two records of one place: four of the five leave, some of them from the other record
    check('write-off-check-some', record.some, 4, 5),
    // A free piece with a number may be it: asked, not one of these, then named
    ...both(check('write-off-check-which', record.which, 1, 2)),
    check('write-off-check-not-named', record.which, 1, 2, { idTable: 'CheckoutRecords' }, { unitId: 0 }),
    check('write-off-check-named', record.which, 1, 1, { after: 'write-off-check-not-named' }, { unitId: unit.which }),
    // More numbers than pieces would be left: one must be named
    ...both(check('write-off-check-must', record.must, 1, 1, {}, { unitId: 0 })),
];
