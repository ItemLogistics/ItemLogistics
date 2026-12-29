// Phase B, parts in a machine (#11): lists of scanned items (writes/scan.mjs) whose target is a machine, and parts that come out
// again, by the button on a card (writes/stock.mjs) and by a list. The rows are those of lib/machine-fixtures.mjs: an adapter is in
// the laptop. Then the machines of clients, and the number a machine did not have. A refusal and a question (409) write nothing, so
// they are sent in both languages. First what the reads say about the rows as they are seeded.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { M, setUpMachines, undoFrom } from '../lib/machine-fixtures.mjs';

const { item, unit, record, place } = M;
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const install = (name, rows, target) => ({ name, path: '/api/scan/move', identity: 'staff', json: { requestId: `contract-w-${name}`, rows, ...target } });
const piece = (name, more = {}) => ({ itemId: item[name], unitId: unit[name], ...more });
const laptop = { intoUnitId: unit.laptop }, theirs = { intoClientMachineId: M.clientMachine };

const book = (name, action, json, more = {}) => ({ name, path: `/api/inventory/${action}`, json, identity: 'staff', ...more });
const shelf = { locationId: 2 }, check = { locationId: place, check: true };

const machine = (name, action, json, more = {}) => ({ name, path: `/api/machines/${action}`, json, identity: 'staff', ...more });
const manager = { identity: 'manager' };
const get = (name, path, route) => ({ name, method: 'GET', path, identity: 'viewer', ...(route === undefined ? {} : { route }) });
const status = (name, id, more = '') => get(name, `/api/inventory/status/${id}${more}`, '/api/inventory/status/{id:int}');
const EAN = '4042448563446';

const askSwitch = (name, form, more = {}) => ({ name, path: '/Settings?handler=SaveModule', form: { key: 'machines', ...form }, owner: '/Settings', identity: 'admin', ...more });
const asked = { after: 'ask-on' };

export const setUp = setUpMachines;

export default [
    // One with a person and one in a machine; in a client's machine; in a machine that is lent, one of them lost there
    status('installed-status', item.several),
    status('installed-status-client-machine', item.staysAll),
    status('installed-status-lent', item.inLoaned),
    // A piece that is in a machine, and one with others in it
    status('installed-status-piece', item.adapter, `?unit=${unit.adapter}`),
    status('installed-status-filled', item.tower, `?unit=${unit.tower}`),
    get('installed-units', `/api/inventory/units/${item.adapter}`, '/api/inventory/units/{id:int}'),
    get('installed-units-filled', `/api/inventory/units/${item.tower}`, '/api/inventory/units/{id:int}'),
    get('installed-scan', '/api/scan?code=m-PC'),
    get('client-machine', `/api/machines/client/${M.clientMachine}`, '/api/machines/client/{id:int}'),
    get('client-machines', `/api/clients/${M.client}/machines`, '/api/clients/{id:int}/machines'),

    // The report of all that is installed, and of what a client has in its machines
    ...[['', ''], ['-client', `&client=${M.client}`]].flatMap(([name, query]) => ['de', 'en'].map(lang =>
        ({ ...get(`installed-report${name}-${lang}`, `/Reports?tab=checkout&show=Installed${query}`), lang, fingerprint: { maskTimes: true } }))),

    // From the shelf, by count and one piece, with a consumable that is used up
    install('install-list', [{ itemId: item.ram, quantity: 4 }, piece('disk'), { itemId: item.paste, quantity: 2 }], { ...laptop, jobNumber: 'J-901' }),
    install('install-client-machine', [{ itemId: item.ram }, { itemId: item.paste }], theirs),
    // The loan ends first; the part of another machine comes out of it first
    install('install-lent', [piece('lent')], laptop),
    install('install-moved', [piece('moved')], laptop),
    ...both(install('install-moved-again', [piece('moved')], laptop)).map(c => ({ ...c, after: 'install-moved' })),
    ...both(install('install-itself', [piece('laptop')], laptop)),
    ...both(install('install-circle', [{ itemId: item.ram }, piece('laptop')], { intoUnitId: unit.adapter })),
    ...both(install('install-ask', [{ itemId: item.several }], laptop)),
    install('install-chosen', [{ itemId: item.several, recordId: record.severalTower }], laptop),
    ...both(install('install-kit', [{ itemId: item.kit }], laptop)),
    ...both(install('install-into-lost', [{ itemId: item.ram }], { intoUnitId: unit.lost })),
    ...both(install('install-into-none', [{ itemId: item.ram }], { intoUnitId: 79999 })),
    ...both(install('install-two-targets', [{ itemId: item.ram }], { ...laptop, to: 'Ada Example' })),

    // The button takes out one record. Installing again is the way back, there is no other
    book('take-out', 'checkin', { recordId: record.button, notes: 'Spare' }),
    ...both(book('take-out-undo', 'checkin/undo', () => ({ recordId: record.undo, checkedInAt: undoFrom.at, notes: null }))),
    // Lists: two of four back to the shelf, onto a shelf, and into check
    install('take-out-part', [{ itemId: item.part, quantity: 2 }], {}),
    ...both(install('take-out-many', [{ itemId: item.out, quantity: 2 }], {})),
    install('take-out-shelf', [{ itemId: item.shelf }], shelf),
    // The pieces on the shelf, not the installed one
    install('take-out-none', [{ itemId: item.out, recordId: 0 }], shelf),
    install('take-out-check', [piece('check')], check),
    ...both(install('take-out-person', [piece('person')], { to: 'Ada Example' })),
    // A part that stays with a client comes out only when it is named
    install('take-out-stays', [{ itemId: item.stays }], shelf),
    ...both(install('take-out-stays-ask', [{ itemId: item.staysAll }], shelf)),
    install('take-out-stays-chosen', [{ itemId: item.staysAll, recordId: record.staysAll }], check),

    machine('client-machine-add', 'client/add', { clientId: M.client, name: ' New PC ', number: 'M-new' }),
    ...both(machine('client-machine-add-again', 'client/add', { clientId: M.client, name: 'New PC', number: 'm-PC' })),
    machine('client-machine-change', 'client/change', { id: M.changedMachine, clientId: F.client, name: 'Desk', number: 'M-desk-2' }, manager),
    ...both(machine('client-machine-delete-filled', 'client/delete', { id: M.clientMachine }, manager)),
    // The part it had once keeps the text
    machine('client-machine-delete', 'client/delete', { id: M.oldMachine }, manager),

    machine('machine-number', 'number', { itemId: item.shelved, number: 'M-shelved' }),
    ...both(machine('machine-number-product', 'number', { itemId: item.shelved, number: EAN })),
    // The only one is lent: the loan has the number now
    machine('machine-number-lent', 'number', { itemId: item.given, number: 'M-given' }),
    ...both(machine('machine-number-where', 'number', { itemId: item.where, number: 'M-where' })),
    // Of the two that are out one is split off
    machine('machine-number-chosen', 'number', { itemId: item.where, number: 'M-where', recordId: record.where }, { idTable: 'ItemUnits', after: 'machine-number-where' }),
    ...both(machine('machine-number-all', 'number', { itemId: item.numbered, number: 'M-more' })),

    // The switch that asks whether parts stay with a client or come back: the question, both answers and what the reads say then.
    // In the house nobody is asked
    askSwitch('ask-on', { ask: 'true' }),
    ...both(install('install-asked', [{ itemId: item.ram }], theirs)).map(c => ({ ...c, ...asked })),
    { ...install('install-comes-back', [{ itemId: item.ram }, { itemId: item.paste }], { ...theirs, comesBack: true }), ...asked },
    { ...install('install-stays-there', [{ itemId: item.ram }], { ...theirs, comesBack: false }), ...asked },
    { ...install('install-not-asked', [{ itemId: item.disk }], { ...laptop, comesBack: true }), ...asked },
    { ...status('expected-status', item.ram), after: 'install-stays-there' },
    { ...get('expected-client-machine', `/api/machines/client/${M.clientMachine}`, '/api/machines/client/{id:int}'), after: 'install-stays-there' },
    { ...get('expected-units', `/api/inventory/units/${item.loaned}`, '/api/inventory/units/{id:int}'), ...asked },
    ...['de', 'en'].map(lang => ({ ...get(`expected-report-${lang}`, '/Reports?tab=checkout&show=ExpectedBack'), lang, fingerprint: { maskTimes: true }, after: 'install-stays-there' })),
    askSwitch('ask-off', {}, { ...asked, lang: 'de', cleanup: true }),

    // Lists that name their view (#462). Back into check, but for the row that needs none
    install('view-in', [{ itemId: item.viewLoan, quantity: 2, recordId: record.viewLoan, toStock: true }, piece('viewPiece', { recordId: record.viewPiece })], { ...check, view: 'in' }),
    install('view-out', [{ itemId: item.viewLoan }], { to: 'Ada Example', view: 'out' }),
    install('view-install', [{ itemId: item.viewLoan }], { ...laptop, view: 'install' }),
    install('view-takeout', [{ itemId: item.inLoaned, recordId: record.inLoaned }], { ...check, view: 'takeout' }),
    // Nothing that is in check goes into a machine by it
    ...both(install('view-install-check', [{ itemId: item.viewCheck }], { ...laptop, view: 'install' })),
    ...both(install('view-in-check', [{ itemId: item.viewCheck, recordId: record.viewCheck }], { view: 'in' })),
    ...both(install('view-in-shelf', [{ itemId: item.viewLoan, recordId: record.viewLoan }], { ...shelf, view: 'in' })),
    ...both(install('view-in-no-check-place', [{ itemId: item.viewLoan, recordId: record.viewLoan }], { ...shelf, check: true, view: 'in' })),
    ...both(install('view-unknown', [{ itemId: item.viewLoan }], { to: 'Ada Example', view: 'other' })),
];
