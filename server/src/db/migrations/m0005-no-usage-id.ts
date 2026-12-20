// m0005_no_usage_id: the usage message is gone (#65 step 7a), and with it the install id it sent to the outside service
// (AppSettings 'usage.installid', a random id written at the first "OK" of the question to the first admin).
// The id is random, not a secret, so a plain DELETE is enough. The flag 'usage.prompt.resolved' = 'true' ("the question
// was answered") stays on purpose. It is written where it is missing (a database made by this release, or one whose
// admin never answered), and a flag with any other value is set to 'true' with a new UpdatedAt (same row id). It holds
// no data and nothing reads it any more, but a release with the question asks the first admin unless the flag is
// 'true', so after a keep-data rollback an "OK" there would write a new id and send it. This
// migration runs once, so an id written after such a rollback would stay. After such a rollback the Settings card of
// that release shows the usage message as "Not sent" even where it was sent: it reads the deleted id. The flag is also
// the seed (types.ts), so a database made from current.sql has it, with a fixed UpdatedAt there. A later migration
// deletes the flag once no release with the question can run on the data any more. Frozen once released: applied
// migrations never change.
import { get, roundTripDate, run } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const USAGE_ID_DELETE = `DELETE FROM "AppSettings" WHERE "Key" = 'usage.installid'`;
const USAGE_FLAG = 'usage.prompt.resolved';
export const FLAG_GET = `SELECT "Value" FROM "AppSettings" WHERE "Key" = '${USAGE_FLAG}'`;
export const FLAG_ADD = `INSERT INTO "AppSettings" ("Key", "Value", "UpdatedAt") VALUES ('${USAGE_FLAG}', 'true', ?)`;
export const FLAG_SET = `UPDATE "AppSettings" SET "Value" = 'true', "UpdatedAt" = ? WHERE "Key" = '${USAGE_FLAG}'`;
/** The flag in current.sql: run() writes it with the time of the run, the file with a fixed one. */
export const FLAG_SEED = `INSERT INTO "AppSettings" ("Key", "Value", "UpdatedAt")
    VALUES ('${USAGE_FLAG}', 'true', '2000-01-01T00:00:00.0000000Z');
`;

export const m0005: Migration = {
    id: 'm0005_no_usage_id',
    seed: FLAG_SEED,
    run(db, context): RowChanges {
        const rows = run(db, USAGE_ID_DELETE);
        if (rows !== 0) context.note('usage-id-removed', { rows });
        // The time in .NET's round-trip format, as m0001 writes its flags
        const flag = get(db, FLAG_GET);
        const added = flag ? 0 : run(db, FLAG_ADD, roundTripDate());
        if (flag && flag.Value !== 'true') run(db, FLAG_SET, roundTripDate());
        return new Map([['AppSettings', added - rows]]);
    },
};
