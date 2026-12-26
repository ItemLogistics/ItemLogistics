// The browser scripts that lie outside the web root: the shared ones in server/browser/x.ts, those of one module in its
// folder, modules/<key>/js/x.ts. Their address is /js/x.js, and /sw.js for browser/sw.ts. A script that is not TypeScript yet
// (#336) lies in wwwroot/js or as x.js in the folder of its module. The package holds them all as JavaScript in its wwwroot
// (.forgejo/scripts/browser-scripts.ts), so an installed server reads one folder. In the repository, where src/modules/ lies
// beside wwwroot/, this list adds them to the web root. A name counts once: a second script with it stops the start, as it
// stops the build of the package.
import { existsSync, readdirSync, type Dirent } from 'node:fs';
import { join, parse } from 'node:path';

const entries = (folder: string): Dirent[] => readdirSync(folder, { withFileTypes: true });

/** The scripts in a folder, .ts and .js, without what only declares types; links are left out. */
const scriptsIn = (folder: string): string[] => entries(folder)
    .filter((e) => e.isFile() && !e.name.startsWith('.') && /\.[jt]s$/.test(e.name) && !e.name.endsWith('.d.ts')).map((e) => join(folder, e.name));

/** Name under the web root, such as js/reports.js, and the path of each script outside of it. Empty in the package. */
export function moduleScripts(webroot: string): ReadonlyMap<string, string> {
    const modules = join(webroot, '..', 'src', 'modules'), scripts = new Map<string, string>();
    if (!existsSync(join(modules, 'registry.ts'))) return scripts;
    const add = (path: string, folder: string): void => {
        const file = `${parse(path).name}.js`, name = folder + file, core = join(webroot, name);
        const first = scripts.get(name) ?? (existsSync(core) ? core : undefined);
        if (first !== undefined) throw new Error(`two scripts have the name ${file}: ${first} and ${path}`);
        scripts.set(name, path);
    };
    const shared = join(webroot, '..', 'browser');
    if (existsSync(shared)) for (const path of scriptsIn(shared).filter((file) => file.endsWith('.ts'))) add(path, parse(path).name === 'sw' ? '' : 'js/');
    for (const module of entries(modules)) {
        if (!module.isDirectory() || !entries(join(modules, module.name)).some((e) => e.name === 'js' && e.isDirectory())) continue;
        for (const path of scriptsIn(join(modules, module.name, 'js'))) add(path, 'js/');
    }
    return scripts;
}

/** Whether a file is a script of the pages, by its path: such a one lies among the files of the server, but is none of them. */
export const isBrowserScript = (path: string): boolean => /(?:^|\/)modules\/[^/]+\/js\/|(?:^|\/)server\/browser\//.test(path);

/** The path of a file by its name under the web root, wherever it lies. */
export const webFile = (webroot: string, scripts: ReadonlyMap<string, string>, name: string): string => scripts.get(name) ?? join(webroot, name);
