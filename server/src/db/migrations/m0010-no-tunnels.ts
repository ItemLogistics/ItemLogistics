// m0010_no_tunnels: the tunnels over Cloudflare, localtunnel and Serveo are gone, and with them their settings, among them
// the token of a named tunnel and the private SSH key for Serveo in plain text.
// As in m0006, secure_delete zeroes what this step frees, and the migration asks for the wipe: a token or key replaced
// earlier can still sit in free space, so after COMMIT the migrator rebuilds the file and empties the -wal file (wipe.ts).
// Only counts are logged, never content. The keys are declared settings: a release before this one that writes them again
// has them deleted again by the migrator's older-release repair. That release finds none after a rollback and takes the
// tunnels as never set up. Frozen once released: applied migrations never change.
import { run, scalar, type Db } from '../sqlite.ts';
import { deleteSettings, SECURE_DELETE } from './m0006-no-assistant.ts';
import type { Migration, RowChanges } from './types.ts';

export const TUNNEL_SETTINGS = [
    'tunnel.autostart', 'tunnel.token', 'tunnel.url', 'tunnel.lt.subdomain', 'tunnel.serveo.subdomain',
    'serveo.ssh.public', 'serveo.ssh.private', 'privacy.tunnels',
] as const;

export const FILLED = `SELECT count(*) FROM "AppSettings" WHERE "Key" = ? AND trim("Value") <> ''`;
const filled = (db: Db, key: string): number => Number(scalar(db, FILLED, key));

export const m0010: Migration = {
    id: 'm0010_no_tunnels',
    settings: TUNNEL_SETTINGS,
    wipe: true,
    run(db, context): RowChanges {
        run(db, SECURE_DELETE);
        const token = filled(db, 'tunnel.token'), key = filled(db, 'serveo.ssh.private');
        const settings = deleteSettings(db, TUNNEL_SETTINGS);
        context.note('tunnels-removed', { token, key, settings });
        return new Map([['AppSettings', -settings]]);
    },
};
