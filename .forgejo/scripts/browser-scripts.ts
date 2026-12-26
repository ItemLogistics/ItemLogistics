// browser-scripts.ts <wwwroot>: writes the browser scripts that lie outside server/wwwroot (server/browser and
// server/src/modules/<key>/js, server/src/pages/module-scripts.ts) into the wwwroot of a package, as JavaScript, the same
// bytes the server sends in the repository. Run in the repository's top folder; package-linux.sh and tests/e2e/update-root.sh
// do. It stops at a second script of one name, at a file that is there already, and at a link.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { webBytes } from '../../server/src/pages/browser-text.ts';
import { moduleScripts } from '../../server/src/pages/module-scripts.ts';

const to = process.argv[2];
try {
    if (to === undefined) throw new Error('usage: browser-scripts.ts <wwwroot>');
    const links = ['server/browser', 'server/src/modules'].filter((folder) => existsSync(folder))
        .flatMap((folder) => readdirSync(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isSymbolicLink());
    if (links.length > 0) throw new Error(`links in the folders of the scripts: ${links.map((link) => join(link.parentPath, link.name)).join(', ')}`);
    const scripts = moduleScripts('server/wwwroot');
    if (scripts.size === 0) throw new Error('no scripts found; this runs in the top folder of the repository');
    for (const [name, path] of scripts) {
        // Git keeps no empty folder, so wwwroot/js may be missing
        mkdirSync(dirname(join(to, name)), { recursive: true });
        writeFileSync(join(to, name), webBytes(path), { flag: 'wx' });
    }
} catch (error) {
    console.error(`browser-scripts: ${(error as Error).message}`);
    process.exitCode = 1;
}
