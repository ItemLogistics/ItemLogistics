// The frozen database of 1.0.0 in PostgreSQL, for the tests of a migration on it (asset-number-cases.ts, condition-cases.ts, order-cases.ts, seal-cases.ts, service-cases.ts, software-cases.ts).
import type { TestContext } from 'node:test';
import type { Held } from './asset-number-cases.ts';
import { psql } from './postgres-helpers.ts';
import { everythingIn, frozenPostgres, migrateTo } from './postgres-migrate-cases.ts';

export function heldPostgres(t: TestContext): Held {
    const address = frozenPostgres(t);
    return {
        run: (sql) => void psql(address, sql), rows: (sql) => psql(address, sql).split('\n').filter(Boolean), all: () => everythingIn(address).join('\n'),
        start: (migrations, mode = 'start') => {
            const { code, events, said } = migrateTo(address, migrations, mode);
            return { code, events, unknown: said('newer')?.['unknown'] };
        },
    };
}
