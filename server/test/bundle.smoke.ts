// The bundle that ships (npm run build first), run with the same tests as the sources. It is copied into an empty
// folder, so it must not need anything from node_modules.
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { serverTests } from './server-suite.ts';

const bundle = fileURLToPath(new URL('../dist/server.mjs', import.meta.url));
if (!existsSync(bundle)) throw new Error(`${bundle} is missing: run npm run build first`);
const folder = mkdtempSync(join(tmpdir(), 'itemlogistics-bundle-'));
after(() => rmSync(folder, { recursive: true, force: true }));
copyFileSync(bundle, join(folder, 'server.mjs'));

serverTests(join(folder, 'server.mjs'));
