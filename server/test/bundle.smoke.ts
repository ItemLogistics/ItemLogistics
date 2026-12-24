// The bundle that ships (npm run build first), run with the same tests as the sources. It is copied into an empty
// folder in the shape of the package's app/ folder, so it must not need anything from node_modules: node/server.mjs
// with the translations in node/texts/, the user guide in node/guide/ as copy.ts writes it for the package
// (modules/guide), the page of the Public API in node/api-docs/, the time zones in node/zones.json, and the pages'
// scripts and style sheets in wwwroot/ (pages/assets.ts), those of the modules, too.
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copyGuide } from '../src/modules/guide/copy.ts';
import { moduleScripts } from '../src/pages/module-scripts.ts';
import { exitWithin, freePort, start } from './helpers.ts';
import { serverTests } from './server-suite.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';

const bundle = fileURLToPath(new URL('../dist/server.mjs', import.meta.url));
const webroot = fileURLToPath(new URL('../wwwroot', import.meta.url));
const docs = fileURLToPath(new URL('../../docs', import.meta.url));
if (!existsSync(bundle)) throw new Error(`${bundle} is missing: run npm run build first`);
const folder = mkdtempSync(join(tmpdir(), 'itemlogistics-bundle-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const node = join(folder, 'node');
mkdirSync(join(node, 'texts'), { recursive: true });
copyFileSync(bundle, join(node, 'server.mjs'));
for (const file of readdirSync(REPOSITORY_TEXTS).filter((f) => f.endsWith('.json')))
    copyFileSync(join(REPOSITORY_TEXTS, file), join(node, 'texts', file));
cpSync(webroot, join(folder, 'wwwroot'), { recursive: true });
for (const [name, path] of moduleScripts(webroot)) copyFileSync(path, join(folder, 'wwwroot', name));
await copyGuide(docs, join(node, 'guide'));
cpSync(fileURLToPath(new URL('../api-docs', import.meta.url)), join(node, 'api-docs'), { recursive: true });
copyFileSync(fileURLToPath(new URL('../data/zones.json', import.meta.url)), join(node, 'zones.json'));

serverTests(join(node, 'server.mjs'), join(node, 'texts'));

test('start: the bundle sets up an empty data folder with its own migrate, opens its port and stops', async (t) => {
    const port = await freePort();
    const running = start(join(node, 'server.mjs'), { env: {
        INVENTORYSTORE_DATA: join(folder, 'data'), INVENTORYSTORE_PROXY_PORT: String(port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback',
    } });
    // Before the folder is removed at the end of the file
    t.after(async () => {
        running.kill();
        await running.exited;
    });
    assert.equal((await running.ready).port, port);
    assert.ok(existsSync(join(folder, 'data', 'inventory.db')));
    await (await fetch(`http://127.0.0.1:${port}/health`)).arrayBuffer();
    running.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
});
