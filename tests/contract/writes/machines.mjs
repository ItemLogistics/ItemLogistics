// Phase B, parts in a machine (#11): lists of scanned items (writes/scan.mjs) whose target is a machine. The rows are those of
// lib/machine-fixtures.mjs: an adapter is in the laptop. A refusal writes nothing, so it is sent in both languages.
import { M, setUpMachines } from '../lib/machine-fixtures.mjs';

const { item, unit, record } = M;
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const install = (name, rows, target) => ({ name, path: '/api/scan/move', identity: 'staff', json: { requestId: `contract-w-${name}`, rows, ...target } });
const piece = (name, more = {}) => ({ itemId: item[name], unitId: unit[name], ...more });
const laptop = { intoUnitId: unit.laptop }, theirs = { intoClientMachineId: M.clientMachine };

export const setUp = setUpMachines;

export default [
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
];
