// The contracts of the clients (#461) on a database of this release, for the services*.test.ts: two clients, entries booked as alex, what is stored,
// and records and kits that name an entry, written by SQL.
import type { TestContext } from 'node:test';
import type { ClientService } from '../src/stock/service-read.ts';
import { addService, changeService, deleteService, type ServiceInput } from '../src/stock/services.ts';
import { rows, setting, sql } from './step7-helpers.ts';
import { pieces } from './unit-helpers.ts';

export const input = (more: Partial<ServiceInput> = {}): ServiceInput => ({ name: 'Maintenance', number: null, startsOn: null, endsOn: null, notes: null, ...more });

export function withServices(t: TestContext) {
    const s = pieces(t);
    s.client(4, 'C-4', 'Ada', 'Miller');
    s.client(5, null, 'Bea', null);
    setting(s.file, 'module.services.enabled', 'true');
    return {
        ...s,
        /** An entry of Ada Miller, or of another client. */
        entry: (more: Partial<ServiceInput> = {}, clientId: number | null = 4, requestId: string | null = null): Promise<ClientService> =>
            s.book((c) => addService(c, requestId, { clientId, ...input(more) })),
        change: (id: number, more: Partial<ServiceInput> = {}): Promise<ClientService> => s.book((c) => changeService(c, id, input(more))),
        remove: (id: number): Promise<void> => s.book((c) => deleteService(c, id)),
        stored: (): unknown[][] => rows(s.file, 'SELECT Id, ClientId, Name, Number, StartsOn, EndsOn, Notes FROM ClientServices ORDER BY Id').map((r) => Object.values(r).map((v) => (typeof v === 'bigint' ? Number(v) : v))),
        link: (table: 'CheckoutRecords' | 'KitCheckouts', id: number, service: number): void => sql(s.file, `UPDATE ${table} SET ServiceId = ? WHERE Id = ?`, service, id),
        /** Refused with this text, and nothing is written, no entry and no request either. */
        refused: async (booking: () => Promise<unknown>, text: string): Promise<void> => {
            const all = (): string => JSON.stringify(['ClientServices', 'ScanRequests'].map((table) => rows(s.file, `SELECT * FROM ${table}`)));
            const before = all();
            await s.refuses(booking, text);
            if (all() !== before) throw new Error(`${text} It has written: ${all()}`);
        },
    };
}
export type Services = ReturnType<typeof withServices>;
