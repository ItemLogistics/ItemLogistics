// Phase B, the contracts of the clients (#461). The module is off in the seed, as in a new installation, and the seed has none, so every other record of
// the contract test shows the app without them; the rows of lib/service-fixtures.mjs are there for this area only, and the module is on for each request
// (`setting`), but for those that say so. First what is read, then each booking and what it refuses. A refusal writes nothing, so it is sent in both languages.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { S, setUpServices } from '../lib/service-fixtures.mjs';

const ON = { 'module.services.enabled': 'true' }, NAMED = { ...ON, 'module.services.name': 'S <i>Sub Services</i>' };
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const get = (name, path, more = {}) => ({ name, method: 'GET', path, identity: 'viewer', setting: ON, ...more });
const page = (name, path, more = {}) => both(get(name, path, { fingerprint: true, ...more }));
/** The same request while the module is off. */
const off = c => ({ ...c, name: `${c.name}-off`, setting: undefined });
const post = (name, action, json, more = {}) => ({ name, path: `/api/services/${action}`, json, identity: 'manager', setting: ON, idTable: 'ClientServices', ...more });
const refused = (name, action, json, more) => both(post(name, action, json, more));
const ofClient = (name, id) => get(name, `/api/clients/${id}/services`, { route: '/api/clients/{id:int}/services' });
const FIELDS = { name: ' S new ', number: ' S-9 ', startsOn: '2026-01-01', endsOn: '2099-06-30', notes: ' S note ' };

export const setUp = setUpServices;

const reads = [
    ...['read', 'forever', 'planned', 'ended'].map(name => get(`services-one-${name}`, `/api/services/${S[name]}`, { route: '/api/services/{id:int}' })),
    get('services-one-missing', `/api/services/${F.missing}`, { route: '/api/services/{id:int}' }),
    ofClient('services-client', F.client), ofClient('services-client-missing', F.missing),
];

export default [
    ...reads,
    ...reads.map(off),
    ...page('services-page', '/Services'), ...page('services-page-manager', `/Services?client=${F.client}&add=1`, { identity: 'manager' }), ...page('services-page-ended', '/Services?show=ended'),
    ...page('services-page-named', '/Services?show=all&q=s', { identity: 'admin', setting: NAMED }), ...page('services-page-none', '/Services?q=nothing', { identity: 'staff' }),
    off(get('services-page', '/Services')),
    // The window of a client gets a part more, and is as ever while the module is off
    ...page('services-clients', '/Clients', { identity: 'manager' }), ...page('services-clients', '/Clients', { identity: 'manager' }).map(off),

    post('service-add', 'add', { requestId: 'services-add', clientId: F.client, ...FIELDS }),
    // The same request once more: the same answer, and nothing is written
    post('service-add-again', 'add', { requestId: 'services-add', clientId: F.client, ...FIELDS }, { after: 'service-add' }),
    post('service-add-name', 'add', { clientId: F.client, name: 'S new' }, { identity: 'admin' }),
    ...refused('service-add-no-client', 'add', FIELDS),
    ...refused('service-add-client-gone', 'add', { ...FIELDS, clientId: F.missing }),
    ...refused('service-add-no-name', 'add', { ...FIELDS, clientId: F.client, name: ' ' }),
    ...refused('service-add-long-name', 'add', { ...FIELDS, clientId: F.client, name: 'S'.repeat(101) }),
    ...refused('service-add-long-number', 'add', { ...FIELDS, clientId: F.client, number: 'S'.repeat(51) }),
    ...refused('service-add-no-day', 'add', { ...FIELDS, clientId: F.client, startsOn: '2026-02-30' }),
    ...refused('service-add-end-first', 'add', { ...FIELDS, clientId: F.client, endsOn: '2025-12-31' }),
    post('service-add-staff', 'add', { ...FIELDS, clientId: F.client }, { identity: 'staff' }),

    post('service-change', 'change', { id: S.change, ...FIELDS }),
    post('service-change-same', 'change', { id: S.change, ...FIELDS }, { after: 'service-change' }),
    ...refused('service-change-end-first', 'change', { id: S.change, ...FIELDS, endsOn: '2025-12-31' }),
    ...refused('service-change-missing', 'change', { id: F.missing, ...FIELDS }),

    ...refused('service-delete-record', 'delete', { id: S.record }),
    ...refused('service-delete-kit', 'delete', { id: S.kit }),
    post('service-delete', 'delete', { id: S.remove }),
    ...refused('service-delete-again', 'delete', { id: S.remove }, { after: 'service-delete' }),
];
