// `start` with the steps of the tests (front-helpers.ts), as a process of its own: front-start.test.ts and
// front-stop.test.ts run it, and tests/e2e/app.sh can (ITEMLOGISTICS_NODE_SERVER). The steps let everybody in.
// FRONT_ENTRY: another file in the place of the server file, which `start` runs for migrate.
// GET /throw and /reject: an error nobody catches, once the request is answered.
// GET /proxy: the proxy settings the front got.
// OWN_ROOT: a folder with the units, the drop-ins and the cgroup file of the service this process is taken for.
// SILENT_DNS=1: a name server on 127.0.0.1 that never answers (in a network namespace of its own).
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { join } from 'node:path';
import type { Step } from '../src/front/pipeline.ts';
import { startServer } from '../src/front/start.ts';
import { ownSettings } from '../src/update/setting-names.ts';
import { MAIN } from './db-helpers.ts';
import { openSteps, plainMatcher } from './front-helpers.ts';

if (process.env['SILENT_DNS'] === '1') {
    const silent = createSocket('udp4');
    silent.bind(53, '127.0.0.1');
    await once(silent, 'listening');
}
const own: Step = ({ path }, parts) => {
    if (path === '/proxy') return Response.json(parts.proxy);
    if (path === '/throw') setTimeout(() => { throw new Error('thrown later'); }, 50);
    if (path === '/reject') setTimeout(() => void Promise.reject(new Error('rejected later')), 50);
    return null;
};
const root = process.env['OWN_ROOT'];
await startServer(process.env, process.env['FRONT_ENTRY'] ?? MAIN, () => openSteps({ match: plainMatcher(), statics: own }),
    root === undefined ? undefined : ownSettings(root, join(root, 'cgroup')));
