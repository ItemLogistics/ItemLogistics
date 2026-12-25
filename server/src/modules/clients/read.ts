// The reads of the clients (#65 step 10b), answered as the .NET handlers answered them (Program.cs and ClientRepository
// before 10b), for any signed-in visitor:
//   GET /api/clients/search?q=   the clients whose name, phone or number holds the text, ignoring case for every letter
//                                (compared here, because SQLite ignores it only for A to Z), by last, then first name; a
//                                blank q finds nobody
//   GET /api/clients/{id:int}    one client; no such client: 404 without a body
//   GET /api/clients/{id:int}/machines   {client, lent}: the machines of the client (#11), and the numbered pieces of the inventory
//                                that are out to the client with parts inside, each with these (stock/machine-status.ts); no
//                                such client: 404 without a body
import type { Hono } from 'hono';
import { all, type Db } from '../../db/sqlite.ts';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { queryValue } from '../../lib/aspnet-query.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank, trimNet, upperOrdinal } from '../../lib/dotnet-case.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { clientById, clientRow, type ClientRow } from '../../stock/borrower.ts';
import { clientMachinesStatus } from '../../stock/machine-status.ts';

/** The clients a text finds; equal names in the order SQLite gives them. */
export function searchClients(db: Db, query: string): ClientRow[] {
    // Folded once, and a value shorter than the text cannot hold it (folding keeps the length): a long text costs little
    const text = upperOrdinal(trimNet(query));
    return all(db, 'SELECT * FROM "Clients" AS "c" ORDER BY "c"."LastName", "c"."FirstName"').map(clientRow)
        .filter((c) => [c.displayName, c.phone, c.number].some((value) => value !== null && value.length >= text.length && upperOrdinal(value).includes(text)));
}

/** ClientDto, its member order. */
export const clientJson = (c: ClientRow): Json => ({
    id: c.id, firstName: c.firstName, lastName: c.lastName, phone: c.phone, email: c.email, dateOfBirth: c.dateOfBirth, address: c.address,
    notes: c.notes, createdAt: apiDate(c.createdAt), updatedAt: apiDate(c.updatedAt), displayName: c.displayName, number: c.number,
});

export function registerClientReadRoutes(app: Hono, db: DbAccess | null): void {
    app.get('/api/clients/search', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const q = queryValue(c.req.url, 'q') ?? null;
        return ok(c, isBlank(q) ? [] : db!.read((d) => searchClients(d, q!)).map((f) => ({
            id: f.id, displayName: f.displayName, firstName: f.firstName, lastName: f.lastName, phone: f.phone, number: f.number,
        })));
    });

    app.get('/api/clients/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        const client = id === null ? null : db!.read((d) => clientById(d, id));
        return client === null ? empty(c, 404) : ok(c, clientJson(client));
    });

    app.get('/api/clients/:id/machines', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        const machines = id === null ? null : await db!.readPaged(async (d) => (clientById(d, id) === null ? null : clientMachinesStatus(d, id)));
        return machines === null ? empty(c, 404) : ok(c, machines);
    });
}
