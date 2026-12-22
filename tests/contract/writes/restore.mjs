// Phase B, very last: the restore of a database backup (Settings, RestoreBackup). The backup is made by the harness
// right before, from the live database (VACUUM INTO a throwaway file, lib/page-writes.mjs), with one value changed, so
// the record shows that value brought back and nothing else. A restore gives every account a new stamp and so ends
// every sign-in but the one of the restoring device, whose account is in the backup: it is sent by an admin of its
// own, after every other write, with a second user signed in before (watch). The new stamps are left out of the record
// (ignore), as they depend on which users the cases before left; the checks record that each one changed. The message
// is recorded in English only: a second restore would need a second backup and end the sign-ins again. Before it, by the
// same admin, the files that are refused and change nothing: an empty one, one that is no database, and a backup
// without a user. The refusal of a form without a file is in cases/unsafe-pages-admin.mjs.
import { P } from '../lib/page-fixtures.mjs';
import { backupOf } from '../lib/page-writes.mjs';

const refused = (name, files, lang = 'en') =>
    ({ name, path: '/Settings?handler=RestoreBackup', owner: '/Settings', identity: P.username.restorer, files, lang });
const file = content => ({ backupFile: { name: 'inventory_backup.db', type: 'application/octet-stream', content } });
const noDatabase = file('This is a text and no database. '.repeat(40));

export default [
    refused('restore-empty-file', file('')),
    refused('restore-no-database', noDatabase),
    refused('restore-no-database-de', noDatabase, 'de'),
    refused('restore-no-users', ({ dataDir }) => backupOf(dataDir, db => db.exec('PRAGMA foreign_keys = OFF; DELETE FROM Users'))),
    {
        name: 'restore-backup', path: '/Settings?handler=RestoreBackup', owner: '/Settings', identity: P.username.restorer,
        user: P.username.bystander, watch: true, verify: 'restored', ignore: { Users: ['SecurityStamp'] },
        files: ({ dataDir }) => backupOf(dataDir, db =>
            db.prepare('UPDATE InventoryItems SET Quantity = 99 WHERE Id = ?').run(P.item.restoreMarker)),
    },
];
