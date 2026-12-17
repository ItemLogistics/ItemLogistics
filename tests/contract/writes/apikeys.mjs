// Phase B, the API key management (/api/apikeys: create, enabled, rotate, delete), each on a key of its own
// (lib/write-fixtures.mjs), never the key the apikey identity uses. A new key is masked in the answer (<apikey>) and
// in the database (hash <hex>, prefix <prefix>); the hashes of the seeded keys stay. Before masking, checks records
// whether the stored hash is the hash of the key in the answer, and for the rotation whether the old hash is kept.
import { W } from '../lib/write-fixtures.mjs';

const { apiKey } = W;
const path = (id, action) => ({ path: `/api/apikeys/${id}/${action}`, route: `/api/apikeys/{id:int}/${action}` });

export default [
    { name: 'apikey-create', path: '/api/apikeys', json: { name: 'w-created' }, verify: 'apikey-new' },
    { name: 'apikey-disable', ...path(apiKey.disable, 'enabled'), json: { enabled: false } },
    { name: 'apikey-enable', ...path(apiKey.enable, 'enabled'), json: { enabled: true } },
    { name: 'apikey-rotate', ...path(apiKey.rotate, 'rotate'), json: { graceHours: 24 }, verify: 'apikey-rotated' },
    { name: 'apikey-delete', ...path(apiKey.remove, 'delete') },
];
