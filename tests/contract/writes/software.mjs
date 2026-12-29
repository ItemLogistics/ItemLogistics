// Phase B, the software and the licences (#459). The module is off in the seed, as in a new installation, and the seed has none, so every other record of the
// contract test shows the app without them; the rows of lib/software-fixtures.mjs are there for this area only, and the module is on for each request
// (`setting`), but for those that say so. First what is read, then the key, which one route alone gives out, then each change and what it refuses. A refusal
// writes nothing, so it is sent in both languages.
import { FIXTURES as F, SEED_TIME } from '../lib/fixtures.mjs';
import { S, setUpSoftware } from '../lib/software-fixtures.mjs';

const ON = { 'module.software.enabled': 'true' }, READ = `${SEED_TIME.replace(' ', 'T')}.000Z`;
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

export const setUp = setUpSoftware;

const reads = [
    ...['licence', 'plain', 'system', 'ended', 'twice', 'full'].map(name => one(name, S[name])),
    one('licence-manager', S.licence, { identity: 'manager' }), one('twice-de', S.twice, { lang: 'de' }), one('missing', F.missing),
];

export default [
    ...reads,
    ...reads.map(off),
    ...page('software-page', '/Software'), ...page('software-page-manager', `/Software?open=${S.licence}&add=licence`, { identity: 'manager' }), ...page('software-page-expired', '/Software?show=expired'),
    ...page('software-page-licences', '/Software?show=all&kind=licence&q=s', { identity: 'admin' }), ...page('software-page-none', '/Software?q=nothing', { identity: 'staff' }),
    off(get('software-page', '/Software')),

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
];
