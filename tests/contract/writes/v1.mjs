// Phase B, the Public API's stock changes with the seeded key (identity apikey, English only like all of /api/v1), and
// since #65 step 7c the bodies it refuses and the key states. The refusals by role and module are in
// cases/unsafe-admin.mjs.
//
// The key states are sent as anonymous with their own key header (headers, exactly as given: two X-Api-Key lines go as
// two lines), each with a key row of its own (lib/api-fixtures.mjs): the grace of a rotated key ends an hour after the
// seed or an hour before it. Each state is sent to the GET of an item (key-<state>) and to both stock POSTs
// (key-<state>-consume, key-<state>-restock, one each), and each of these runs again with the api module off (-off),
// on a key row of its own too. A key that works today consumes or restocks one on an item of its own, so the records
// show the key's name as the actor; the cases that are refused today are sent to K Target, which no case changes.
import { W } from '../lib/write-fixtures.mjs';
import { A } from '../lib/api-fixtures.mjs';

const { item } = W;
const v1 = (name, id, action, json, more = {}) => ({
    name, path: `/api/v1/consumables/${id}/${action}`, route: `/api/v1/consumables/{id:int}/${action}`, identity: 'apikey', json, ...more,
});
const raw = (name, id, text, type) => ({ ...v1(name, id, 'consume', undefined, { text, type }), json: undefined });

const STATES = {
    'key-bearer': name => ({ Authorization: `Bearer ${A.keyOf(name)}` }),
    'key-bearer-lower': name => ({ Authorization: `bearer ${A.keyOf(name)}` }),
    'key-bearer-blank': () => ({ Authorization: 'Bearer    ' }),
    'key-two-headers': name => [['X-Api-Key', A.keyOf(name)], ['X-Api-Key', A.keyOf(name)]],
    'key-spaces': name => ({ 'X-Api-Key': `  ${A.keyOf(name)}  ` }),
    'key-unknown': () => ({ 'X-Api-Key': A.unknownKey }),
    'key-disabled': name => ({ 'X-Api-Key': A.keyOf(name) }),
    'key-grace-inside': name => ({ 'X-Api-Key': A.keyOf(name) }),
    'key-grace-past': name => ({ 'X-Api-Key': A.keyOf(name) }),
};
const camel = state => state.slice(4).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
// keyCase(state, off, use): the GET (no use) or the stock POST ('Consume', 'Restock') of a key state
const keyCase = (state, off, use = '') => {
    const row = `${camel(state)}${use}`, action = use.toLowerCase();
    const sent = use
        ? { method: 'POST', path: `/api/v1/consumables/${(!off && A.item[`post:${row}`]) || A.item.keyTarget}/${action}`,
            route: `/api/v1/consumables/{id:int}/${action}`, json: { quantity: 1 } }
        : { method: 'GET', path: `/api/v1/consumables/${A.item.keyTarget}`, route: '/api/v1/consumables/{id:int}' };
    return {
        name: [state, action, off && 'off'].filter(Boolean).join('-'), ...sent, identity: 'anonymous',
        headers: STATES[state](`${row}${off ? 'Off' : ''}`), ...(off ? { moduleOff: 'api' } : {}),
    };
};

export default [
    v1('v1-consume', item.paint, 'consume', { quantity: 4, notes: ' Paint job ' }),
    v1('v1-restock', item.primer, 'restock', { quantity: 6 }),
    // More than there is: refused, nothing written
    v1('v1-consume-too-many', item.varnish, 'consume', { quantity: 999 }),
    // From 5 to 3 with a minimum of 4: the low stock notice and event
    v1('v1-consume-crossing', A.item.crossing, 'consume', { quantity: 2 }),
    // Odd bodies. No Content-Type, an empty body, null and a fraction are refused with 400 and write nothing; a
    // quantity sent as the text "4" is read as the number 4 by .NET and consumed (200, with the rows of a consume)
    raw('v1-consume-no-type', A.item.noType, '{"quantity":1}', null),
    raw('v1-consume-empty-body', A.item.emptyBody, ''),
    raw('v1-consume-null', A.item.nullBody, 'null'),
    v1('v1-consume-text-quantity', A.item.textQuantity, 'consume', { quantity: '4' }),
    v1('v1-consume-fraction', A.item.fraction, 'consume', { quantity: 1.5 }),
    ...Object.keys(STATES).flatMap(state => ['', 'Consume', 'Restock'].flatMap(use => [keyCase(state, false, use), keyCase(state, true, use)])),
];
