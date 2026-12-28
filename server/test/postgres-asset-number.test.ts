// The migration of the additional number (#457) on the database of 1.0.0 in PostgreSQL, with the cases of asset-number-cases.ts.
import test, { type TestContext } from 'node:test';
import { kept, wayBack, type Held } from './asset-number-cases.ts';
import { onPostgres, psql } from './postgres-helpers.ts';
import { everythingIn, frozenPostgres, migrateTo } from './postgres-migrate-cases.ts';

function postgresDb(t: TestContext): Held {
    const address = frozenPostgres(t);
    return {
        run: (sql) => void psql(address, sql), rows: (sql) => psql(address, sql).split('\n').filter(Boolean), all: () => everythingIn(address).join('\n'),
        start: (migrations, mode = 'start') => {
            const { code, events, said } = migrateTo(address, migrations, mode);
            return { code, events, unknown: said('newer')?.['unknown'] };
        },
    };
}

test('the update of a 1.0.0 with data keeps every row', onPostgres, (t) => kept(postgresDb(t)));
test('back in 1.0.0 it writes on, and the numbers are there when the new release returns', onPostgres, (t) => wayBack(postgresDb(t)));
