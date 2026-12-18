// The server's paths (docs/offline-updates.md, section 4.1), all below one root: "/" on a server, another folder only
// in a test build (IL_ROOT). Every path the updater touches is derived here from that root and from validated versions.
import { join } from 'node:path';
import { isVersion } from './rules.ts';

export const SERVICE = 'itemlogistics';

export interface Layout {
    readonly root: string;
    readonly opt: string;
    readonly releases: string;
    readonly current: string;
    readonly updater: string;
    readonly data: string;
    readonly updateDir: string;
    readonly staging: string;
    readonly backups: string;
    readonly state: string;
    readonly statusFile: string;
    readonly lockFile: string;
    readonly units: string;
    readonly unitFile: string;
    readonly airgapDropIn: string;
    readonly sbin: string;
    readonly proc: string;
    /** A program by its absolute path, never looked up in PATH (the root unit has none). */
    tool(name: 'systemctl'): string;
    release(version: string): string;
    incoming(version: string): string;
}

export function layout(root: string): Layout {
    const at = (path: string) => join(root, path);
    const opt = at('opt/itemlogistics');
    const updateDir = at('var/lib/itemlogistics-update');
    const units = at('etc/systemd/system');
    const checked = (version: string): string => {
        if (!isVersion(version)) throw new Error(`not a version: ${version}`);
        return version;
    };
    return {
        root, opt, updateDir, units,
        releases: join(opt, 'releases'),
        current: join(opt, 'current'),
        updater: join(opt, 'updater'),
        data: at('var/lib/itemlogistics'),
        staging: join(updateDir, 'staging'),
        backups: join(updateDir, 'backups'),
        state: join(updateDir, 'state'),
        statusFile: join(updateDir, 'status.json'),
        lockFile: join(updateDir, 'state', 'apply.lock'),
        unitFile: join(units, `${SERVICE}.service`),
        airgapDropIn: join(units, `${SERVICE}.service.d`, 'airgap.conf'),
        sbin: at('usr/local/sbin'),
        proc: at('proc'),
        tool: (name) => at(`usr/bin/${name}`),
        release: (version) => join(opt, 'releases', checked(version)),
        incoming: (version) => join(opt, 'releases', `.incoming-${checked(version)}`),
    };
}
