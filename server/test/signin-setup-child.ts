// One of the two processes of signin-setup.test.ts that send the setup form at the same moment: "open <file>" on
// stdin makes a createApp on that database file and answers "ready"; "go" sends the form for the account named by the
// first argument and answers its status, Location and Set-Cookie lines as one JSON line. A fast hash, so the two
// writes meet.
import { createInterface } from 'node:readline';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { timeZones } from '../src/lib/time-zones.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { assets, shell, texts } from './pages-helpers.ts';

const KEY = 'setup-child-'.padEnd(43, 'k');
const username = process.argv[2]!;
const zones = timeZones(null, [{ id: 'Europe/Berlin', display: 'Berlin' }]);
let app: ReturnType<typeof createApp> | null = null;

for await (const line of createInterface({ input: process.stdin })) {
    if (line.startsWith('open ')) {
        const file = line.slice('open '.length);
        app = createApp(KEY, texts, () => {}, {
            assets, db: dbAccess(file), sessions: createSessionStore(file), zones, signin: { hash: async (pw) => `fast:${pw}` },
        });
        process.stdout.write('ready\n');
    } else if (line === 'go' && app !== null) {
        const res = await app.request(new Request('http://node/Auth/Setup', {
            method: 'POST',
            body: new URLSearchParams({ 'Input.Username': username, 'Input.Password': 'a long password', 'Input.ConfirmPassword': 'a long password',
                'Input.TimeZoneId': 'Europe/Berlin' }).toString(),
            headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', 'Content-Type': 'application/x-www-form-urlencoded',
                [SHELL_HEADER]: encodeShell(shell({ path: '/Auth/Setup', returnUrl: '%2FAuth%2FSetup', tz: '' })) },
        }));
        process.stdout.write(`${JSON.stringify({ status: res.status, location: res.headers.get('location'), cookies: res.headers.getSetCookie(),
            body: await res.text() })}\n`);
    }
}
