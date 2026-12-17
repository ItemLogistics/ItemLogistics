// The bundle that ships (npm run build first), run with the same tests as the sources. It is copied into an empty
// folder, so it must not need anything from node_modules, with the translations in texts/ beside it, as it will ship.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { serverTests } from './server-suite.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';

const bundle = fileURLToPath(new URL('../dist/server.mjs', import.meta.url));
if (!existsSync(bundle)) throw new Error(`${bundle} is missing: run npm run build first`);
const folder = mkdtempSync(join(tmpdir(), 'itemlogistics-bundle-'));
after(() => rmSync(folder, { recursive: true, force: true }));
copyFileSync(bundle, join(folder, 'server.mjs'));
mkdirSync(join(folder, 'texts'));
for (const file of readdirSync(REPOSITORY_TEXTS).filter((f) => f.endsWith('.json')))
    copyFileSync(join(REPOSITORY_TEXTS, file), join(folder, 'texts', file));

serverTests(join(folder, 'server.mjs'), join(folder, 'texts'));
