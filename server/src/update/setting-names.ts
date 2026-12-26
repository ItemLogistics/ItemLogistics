// The settings that got a name of our own (#344), and the one rule for their old names, which the app (front/config.ts),
// the updater (apply.ts), install.sh (`update.mjs old-names`) and reset-admin-password.sh keep:
//
//   only the new name is set   normal
//   both are set               the new one counts; the app's log names the old one, whose line can go later
//   only the old one is set    the app does not start, the updater and install.sh refuse before they change anything; each
//                              says which name to write, and in which file
//
// Both may be set, as an update replaces the app's unit but never the drop-ins of the site: such a site writes the new
// name beside the old one, updates, and removes the old one later. The unit of the package sets the data and the log
// folder itself, so a drop-in with the old name of one of them has it alone, although the app then gets both names. A
// release from before the change reads the old names only: `rollback` to one refuses a drop-in with a new name alone or
// with another value than the old one (wayBackRefusal), and whoever looks at a running service from outside asks by its unit which names count (settingIn).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Old name: new name */
const RENAMED: ReadonlyMap<string, string> = new Map([
    ['INVENTORYSTORE_DATA', 'ITEMLOGISTICS_DATA'],
    ['INVENTORYSTORE_PROXY_ENABLED', 'ITEMLOGISTICS_PROXY_ENABLED'],
    ['INVENTORYSTORE_PROXY_PORT', 'ITEMLOGISTICS_PROXY_PORT'],
    ['INVENTORYSTORE_PROXY_TRUSTED_PROXIES', 'ITEMLOGISTICS_PROXY_TRUSTED_PROXIES'],
    ['INVENTORYSTORE_PROXY_REDIRECT_TO_TLS', 'ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS'],
    ['COZART_LOG_DIR', 'ITEMLOGISTICS_LOG_DIR'],
]);

export interface OldNames {
    /** The old names that are set without their new one. */
    readonly alone: readonly string[];
    /** The old names that are set beside their new one, which counts. */
    readonly beside: readonly string[];
}

/** The old names among the settings; isSet: whether a name is set, also to nothing. */
export function oldNames(isSet: (name: string) => boolean): OldNames {
    const old = [...RENAMED.keys()].filter(isSet);
    return { alone: old.filter((name) => !isSet(RENAMED.get(name)!)), beside: old.filter((name) => isSet(RENAMED.get(name)!)) };
}

/** Name of a setting: the file that sets it. */
export type SettingFiles = ReadonlyMap<string, string>;

/**
 * What to write for old names that are set alone; files: those of the service, empty when it is none. The old line has to
 * stay: the updater of a release from before the change finds the port by it, and that release itself reads nothing else.
 */
export const renameText = (names: readonly string[], files: SettingFiles): string =>
    names.map((name) => `the setting ${name} has a new name: write ${RENAMED.get(name)} with the same value${files.has(name) ? ` beside it in ${files.get(name)}` : ''}`).join('; ')
    + (files.size > 0 ? '. Keep each old line, which a release from before the change still reads, and run sudo systemctl daemon-reload' : '');

/** Where systemd looks for units and their drop-ins, the first one first. */
const UNIT_FOLDERS = ['etc/systemd/system', 'run/systemd/system', 'usr/local/lib/systemd/system', 'usr/lib/systemd/system'];

const namesIn = (folder: string): string[] => {
    try {
        return readdirSync(folder);
    } catch {
        return [];
    }
};
const textOf = (file: string): string => {
    try {
        return readFileSync(file, 'utf8');
    } catch {
        return '';
    }
};

/**
 * The drop-ins of a unit below root in the order in which systemd reads them. Of two with one name the first folder's
 * counts; taken: a folder of more, which count last (those install.sh takes over).
 */
export function dropIns(root: string, unit: string, taken?: string): string[] {
    const folders = [`${unit}.d`, 'service.d'].flatMap((own) => UNIT_FOLDERS.map((folder) => join(root, folder, own)));
    const found = new Map<string, string>();
    for (const folder of taken === undefined ? folders : [...folders, taken]) {
        for (const name of namesIn(folder)) if (name.endsWith('.conf') && !found.has(name)) found.set(name, join(folder, name));
    }
    return [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, file]) => file);
}

/** The words of an Environment= line, or of what `systemctl show -p Environment` prints, without the quotes around them. */
const wordsOf = (line: string): string[] =>
    [...line.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);

/** A setting as a unit, a drop-in or a file of settings writes it. */
interface Written {
    readonly file: string;
    readonly value: string;
}
const written = (file: string, value: string): Written => ({ file, value: value.trim().replace(/^(["'])(.*)\1$/, '$2') });

/**
 * What units and drop-ins set (Environment=, EnvironmentFile=), of a name set twice the last one, which counts. A file that
 * cannot be read sets nothing.
 */
function settingsIn(root: string, files: readonly string[]): Map<string, Written> {
    let direct = new Map<string, Written>();
    let listed: string[] = [];
    for (const file of files) {
        // As systemd: comments are left out first, whatever they end with, then a line that ends with a backslash goes on in the next one
        const lines = textOf(file).split(/\r?\n/).filter((line) => !/^\s*[#;]/.test(line)).join('\n')
            .replace(/(?<!\\)((?:\\\\)*)\\\n/g, '$1 ').split('\n');
        let section = '';
        for (const line of lines) {
            if (/^\s*\[/.test(line)) section = line.trim();
            const m = section === '[Service]' ? /^\s*Environment(File)?\s*=\s*(.*?)\s*$/.exec(line) : null;
            if (m === null) continue;
            const [, isFile, value] = m;
            // An empty value takes back all that came before
            if (isFile) listed = value === '' ? [] : [...listed, value!.replace(/^-/, '')];
            else if (value === '') direct = new Map();
            else for (const word of wordsOf(value!)) if (word.includes('=')) direct.set(word.slice(0, word.indexOf('=')), written(file, word.slice(word.indexOf('=') + 1)));
        }
    }
    for (const file of listed) for (const m of textOf(join(root, file)).matchAll(/^[ \t]*(\w+)[ \t]*=(.*)$/gm)) direct.set(m[1]!, written(join(root, file), m[2]!));
    return direct;
}

/** The names that units and drop-ins set, and the file of each. */
export const settingFiles = (root: string, files: readonly string[]): Map<string, string> =>
    new Map([...settingsIn(root, files)].map(([name, { file }]) => [name, file]));

/**
 * Why a release that knows only the new names cannot run with the drop-ins of this server, or null. Only what the
 * drop-ins set is looked at: the unit of the release has the new names, and an old one in a drop-in that differs from
 * them, such as another data folder, would otherwise lose its effect without a word.
 */
export function siteRefusal(root: string, unit: string, taken?: string): string | null {
    const files = settingFiles(root, dropIns(root, unit, taken));
    const { alone } = oldNames((name) => files.has(name));
    return alone.length === 0 ? null : renameText(alone, files);
}

/**
 * Why a release cannot be gone back to with the drop-ins of this server, or null: it reads the old names only, which the
 * unit it brings (shipped) tells, and a drop-in sets a new one alone or with another value. It would run without that
 * setting or with an outdated one, such as the port a proxy asks, and count as healthy.
 */
export function wayBackRefusal(root: string, unit: string, shipped: string): string | null {
    const reads = settingFiles(root, [shipped]);
    if (!reads.has('INVENTORYSTORE_DATA') || reads.has('ITEMLOGISTICS_DATA')) return null;
    const site = settingsIn(root, dropIns(root, unit));
    const wrong = [...RENAMED].flatMap(([old, now]) => {
        const [before, since] = [site.get(old), site.get(now)];
        if (since === undefined || before?.value === since.value) return [];
        return [`it does not know the setting ${now}: ${before === undefined
            ? `write ${old} with the same value beside it in ${since.file}`
            : `${old} has another value in ${before.file}, give it the one of ${now} in ${since.file}`}`];
    });
    return wrong.length === 0 ? null : `${wrong.join('; ')}. Then run sudo systemctl daemon-reload`;
}

/** What sets the settings of the service a process runs in: its unit, and the drop-ins of the site. Both empty when it is none of systemd's. */
export interface OwnSettings {
    readonly unit: SettingFiles;
    readonly site: SettingFiles;
}

/** The files of the unit this process runs in. */
export function ownSettings(root = '/', cgroup = '/proc/self/cgroup'): OwnSettings {
    const unit = /\/([^/\n]+\.service)$/m.exec(textOf(cgroup))?.[1];
    if (unit === undefined) return { unit: new Map(), site: new Map() };
    const main = UNIT_FOLDERS.map((folder) => join(root, folder, unit)).find((file) => textOf(file) !== '');
    return { unit: settingFiles(root, main === undefined ? [] : [main]), site: settingFiles(root, dropIns(root, unit)) };
}

/** The file of each setting, the drop-in's when both set it. */
export const filesOf = ({ unit, site }: OwnSettings): SettingFiles => new Map([...unit, ...site]);

/**
 * The old names in the environment of the app. An updater from before the change cannot look at the drop-ins, so the app
 * does (siteRefusal): with an old name in a drop-in and the new one from the unit alone, it would start with the unit's
 * folder instead of the site's, on a new and empty database. With one value for both nothing is lost, wherever they stand:
 * the new name may be in a file that only root may read.
 */
export function ownOldNames(env: Readonly<Record<string, string | undefined>>, { unit, site }: OwnSettings): OldNames {
    const { alone, beside } = oldNames((name) => env[name] !== undefined);
    const lost = beside.filter((old) => {
        const now = RENAMED.get(old)!;
        if (!unit.has(now) || site.has(now) || env[old] === env[now]) return false;
        // In none of the files: it is in one that only root may read
        return site.has(old) || !unit.has(old);
    });
    return { alone: [...alone, ...lost], beside: beside.filter((old) => !lost.includes(old)) };
}

/**
 * A setting of a service in what `systemctl show -p Environment` says of it. name is the new name; when the service has
 * the data folder only under its old name, a release from before the change runs, and the old name is the one it reads.
 */
export function settingIn(environment: string, name: string): { readonly name: string; readonly value: string } | null {
    const all = new Map(wordsOf(environment).filter((w) => w.includes('=')).map((w) => [w.slice(0, w.indexOf('=')), w.slice(w.indexOf('=') + 1)]));
    const old = [...RENAMED].find(([, now]) => now === name)?.[0];
    const before = all.has('INVENTORYSTORE_DATA') && !all.has('ITEMLOGISTICS_DATA');
    for (const key of old === undefined ? [name] : before ? [old] : [name, old]) if (all.has(key)) return { name: key, value: all.get(key)! };
    return null;
}
