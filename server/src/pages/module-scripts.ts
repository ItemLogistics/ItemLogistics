// The browser scripts of one module lie in its folder, modules/<key>/js/x.js, and keep the address /js/x.js. The package
// copies them into its wwwroot/js (.forgejo/scripts/package-linux.sh), so an installed server reads one folder. In the
// repository, where src/modules/ lies beside wwwroot/, this list adds them to the web root. A name counts once: a second
// script with it stops the start, as it stops the build of the package.
import { existsSync, readdirSync, type Dirent } from 'node:fs';
import { join } from 'node:path';

const entries = (folder: string): Dirent[] => readdirSync(folder, { withFileTypes: true });

/** Name under the web root, such as js/reports.js, and the path of each script of a module; links are left out. Empty in the package. */
export function moduleScripts(webroot: string): ReadonlyMap<string, string> {
    const modules = join(webroot, '..', 'src', 'modules'), scripts = new Map<string, string>();
    if (!existsSync(join(modules, 'registry.ts'))) return scripts;
    for (const module of entries(modules)) {
        if (!module.isDirectory() || !entries(join(modules, module.name)).some((e) => e.name === 'js' && e.isDirectory())) continue;
        for (const file of entries(join(modules, module.name, 'js'))) {
            if (!file.isFile() || file.name.startsWith('.') || !file.name.endsWith('.js')) continue;
            const name = `js/${file.name}`, path = join(modules, module.name, name), core = join(webroot, name);
            const first = scripts.get(name) ?? (existsSync(core) ? core : undefined);
            if (first !== undefined) throw new Error(`two scripts have the name ${file.name}: ${first} and ${path}`);
            scripts.set(name, path);
        }
    }
    return scripts;
}

/** Whether a file is a script of the pages, by its path: such a one lies among the files of the server, but is none of them. */
export const isBrowserScript = (path: string): boolean => /(?:^|\/)modules\/[^/]+\/js\/|(?:^|\/)server\/browser\//.test(path);

/** The path of a file by its name under the web root, wherever it lies. */
export const webFile = (webroot: string, scripts: ReadonlyMap<string, string>, name: string): string => scripts.get(name) ?? join(webroot, name);
