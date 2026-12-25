// Machines that parts are installed in (#11): those of clients, which are not in the inventory, and the missing number of an own
// one. The rules are in stock/client-machines.ts and in stock/unit-edit.ts (numberMachine):
//   POST /api/machines/client/add      {clientId, name, number}       {id, name, number, client: {id, name}}
//   POST /api/machines/client/change   {id, clientId, name, number}   the same; Admin and Manager
//   POST /api/machines/client/delete   {id}                           200 without a body; Admin and Manager
//   POST /api/machines/number          {itemId, number, recordId, sameOnEvery}   {id, serialNumber}
// Staff may add a client's machine, as they may make a client, and may give a piece its number, as that never raises the quantity.
// stock/booking.ts has what every booking checks. A question about a number is 409 {"error": text, "ask": ...}, and nothing is
// written. The same request with every answer given so far goes on:
//   product   probably the number of the product                                 sameOnEvery: true
//   where     several pieces have no number, choices: the places it can be at,    recordId: that of a choice
//             each {recordId, holder, quantity}, in check with check: true; recordId 0: it is on no checkout
import type { Hono } from 'hono';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import type { Log } from '../../signin/store.ts';
import { addClientMachine, changeClientMachine, deleteClientMachine } from '../../stock/client-machines.ts';
import type { ClientMachine } from '../../stock/machines.ts';
import { numberMachine } from '../../stock/unit-edit.ts';
import { bookingRoutes, STAFF, WRITERS } from '../stock/booking.ts';
import type { Texts } from '../texts/catalog.ts';

const MACHINE = { clientId: 'int', name: 'string?', number: 'string?' } as const;
const NUMBER = { itemId: 'int', number: 'string?', recordId: 'int?', sameOnEvery: 'bool?' } as const;

const machineJson = ({ ref, name, number, client }: ClientMachine): Json => ({ id: ref.id, name, number, client: client === null ? null : { ...client } });

export function registerMachineRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/machines/client/add', STAFF, MACHINE, (change, input) => machineJson(addClientMachine(change, input)));
    route('/api/machines/client/change', WRITERS, { id: 'int', ...MACHINE }, (change, input) => machineJson(changeClientMachine(change, input.id, input)));
    route('/api/machines/client/delete', WRITERS, { id: 'int' }, (change, input) => deleteClientMachine(change, input.id));
    route('/api/machines/number', STAFF, NUMBER, (change, input) => numberMachine(change, input));
}
