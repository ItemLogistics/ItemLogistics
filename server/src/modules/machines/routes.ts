// Machines that parts are installed in (#11): those of clients, which are not in the inventory, and the missing number of an own
// one. The rules are in stock/client-machines.ts and in stock/unit-edit.ts (numberMachine):
//   POST /api/machines/client/add      {clientId, name, number}       {id, name, number, client: {id, name}}, with asks: true when parts that go in
//                                                                    now need comesBack (stock/move.ts)
//   POST /api/machines/client/change   {id, clientId, name, number}   the same; Admin and Manager
//   POST /api/machines/client/delete   {id}                           200 without a body; Admin and Manager
//   GET /api/machines/client/{id:int}                                every signed-in role: {id, name, number, client, inside}, what is
//                                                                    in it; no such machine: 404 without a body
//   POST /api/machines/number          {itemId, number, recordId, sameOnEvery}   {id, serialNumber}
// While the module is off, client/add and number are not there (routes/table.ts). Staff may add a client's machine, as they may make a client, and may give a piece its number, as that never raises the quantity.
// stock/booking.ts has what every booking checks. A question about a number is 409 {"error": text, "ask": ...}, and nothing is
// written. The same request with every answer given so far goes on:
//   product   probably the number of the product                                 sameOnEvery: true
//   where     several pieces have no number, choices: the places it can be at,    recordId: that of a choice
//             each {recordId, holder, quantity}, in check with check: true, a part that a client
//             gives back with comesBack: true; recordId 0: it is on no checkout
import type { Hono } from 'hono';
import { empty, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import type { Log } from '../../signin/store.ts';
import { addClientMachine, changeClientMachine, deleteClientMachine } from '../../stock/client-machines.ts';
import { clientMachineStatus, machineJson } from '../../stock/machine-status.ts';
import { numberMachine } from '../../stock/unit-edit.ts';
import { bookingRoutes, STAFF, WRITERS } from '../stock/booking.ts';
import type { Texts } from '../texts/catalog.ts';

const MACHINE = { clientId: 'int', name: 'string?', number: 'string?' } as const;
const NUMBER = { itemId: 'int', number: 'string?', recordId: 'int?', sameOnEvery: 'bool?' } as const;

export function registerMachineRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/machines/client/add', STAFF, MACHINE, (change, input) => machineJson(change.db, addClientMachine(change, input)));
    route('/api/machines/client/change', WRITERS, { id: 'int', ...MACHINE }, (change, input) => machineJson(change.db, changeClientMachine(change, input.id, input)));
    route('/api/machines/client/delete', WRITERS, { id: 'int' }, (change, input) => deleteClientMachine(change, input.id));
    route('/api/machines/number', STAFF, NUMBER, (change, input) => numberMachine(change, input));

    app.get('/api/machines/client/:id', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        const machine = id === null ? null : await db!.readPaged(async (d) => clientMachineStatus(d, id));
        return machine === null ? empty(c, 404) : ok(c, machine);
    });
}
