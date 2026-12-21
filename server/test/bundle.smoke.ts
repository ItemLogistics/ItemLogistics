// The bundle that ships (npm run build first), run with the same tests as the sources. It is copied into an empty
// folder in the shape of the package's app/ folder, so it must not need anything from node_modules: node/server.mjs
// with the translations in node/texts/, and the pages' scripts and style sheets in wwwroot/ (pages/assets.ts).
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { serverTests } from './server-suite.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';

const bundle = fileURLToPath(new URL('../dist/server.mjs', import.meta.url));
const webroot = fileURLToPath(new URL('../../src/InventoryStore.App/wwwroot', import.meta.url));
if (!existsSync(bundle)) throw new Error(`${bundle} is missing: run npm run build first`);
const folder = mkdtempSync(join(tmpdir(), 'itemlogistics-bundle-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const node = join(folder, 'node');
mkdirSync(join(node, 'texts'), { recursive: true });
copyFileSync(bundle, join(node, 'server.mjs'));
for (const file of readdirSync(REPOSITORY_TEXTS).filter((f) => f.endsWith('.json')))
    copyFileSync(join(REPOSITORY_TEXTS, file), join(node, 'texts', file));
cpSync(webroot, join(folder, 'wwwroot'), { recursive: true });

serverTests(join(node, 'server.mjs'), join(node, 'texts'));
