// Phase B, the software and the licences (#459). The module is off in the seed, as in a new installation, and the seed has none, so every other record of the
// contract test shows the app without them; the rows of lib/software-fixtures.mjs are there for this area only, and the module is on for each request
// (`setting`), but for those that say so. First what is read, then the key, which one route alone gives out, then each change and what it refuses, what is
// put on a device, moved to another version and taken off, and last what is done about an end or a check. A refusal writes nothing, so it is sent in both languages.
import { FIXTURES as F, SEED_TIME } from '../lib/fixtures.mjs';
import { S, setUpSoftware } from '../lib/software-fixtures.mjs';
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';

const ON = { 'module.software.enabled': 'true' }, READ = `${SEED_TIME.replace(' ', 'T')}.000Z`;
// The overview says the day of the run
const DAY = { maskTimes: true };
const REPORT = { fingerprint: REPORT_FINGERPRINT };
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const get = (name, path, more = {}) => ({ name, method: 'GET', path, identity: 'viewer', setting: ON, ...more });
const page = (name, path, more = {}) => both(get(name, path, { fingerprint: true, ...more }));
const one = (name, id, more) => get(`software-one-${name}`, `/api/software/${id}`, { route: '/api/software/{id:int}', ...more });
/** The same request while the module is off. */
const off = c => ({ ...c, name: `${c.name}-off`, setting: undefined });
const post = (name, action, json, more = {}) => ({ name, path: `/api/software/${action}`, json, identity: 'manager', setting: ON, idTable: 'SoftwareEntries', ...more });
const refused = (name, action, json, more) => both(post(name, action, json, more));
const key = (name, id, more) => ({ name, path: `/api/software/${id}/key`, route: '/api/software/{id:int}/key', identity: 'manager', setting: ON, ...more });

const LICENCE = { kind: 'licence', name: ' S new ', version: ' 2 ', seats: 5, key: ' S-KEY-9 ', endsOn: '2099-06-30', remindDays: 14, checkEvery: 1, checkUnit: 2, nextCheckOn: '2099-01-01', notes: ' S note ' };
const SOFTWARE = { kind: 'software', name: 'S new', version: '2', endsOn: '2099-06-30' };
/** An add, whose requestId is the name of its case. */
const add = (name, json, more) => post(name, 'add', { requestId: name, ...json }, more);
const notAdded = (name, json) => refused(name, 'add', { requestId: name, ...json });
const change = (name, id, json, more) => post(name, 'change', { requestId: name, id, updatedAt: READ, removeKey: false, ...json }, more);
const notChanged = (name, id, json) => both(change(name, id, json));
const CHANGE = { name: 'S change', seats: 3 };

/** What Staff may do: which device a scan or words stand for, and what is on it. */
const device = (name, action, json, more) => post(name, action, json, { identity: 'staff', ...more });
const put = (name, unit, what, more) => device(name, 'put', { requestId: name, unitId: S.unit[unit] ?? unit, ...what }, more);
const move = (name, id, json, more) => device(name, 'version', { requestId: name, softwareId: id, from: 'S system 13', version: '14', units: [{ unitId: S.unit.one }], ...json }, more);
const take = (name, unit, id, more) => device(name, 'take', { unitId: S.unit[unit], softwareId: id }, more);
/** A later end, whose requestId is the name of its case, and no more reminder of this one. */
const RENEWED = { endsOnBefore: '2099-12-31', endsOn: '2100-12-31' };
const renew = (name, id, json, more) => post(name, 'renew', { requestId: name, id, ...json }, more);
const quiet = (name, id, endsOn, more) => post(name, 'quiet', { id, endsOn }, more);
const find = (name, softwareId, text, isTyped = false) => device(name, 'find', { softwareId, text, isTyped });

export const setUp = setUpSoftware;

const reads = [
    ...['licence', 'plain', 'system', 'ended', 'twice', 'full'].map(name => one(name, S[name])),
    one('licence-manager', S.licence, { identity: 'manager' }), one('twice-de', S.twice, { lang: 'de' }), one('missing', F.missing),
    // What is on a piece, in the answers about it and about its item
    get('software-piece', `/api/inventory/status/${S.item}?unit=${S.unit.one}`, { route: '/api/inventory/status/{id:int}' }), get('software-pieces', `/api/inventory/units/${S.item}`, { route: '/api/inventory/units/{id:int}' }),
    get('software-piece-none', `/api/inventory/status/${S.item + 1}?unit=${S.unit.cable}`, { route: '/api/inventory/status/{id:int}' }),
    get('software-choices', '/api/software/choices', { identity: 'staff' }), get('software-choices-de', '/api/software/choices', { identity: 'staff', lang: 'de' }), get('software-choices-viewer', '/api/software/choices'),
];

export default [
    ...reads,
    ...reads.map(off),
    ...page('software-page', '/Software'), ...page('software-page-manager', `/Software?open=${S.licence}&add=licence`, { identity: 'manager' }), ...page('software-page-expired', '/Software?show=expired'),
    ...page('software-page-licences', '/Software?show=all&kind=licence&q=s', { identity: 'admin' }), ...page('software-page-none', '/Software?q=nothing', { identity: 'staff' }),
    ...page('software-page-free', '/Software?show=free'), ...page('software-page-noend', '/Software?show=noend'), ...page('software-page-unused', '/Software?show=unused'), ...page('software-page-due', '/Software?show=due'),
    off(get('software-page', '/Software')),
    // The report and its file, for the readers of the reports
    ...page('software-report', '/Reports?tab=software', REPORT), ...page('software-report-all', '/Reports?tab=software&show=all&kind=licence&q=s', { ...REPORT, setting: { ...ON, 'module.asset-number.enabled': 'true' } }),
    ...page('software-report-none', '/Reports?tab=software&q=nothing', REPORT), get('software-report-staff', '/Reports?tab=software', { identity: 'staff' }),
    ...both(get('software-csv', '/Reports?handler=ExportSoftwareCsv&show=all', { bytes: true })), get('software-csv-due', '/Reports?handler=ExportSoftwareCsv&show=due', { bytes: true }),
    { ...off(get('software-csv', '/Reports?handler=ExportSoftwareCsv')), statusOnly: true },
    // The switches of its messages
    ...page('software-notify', '/Settings?tab=notifications', { identity: 'admin' }), get('software-notify-mail', '/api/mail/notify', { identity: 'admin', setting: { ...ON, 'module.email.enabled': 'true' } }),
    // The tick at a category
    ...page('software-categories', '/Settings?tab=categories', { identity: 'manager' }),

    key('software-key', S.licence), key('software-key-none', S.plain), key('software-key-missing', F.missing),
    key('software-key-staff', S.licence, { identity: 'staff' }), key('software-key-viewer', S.licence, { identity: 'viewer' }), off(key('software-key', S.licence)),

    add('software-add-licence', LICENCE),
    // The same request once more: the same answer, and nothing is written
    post('software-add-again', 'add', { requestId: 'software-add-licence', ...LICENCE }, { after: 'software-add-licence' }),
    add('software-add-software', SOFTWARE, { identity: 'admin' }), add('software-add-name', { kind: 'software', name: 'S name' }),
    ...refused('software-add-no-request', 'add', LICENCE), ...notAdded('software-add-no-kind', { name: 'S new' }), ...notAdded('software-add-no-name', { ...LICENCE, name: ' ' }),
    ...notAdded('software-add-long-name', { ...LICENCE, name: 'S'.repeat(101) }), ...notAdded('software-add-long-version', { ...LICENCE, version: 'S'.repeat(51) }), ...notAdded('software-add-unprintable', { ...LICENCE, name: 'S\u0007' }),
    ...notAdded('software-add-no-seats', { ...LICENCE, seats: null }), ...notAdded('software-add-many-seats', { ...LICENCE, seats: 100_001 }),
    ...notAdded('software-add-long-key', { ...LICENCE, key: 'S'.repeat(4_001) }), ...notAdded('software-add-odd-key', { ...LICENCE, key: 'S\u001dX' }), ...notAdded('software-add-long-notes', { ...LICENCE, notes: 'S'.repeat(2_001) }),
    ...notAdded('software-add-no-day', { ...LICENCE, endsOn: '2026-02-30' }), ...notAdded('software-add-remind', { ...LICENCE, remindDays: 731 }),
    ...notAdded('software-add-every', { ...LICENCE, checkEvery: 0 }), ...notAdded('software-add-no-unit', { ...LICENCE, checkUnit: null }),
    // Software has neither seats nor a key, and its name is there once
    ...notAdded('software-add-software-seats', { ...SOFTWARE, name: 'S other', seats: 1 }), ...notAdded('software-add-software-key', { ...SOFTWARE, name: 'S other', key: 'S-KEY-9' }), ...notAdded('software-add-taken', { kind: 'software', name: ' s SYSTEM  13' }),
    add('software-add-staff', LICENCE, { identity: 'staff' }), off(add('software-add', LICENCE)),

    // Without a key in the body the one that is there stays
    change('software-change', S.change, { ...CHANGE, version: '2', seats: 4, endsOn: '2099-06-30', remindDays: 0, checkEvery: 6, checkUnit: 1, nextCheckOn: '2099-01-01', notes: 'S note' }),
    post('software-change-again', 'change', { requestId: 'software-change', id: S.change, updatedAt: READ, removeKey: false, name: 'S change' }, { after: 'software-change' }),
    ...refused('software-change-old', 'change', { requestId: 'software-change-old', id: S.change, updatedAt: READ, removeKey: false, ...CHANGE }, { after: 'software-change' }),
    change('software-change-same', S.unkey, { name: 'S unkey', seats: 3 }), change('software-change-key', S.unkey, { name: 'S unkey', seats: 3, key: 'S-KEY-8' }, { after: 'software-change-same' }),
    change('software-change-no-key', S.remove, { name: 'S remove', seats: 1, removeKey: true, notes: 'S gone' }), change('software-change-software', S.rename, { name: 'S renamed' }, { identity: 'admin' }),
    ...notChanged('software-change-both-keys', S.licence, { name: 'S x', seats: 10, key: 'S-KEY-8', removeKey: true }), ...notChanged('software-change-seats', S.full, { name: 'S full', seats: 1 }),
    ...notChanged('software-change-taken', S.system, { name: 'S SYSTEM', version: '9' }), ...notChanged('software-change-missing', F.missing, CHANGE),
    change('software-change-staff', S.full, { name: 'S full', seats: 2 }, { identity: 'staff' }), off(change('software-change', S.full, { name: 'S full', seats: 2 })),

    // On a device it stays; off a removed one it goes too
    ...refused('software-delete-used', 'delete', { id: S.licence }), ...refused('software-delete-used-more', 'delete', { id: S.full }),
    post('software-delete', 'delete', { id: S.remove }), ...refused('software-delete-again', 'delete', { id: S.remove }, { after: 'software-delete' }),
    post('software-delete-staff', 'delete', { id: S.plain }, { identity: 'staff' }), off(post('software-delete', 'delete', { id: S.plain })),

    find('software-find-one', S.plain, 's-three'), find('software-find-words', S.plain, 'S laptop', true), ...both(find('software-find-nobody', S.plain, 'S laptop')),
    ...both(find('software-find-no-tick', S.plain, 'S-cable')), ...both(find('software-find-no-seat', S.full, 'S-three')), ...both(find('software-find-missing', F.missing, 'S-one')),
    device('software-find-viewer', 'find', { softwareId: S.plain, text: 'S-one', isTyped: false }, { identity: 'viewer' }),

    put('software-put-licence', 'two', { softwareId: S.twice }),
    device('software-put-again', 'put', { requestId: 'software-put-licence', unitId: S.unit.two, softwareId: S.twice }, { after: 'software-put-licence' }),
    put('software-put-new', 'three', { name: ' S nginx ', version: ' 1.27 ' }), put('software-put-name', 'three', { name: 's SYSTEM', version: '13' }), put('software-put-there', 'one', { softwareId: S.licence }),
    ...both(put('software-put-no-seat', 'three', { softwareId: S.full })), ...both(put('software-put-no-tick', 'cable', { softwareId: S.plain })), ...both(put('software-put-removed', 'removed', { softwareId: S.plain })),
    ...both(put('software-put-missing', 'one', { softwareId: F.missing })), ...both(put('software-put-both', 'one', { softwareId: S.plain, name: 'S x' })), ...both(put('software-put-no-name', 'one', { name: ' ', version: '1' })),
    ...both(device('software-put-no-request', 'put', { unitId: S.unit.one, softwareId: S.plain })),
    put('software-put-viewer', 'one', { softwareId: S.plain }, { identity: 'viewer' }), off(put('software-put', 'one', { softwareId: S.plain })),

    move('software-version', S.system),
    device('software-version-again', 'version', { requestId: 'software-version', softwareId: S.system, from: 'S system 13', version: '14', units: [{ unitId: S.unit.one }] }, { after: 'software-version' }),
    // To one that is there, and the last device of the old one
    move('software-version-there', S.system, { version: '9', units: [{ unitId: S.unit.two }, { unitId: S.unit.three }] }, { after: 'software-put-name' }),
    ...both(move('software-version-same', S.late, { from: 'S late 9', version: ' 9 ', units: [{ unitId: S.unit.three }] })), ...both(move('software-version-old', S.late, { units: [{ unitId: S.unit.three }] })),
    ...both(move('software-version-not-on', S.late, { from: 'S late 9', version: '10' })), ...both(move('software-version-none', S.late, { from: 'S late 9', version: ' ', units: [{ unitId: S.unit.three }] })),
    ...both(move('software-version-no-units', S.late, { from: 'S late 9', units: [] })), ...both(move('software-version-licence', S.full, { from: 'S full' })), ...both(move('software-version-missing', F.missing)),
    move('software-version-viewer', S.late, { from: 'S late 9', units: [{ unitId: S.unit.three }] }, { identity: 'viewer' }), off(move('software-version', S.late, { from: 'S late 9', units: [{ unitId: S.unit.three }] })),

    take('software-take', 'one', S.licence), take('software-take-again', 'one', S.licence, { after: 'software-take' }), take('software-take-viewer', 'one', S.full, { identity: 'viewer' }), off(take('software-take', 'one', S.full)),

    // What has expired and is still on a device, on the overview
    ...page('software-overview', '/', { fingerprint: DAY }), ...page('software-overview-chip', '/?todo=software', { fingerprint: DAY, identity: 'staff', setting: { ...ON, 'module.orders.enabled': 'true' } }), off(get('software-overview', '/', { fingerprint: DAY })),

    // Once for the day the page showed: with another one it is a success that writes nothing
    device('software-checked', 'checked', { id: S.licence, dueOn: '2099-01-31' }), device('software-checked-again', 'checked', { id: S.licence, dueOn: '2099-01-31' }, { after: 'software-checked' }),
    device('software-checked-old', 'checked', { id: S.licence, dueOn: '2098-12-31' }), device('software-checked-none', 'checked', { id: S.plain, dueOn: null }),
    ...refused('software-checked-missing', 'checked', { id: F.missing, dueOn: '2099-01-31' }), ...refused('software-checked-no-id', 'checked', { dueOn: '2099-01-31' }),
    device('software-checked-viewer', 'checked', { id: S.licence, dueOn: '2099-01-31' }, { identity: 'viewer' }), off(device('software-checked', 'checked', { id: S.licence, dueOn: '2099-01-31' })),

    renew('software-renew', S.licence, RENEWED), renew('software-renew-key', S.licence, { endsOnBefore: '2100-12-31', endsOn: '2101-12-31', key: ' S-KEY-7 ', seats: 12 }, { after: 'software-renew' }), renew('software-renew-software', S.late, { endsOnBefore: '2025-12-31', endsOn: '2100-12-31' }, { identity: 'admin' }),
    post('software-renew-again', 'renew', { requestId: 'software-renew', id: S.licence, ...RENEWED }, { after: 'software-renew-key' }),
    ...both(renew('software-renew-old', S.licence, RENEWED, { after: 'software-renew-key' })), ...both(renew('software-renew-same', S.licence, { endsOnBefore: '2101-12-31', endsOn: '2101-12-31' }, { after: 'software-renew-key' })), ...both(renew('software-renew-earlier', S.licence, { endsOnBefore: '2101-12-31', endsOn: '2099-01-01' }, { after: 'software-renew-key' })),
    ...both(renew('software-renew-no-day', S.licence, { ...RENEWED, endsOn: '2100-02-29' })), ...both(renew('software-renew-no-end', S.plain, RENEWED)), ...both(renew('software-renew-missing', F.missing, RENEWED)),
    ...both(renew('software-renew-many-seats', S.licence, { ...RENEWED, seats: 100_001 })), ...both(renew('software-renew-software-key', S.late, { endsOnBefore: '2025-12-31', endsOn: '2100-12-31', key: 'S-KEY-7' })), ...refused('software-renew-no-request', 'renew', { id: S.licence, ...RENEWED }),
    renew('software-renew-staff', S.licence, RENEWED, { identity: 'staff' }), off(renew('software-renew', S.licence, RENEWED)),

    // For this end only: none for another one, and none after a renewal
    quiet('software-quiet', S.licence, '2101-12-31', { after: 'software-renew-key' }), quiet('software-quiet-old', S.licence, '2099-12-31', { after: 'software-quiet' }), quiet('software-quiet-back', S.licence, null, { after: 'software-quiet-old' }),
    quiet('software-quiet-twice', S.twice, '2099-06-30'), renew('software-quiet-renew', S.twice, { endsOnBefore: '2099-06-30', endsOn: '2100-06-30' }, { after: 'software-quiet-twice' }),
    ...both(quiet('software-quiet-missing', F.missing, '2099-12-31')), quiet('software-quiet-staff', S.licence, '2101-12-31', { identity: 'staff' }), off(quiet('software-quiet', S.licence, '2101-12-31')),
];
