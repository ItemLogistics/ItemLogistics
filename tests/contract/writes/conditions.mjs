// Phase B, the condition of a piece with a serial number (#455). The seed has none, as a new installation, so every other record of the
// contract test shows the app without it; the rows of lib/condition-fixtures.mjs, among them the conditions, are there for this area only.
// First what is read about pieces with and without one, then one is set, changed and cleared, and the list in the settings is changed.
// A refusal writes nothing, so it is sent in both languages.
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { C, setUpConditions } from '../lib/condition-fixtures.mjs';

const { unit, condition } = C, de = { lang: 'de' };
const both = c => [c, { ...c, name: `${c.name}-de`, ...de }];
const get = (name, path, route) => ({ name, method: 'GET', path, identity: 'viewer', ...(route === undefined ? {} : { route }) });
const set = (name, id, conditionId, more = {}) => ({ name, path: '/api/inventory/units/condition', json: { id, conditionId }, identity: 'staff', ...more });
const post = (name, handler, form, more = {}) => ({ name, path: `/Settings?handler=${handler}`, form, owner: '/Settings', identity: 'manager', ...more });
const page = (name, path, fingerprint, more = {}) => both({ ...get(name, path), fingerprint, ...more });
const file = (name, query) => both({ ...get(name, `/Reports?${query}`), bytes: true });
const status = (name, piece) => get(name, `/api/inventory/status/${C.read}?unit=${piece}`, '/api/inventory/status/{id:int}');

// Review (#462), while its module is on: what is in check, and a decision about it. seen: what the page showed
const REVIEW = { 'module.scan-views.enabled': 'true' }, IN_CHECK = { result: 'ok', recordId: C.inCheck, quantity: 1, removeCondition: false, conditionId: null, locationId: null, notes: null, seenConditionId: condition.broken, seenPlaceId: C.shelf + 1, seenNotes: null };
const review = (name, json, more = {}) => ({ name, path: '/api/scan/review', json: { ...IN_CHECK, requestId: `contract-w-${name}`, ...json }, identity: 'staff', setting: REVIEW, ...more });
const waiting = (name, query = '') => ({ ...get(name, `/api/scan/waiting${query}`), identity: 'staff', setting: REVIEW });

const OFF = `show=writtenoff&from=${C.day}&to=${C.day}`, PIECES = 'q=c+read';

export const setUp = setUpConditions;

export default [
    // The card of a piece with one, without one, and of a removed one; the list of the pieces, the search and the scan
    status('condition-status', unit.out),
    status('condition-status-none', unit.shelf),
    status('condition-status-removed', unit.off),
    get('condition-list', `/api/inventory/units/${C.read}`, '/api/inventory/units/{id:int}'),
    get('condition-search', '/api/inventory/search?q=c-check'),
    get('condition-scan', '/api/scan?code=C-check'),
    get('condition-scan-shelf', `/api/scan?code=LOC${C.shelf}`),
    get('condition-scan-check-place', `/api/scan?code=LOC${C.shelf + 1}`),
    // The name of a condition finds nothing
    get('condition-search-name', '/api/inventory/search?q=c+broken'),

    ...page('condition-settings', '/Settings?tab=conditions', true, { identity: 'manager' }),
    ...page('condition-settings-locations', '/Settings?tab=locations', true, { identity: 'manager' }),
    ...page('condition-pieces', `/Reports?tab=pieces&${PIECES}`, REPORT_FINGERPRINT),
    ...page('condition-pieces-any', `/Reports?tab=pieces&${PIECES}&condition=any`, REPORT_FINGERPRINT),
    ...page('condition-pieces-one', `/Reports?tab=pieces&${PIECES}&condition=${condition.demo}`, REPORT_FINGERPRINT),
    ...page('condition-written-off', `/Reports?tab=lost&${OFF}`, REPORT_FINGERPRINT),
    ...file('condition-pieces-csv', `handler=ExportPiecesCsv&${PIECES}`),
    ...file('condition-pieces-csv-none', `handler=ExportPiecesCsv&${PIECES}&condition=none`),
    ...file('condition-written-off-csv', `handler=ExportLostCsv&${OFF}`),

    waiting('review-waiting'), waiting('review-waiting-item', `?item=${C.read}`), waiting('review-waiting-none', `?item=${C.write}`),
    ...both(review('review-seen', { seenConditionId: null })),
    ...both(review('review-nothing', { result: 'bad' })),
    ...both(review('review-gone', { recordId: F.missing })),
    review('review-bad', { result: 'bad', conditionId: condition.demo, notes: 'Fan is loud' }),
    review('review-ok', { removeCondition: true, seenConditionId: condition.demo, seenNotes: 'Fan is loud' }, { after: 'review-bad' }),

    set('condition-set', unit.set, condition.broken),
    // With somebody at the time
    set('condition-set-out', unit.away, condition.demo, { identity: 'manager' }),
    set('condition-change', unit.change, condition.demo, { identity: 'admin' }),
    set('condition-clear', unit.clear, null),
    // The one it has: nothing is written
    set('condition-same', unit.same, condition.broken),
    ...both(set('condition-unknown', unit.set, F.missing)),
    ...both(set('condition-removed-piece', unit.removed, condition.demo)),
    ...both(set('condition-missing-piece', F.missing, condition.demo)),

    post('condition-add-en', 'AddCondition', { name: ' C new en ' }),
    post('condition-add-de', 'AddCondition', { name: 'C new de' }, de),
    ...both(post('condition-add-taken', 'AddCondition', { name: 'c BROKEN' })),
    // As long as a name in an index can be (INDEXED_MAX in server/src/lib/text-length.ts), and one more
    ...both(post('condition-add-long', 'AddCondition', { name: 'x'.repeat(601) })),
    post('condition-edit-en', 'EditCondition', { conditionId: String(condition.edit), name: 'C edited en' }),
    post('condition-edit-de', 'EditCondition', { conditionId: String(condition.editDe), name: 'C edited de' }, de),
    ...both(post('condition-edit-taken', 'EditCondition', { conditionId: String(condition.edit), name: 'C broken' })),
    // The standard location: any that is there, or none; a form without the field leaves it as it is (condition-edit)
    post('condition-add-place', 'AddCondition', { name: 'C placed', location: String(C.shelf + 1) }),
    ...both(post('condition-add-place-gone', 'AddCondition', { name: 'C nowhere', location: String(F.missing) })),
    post('condition-edit-place', 'EditCondition', { conditionId: String(condition.edit), name: 'C edited en', location: String(C.shelf) }),
    post('condition-edit-place-none', 'EditCondition', { conditionId: String(condition.edit), name: 'C edited en', location: '' }),
    ...both(post('condition-edit-place-gone', 'EditCondition', { conditionId: String(condition.edit), name: 'C edited en', location: String(F.missing) })),
    // The colour: one of the list, or that of the name; a form without the field leaves it as it is (condition-edit)
    post('condition-add-color', 'AddCondition', { name: 'C yellow', color: '#ffc107' }),
    ...both(post('condition-add-color-unknown', 'AddCondition', { name: 'C nowhere', color: '#123456' })),
    post('condition-edit-color', 'EditCondition', { conditionId: String(condition.edit), name: 'C edited en', color: '#198754' }),
    post('condition-edit-color-none', 'EditCondition', { conditionId: String(condition.edit), name: 'C edited en', color: '' }),
    ...both(post('condition-edit-color-unknown', 'EditCondition', { conditionId: String(condition.edit), name: 'C edited en', color: 'red' })),
    // A location that is the standard one: deleted only by a form that knows how many conditions have it, and put into another one
    ...both(post('condition-place-delete-changed', 'DeleteLocation', { id: String(C.shelf + 2), items: '0' })),
    post('condition-place-delete', 'DeleteLocation', { id: String(C.shelf + 2), items: '0', conditions: '1' }),
    post('condition-place-merge', 'RenameLocation', { id: String(C.shelf + 3), name: 'C shelf', mergeInto: String(C.shelf) }),
    // Its piece stays, without a condition
    post('condition-delete-en', 'DeleteCondition', { conditionId: String(condition.remove) }),
    post('condition-delete-de', 'DeleteCondition', { conditionId: String(condition.removeDe) }, de),
];
