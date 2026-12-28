// Phase B, the additional number of a piece with a serial number (#457). Its module is off in the seed, as in a new installation, so every
// other record of the contract test shows the app without it; here it is on for each request (`setting`), but for those that say so.
// The rows are those of lib/asset-number-fixtures.mjs. A refusal writes nothing, so it is sent in both languages.
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';
import { B, setUpAssetNumbers } from '../lib/asset-number-fixtures.mjs';

const { unit } = B;
const ON = { 'module.asset-number.enabled': 'true' };
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const enter = (name, id, number, more = {}) => ({ name, path: '/api/inventory/units/asset', json: { id, number }, identity: 'manager', setting: ON, ...more });
const get = (name, path, route) => ({ name, method: 'GET', path, identity: 'viewer', setting: ON, ...(route === undefined ? {} : { route }) });
/** The same request while the module is off: as if no piece had such a number. */
const off = c => ({ ...c, name: `${c.name}-off`, setting: undefined });
const scan = (name, code) => get(name, `/api/scan?code=${code}`);

export const setUp = setUpAssetNumbers;

// The Reports page: the list of the pieces, what was written off on a day of this area alone, and the files of both, in both languages
const OFF = `show=writtenoff&from=${B.day}&to=${B.day}`, NAMED = { ...ON, 'module.asset-number.name': 'Nr; "x"' };
const report = (name, query, more = {}) => both({ ...get(name, `/Reports?${query}`), fingerprint: REPORT_FINGERPRINT, ...more });
const file = (name, query, more = {}) => both({ ...get(name, `/Reports?${query}`), bytes: true, ...more });
const reports = [
    ...report('asset-pieces', 'tab=pieces&q=b+books'),
    ...report('asset-pieces-numbered', 'tab=pieces&q=b+books&numbered=true', { setting: NAMED }),
    ...report('asset-pieces-nothing', 'tab=pieces&q=nothing+at+all'),
    ...file('asset-pieces-csv', 'handler=ExportPiecesCsv&q=b+books'),
    ...file('asset-pieces-csv-numbered', 'handler=ExportPiecesCsv&q=b+books&numbered=true', { setting: NAMED }),
];
const written = [...report('asset-written-off', `tab=lost&${OFF}`), ...file('asset-written-off-csv', `handler=ExportLostCsv&${OFF}`)];

const reads = [
    get('asset-status', `/api/inventory/status/${B.read}?unit=${unit.read}`, '/api/inventory/status/{id:int}'),
    get('asset-status-none', `/api/inventory/status/${B.read}?unit=${unit.twin}`, '/api/inventory/status/{id:int}'),
    get('asset-list', `/api/inventory/units/${B.read}`, '/api/inventory/units/{id:int}'),
    get('asset-search', '/api/inventory/search?q=b-held'),
    // The serial number of one piece and the additional number of another
    scan('asset-scan-both', 'b-READ'),
    scan('asset-scan', 'B-held'),
    scan('asset-scan-removed', 'B-REMOVED'),
];

export default [
    ...reads,
    ...reads.map(off),
    ...reports,
    ...written,
    ...written.map(off),
    { ...off(get('asset-pieces-csv', '/Reports?handler=ExportPiecesCsv')), statusOnly: true },
    enter('asset-set', unit.set, ' B-new '),
    enter('asset-change', unit.change, 'B-changed'),
    enter('asset-clear', unit.clear, '', { identity: 'admin' }),
    ...both(enter('asset-taken', unit.taker, 'b-held')),
    ...both(enter('asset-taken-gone', unit.taker, 'B-GONE')),
    // Only the serial number of that piece was removed: it gives the number up
    enter('asset-from-removed', unit.taker, 'B-FREE'),
    // Its serial number is entered again: the answer has the additional number the piece kept
    { name: 'asset-serial-back', path: '/api/inventory/units/add', json: { itemId: B.item, serialNumber: 'S-back' }, identity: 'manager', setting: ON },
    ...both(enter('asset-too-long', unit.set, 'B'.repeat(101))),
    ...both(enter('asset-semicolon', unit.set, 'B;1')),
    ...both(enter('asset-unprintable', unit.set, 'B\u200b1')),
    ...both(enter('asset-missing-piece', 999, 'B-1')),
    ...both(off(enter('asset-set', unit.set, 'B-2'))),
];
