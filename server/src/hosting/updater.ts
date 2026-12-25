// Whether an update, or a certificate with other names, can be asked for in the browser here (#103, docs/offline-updates.md, section 4), and from where. The app only
// looks: what it sees belongs to root, and root checks everything again. Asked for each request, as root may change it at any time.
import { accessSync, constants, lstatSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { join, sep } from 'node:path';
import type { AppInfo } from '../lib/app-info.ts';
import { isLoopback } from '../lib/loopback.ts';
import { isTestBuild } from '../update/keys.ts';
import { layout, WEB_PATH_UNIT, WEB_UNIT } from '../update/paths.ts';

/**
 * dev: no package. none: not installed by install.sh, so somebody else brings the versions. terminal: the updater here takes no
 * request, or root switched requests off. restart: it takes them once the app was started again, which puts the units and the inbox
 * in place. ready: a request can be written.
 */
export type UpdaterState = 'dev' | 'none' | 'terminal' | 'restart' | 'ready';

/** What can be asked for: one word in the list of the updater (linux/system/web-requests) each */
export type RequestKind = 'update' | 'cert';

/** The folder every path of the updater is below: "/", and another one (IL_ROOT) only in a build that trusts test keys. */
export const updaterRoot = (env: NodeJS.ProcessEnv): string => (isTestBuild() ? env['IL_ROOT'] || '/' : '/');

const look = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

/** Whether file is below folder, also when the way to the folder goes through a link: Node names the server file without links. */
function isBelow(file: string, folder: string): boolean {
    if (file.startsWith(folder + sep)) return true;
    try {
        return file.startsWith(realpathSync(folder) + sep);
    } catch {
        return false;
    }
}

function writable(folder: string): boolean {
    try {
        accessSync(folder, constants.W_OK | constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

/** version and entry: of the running server, its version and its file (main.ts or server.mjs). It never throws. */
export function updaterState({ version, entry }: { readonly version: string; readonly entry: string }, root = '/', kind: RequestKind = 'update'): UpdaterState {
    if (version === 'dev') return 'dev';
    const l = layout(root);
    if (!isBelow(entry, l.releases)) return 'none';
    try {
        if (look(l.updater)?.isSymbolicLink() !== true) return 'none';
        // Of the release whose updater is in use, which may be another one than that of the app
        const kinds = readFileSync(join(l.updater, 'system', 'web-requests'), 'utf8').split('\n').map((line) => line.trim());
        if (!kinds.includes(kind) || look(l.webOffFile) !== undefined) return 'terminal';
        const units = [WEB_PATH_UNIT, WEB_UNIT].map((name) => look(join(l.units, name)));
        const inbox = look(l.inbox);
        // Made by hand, a masked unit for example: a restart changes nothing there
        if (units.some((unit) => unit?.isSymbolicLink()) || inbox?.isDirectory() === false) return 'terminal';
        return units.includes(undefined) || inbox === undefined || !writable(l.inbox) ? 'restart' : 'ready';
    } catch {
        // No such list, or something that cannot be read: at the server an update works all the same
        return 'terminal';
    }
}

/**
 * Whether a visitor may ask for an update or a certificate over this connection: HTTPS, or a browser on the server itself. Behind a proxy the
 * address does not count: the proxy names it, and without a list of trusted proxies every sender could.
 */
export const secureEnough = (shell: { readonly https: boolean; readonly client: string }, app: Pick<AppInfo, 'proxy'>): boolean =>
    shell.https || (!app.proxy.enabled && isLoopback(shell.client));
