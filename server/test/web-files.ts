// The files of the web root as the server serves them, for every test that reads one: a script by its name, not by the
// folder it lies in. The page kit's tests take them from pages-helpers.ts, those of tests/scripts from script-page.mjs,
// so nothing here may need node_modules.
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webBytes as bytesOf } from '../src/pages/browser-text.ts';
import { moduleScripts, webFile } from '../src/pages/module-scripts.ts';

export { isBrowserScript } from '../src/pages/module-scripts.ts';

export const REPOSITORY_WEBROOT = fileURLToPath(new URL('../wwwroot', import.meta.url));
/** The scripts that lie outside the web root: js/x.js or sw.js, and the path. */
const MODULE_SCRIPTS = moduleScripts(REPOSITORY_WEBROOT);

/** The path of a file by its address or name, such as /js/reports.js or js/reports.js. */
export const webPath = (name: string): string => webFile(REPOSITORY_WEBROOT, MODULE_SCRIPTS, name.replace(/^\//, ''));
/** What the server sends for it: of a script in TypeScript the text without its types. */
export const webBytes = (name: string): Buffer => bytesOf(webPath(name));
export const webText = (name: string): string => webBytes(name).toString('utf8');

/** Every script of ours by its name, such as js/site.js or sw.js, and its path. Without lib/, which holds the libraries as they came. */
export function browserScripts(): ReadonlyMap<string, string> {
    const below = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? (e.name === 'lib' ? [] : below(join(folder, e.name))) : e.name.endsWith('.js') ? [join(folder, e.name)] : []);
    return new Map([...below(REPOSITORY_WEBROOT).map((path) => [relative(REPOSITORY_WEBROOT, path), path] as const), ...MODULE_SCRIPTS]
        .sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The web root as in the package: one folder with every script in it. */
export function copyWebroot(to: string): void {
    cpSync(REPOSITORY_WEBROOT, to, { recursive: true });
    for (const name of browserScripts().keys()) {
        mkdirSync(dirname(join(to, name)), { recursive: true });
        writeFileSync(join(to, name), webBytes(name));
    }
}
