// The server's paths (docs/offline-updates.md, section 4.1), all below one root: "/" on a server, another folder only
// in a test build (IL_ROOT). Every path the updater touches is derived here from that root and from validated versions.
import { join } from 'node:path';
import { isVersion } from './rules.ts';

export const SERVICE = 'itemlogistics';
/** The root oneshot that runs `update.mjs resume` before the app starts (docs/offline-updates.md, section 4.1). */
export const RESUME_UNIT = 'itemlogistics-update-resume.service';
/** The daily renewal of the local CA's server certificate (docs/https-local-ca.md): a root oneshot and its timer. */
export const RENEW_UNIT = 'itemlogistics-cert-renew.service';
export const RENEW_TIMER = 'itemlogistics-cert-renew.timer';
/** The unit that watches the inbox for a request from the browser, and the root oneshot it starts: `update.mjs run` (web-units.ts). */
export const WEB_PATH_UNIT = 'itemlogistics-update.path';
export const WEB_UNIT = 'itemlogistics-update.service';
/** The app's service user, which owns the data folder. */
export const SERVICE_USER = 'itemlogistics';

/** Where the documents are that a message names: they are not on the server. */
export const DOCS = 'https://github.com/ItemLogistics/ItemLogistics';

export interface Layout {
    readonly root: string;
    /** The user whose processes count as the updater or install.sh (lock.ts). */
    readonly rootUid: number;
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
    /** The open run of apply or rollback (state.ts), for the resume unit. */
    readonly stateFile: string;
    /** The sign-ins to carry into restored data, kept while a restore of the open run may be cut (sessions-carry.ts). */
    readonly carryFile: string;
    /** The scratch copy of a database the carry reads (sessions-carry.ts): one fixed place, so every run cleans it. */
    readonly carryScratch: string;
    /** The versions whose apply ended rolled back or failed (failed.ts). */
    readonly failedFile: string;
    /** Where the app leaves a request and the files of an update (inbox.ts): the only folder of these the service user owns. */
    readonly inbox: string;
    /** The updater's answer to the last request (web-files.ts), which the app reads. */
    readonly webFile: string;
    /** The pause between two requests and the versions blocked for the browser (web-state.ts). */
    readonly webStateFile: string;
    /** While this file is there, every request from the browser is refused (root 0644; web-switch.ts). */
    readonly webOffFile: string;
    /** The certificate tool's folder (CA key and state, root 0700; section 7.2): part of every backup set. */
    readonly ca: string;
    readonly units: string;
    readonly unitFile: string;
    readonly resumeUnitFile: string;
    readonly renewUnitFile: string;
    readonly renewTimerFile: string;
    readonly airgapDropIn: string;
    /** The address and the password of a PostgreSQL (root 0600); without it the data is inventory.db (database.ts). */
    readonly databaseFile: string;
    readonly sbin: string;
    readonly proc: string;
    /** A program by its absolute path, never looked up in PATH (the root unit has none). */
    tool(name: 'systemctl' | 'systemd-run' | 'env' | 'runuser'): string;
    release(version: string): string;
    incoming(version: string): string;
    /** Where a release is moved aside while `apply --reinstall` puts the package's copy of it in place. */
    aside(version: string): string;
}

/** Root on a server; in a test root the user of this process, as no test can make another user's files. */
const rootUidOf = (root: string): number => (root === '/' ? 0 : process.getuid?.() ?? 0);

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
        rootUid: rootUidOf(root),
        releases: join(opt, 'releases'),
        current: join(opt, 'current'),
        updater: join(opt, 'updater'),
        data: at('var/lib/itemlogistics'),
        staging: join(updateDir, 'staging'),
        backups: join(updateDir, 'backups'),
        state: join(updateDir, 'state'),
        statusFile: join(updateDir, 'status.json'),
        lockFile: join(updateDir, 'state', 'apply.lock'),
        stateFile: join(updateDir, 'state', 'state.json'),
        carryFile: join(updateDir, 'state', 'sessions-carry.json'),
        // In backups/, on the file system the sets' space check counts; listBackups and prune skip dot names.
        carryScratch: join(updateDir, 'backups', '.carry'),
        failedFile: join(updateDir, 'state', 'failed-versions.json'),
        inbox: join(updateDir, 'inbox'),
        webFile: join(updateDir, 'web.json'),
        webStateFile: join(updateDir, 'state', 'web-state.json'),
        webOffFile: join(updateDir, 'web-off'),
        ca: join(updateDir, 'ca'),
        unitFile: join(units, `${SERVICE}.service`),
        resumeUnitFile: join(units, RESUME_UNIT),
        renewUnitFile: join(units, RENEW_UNIT),
        renewTimerFile: join(units, RENEW_TIMER),
        airgapDropIn: join(units, `${SERVICE}.service.d`, 'airgap.conf'),
        databaseFile: at('etc/itemlogistics/database.env'),
        sbin: at('usr/local/sbin'),
        proc: at('proc'),
        // runuser is in /usr/sbin on Debian and Ubuntu (util-linux), the others in /usr/bin.
        tool: (name) => at(name === 'runuser' ? 'usr/sbin/runuser' : `usr/bin/${name}`),
        release: (version) => join(opt, 'releases', checked(version)),
        incoming: (version) => join(opt, 'releases', `.incoming-${checked(version)}`),
        aside: (version) => join(opt, 'releases', `.replaced-${checked(version)}`),
    };
}
