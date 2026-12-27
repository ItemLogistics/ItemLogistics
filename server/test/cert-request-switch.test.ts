// A request from the browser for a certificate with other names, once the app is stopped (update/cert-request.ts, web-run.ts,
// cert-switch.ts): a process that is left, a switch that fails, what the journal gets, a run that is killed, and what stays
// in issued/. What is asked for: cert-request.test.ts.
// Runs on both databases: inventory.db is left out of the files that are compared
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KEPT } from '../src/update/cert-request.ts';
import { newAnswer, writeAnswer, type Answer } from '../src/update/web-files.ts';
import { POSTGRES } from './any-db.ts';
import { DAY, NOW, settingsOf } from './cert-helpers.ts';
import { answer, failing, newId, snapshot, webState } from './update-web.ts';
import {
    appCalls, ask, caState, cert, details, FULL, host, inData, IP, issued, LATE, marked, ready, serial, served, serverFile,
    setCaState, SHOP, shortApp, SHORT, written,
} from './cert-request-helpers.ts';

test('a process of the service user that is left after the stop: nothing in the data folder is touched, the app runs again', async () => {
    const s = await ready();
    const data = () => snapshot(s.l.data).filter((f) => !/inventory\.db/.test(String((f as unknown[])[0])));
    const before = data(), last = caState(s).lastIssued;
    rmSync(join(s.root, 'runuser-users'), { force: true });
    const uid = process.getuid!();
    mkdirSync(join(s.l.proc, '77'), { recursive: true });
    writeFileSync(join(s.l.proc, '77/status'), `Name:\tleft\nState:\tS (sleeping)\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
    const said = await ask(s, [[SHOP], []]);
    assert.deepEqual([said.result, said.code, said.stopped, s.active], ['refused', 'process', true, true], said.message!);
    assert.deepEqual([data(), existsSync(join(s.root, 'runuser-users'))], [before, false]);
    // With PostgreSQL the switch would be a call of the same stand-in as the question before the stop
    if (POSTGRES) assert.equal(readFileSync(join(s.root, 'systemd-run-args'), 'utf8').split('\n').at(-4), 'status');
    assert.equal(caState(s).lastIssued, last);
    assert.equal(webState(s.l).failures, 1);
});

test('a switch that fails goes back: the last issued certificate stays the one before, and the pause gets longer', async () => {
    const s = await ready('real');
    const pfx = readFileSync(inData(s, 'https.pfx')), last = caState(s).lastIssued;
    const isBack = () => {
        assert.deepEqual([readFileSync(inData(s, 'https.pfx')), caState(s).lastIssued], [pfx, last]);
        assert.deepEqual(settingsOf(s.place), { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(s.httpsPort) });
    };
    // The app keeps its old certificate
    s.servePfx = pfx;
    const kept = await ask(s, [[SHOP], []], { healthTimeoutMs: 300 });
    assert.deepEqual([kept.result, kept.code, kept.stopped, s.active], ['rolled-back', 'start', true, true], kept.message!);
    isBack();
    s.servePfx = null;

    // The settings cannot be written. From here on with the app's part in short: what it does with them was seen above
    shortApp(s);
    const server = serverFile(s), good = readFileSync(server, 'utf8');
    writeFileSync(server, `if (process.argv.includes('use-local')) { console.error('database is locked'); process.exit(1); }\n${good}`);
    let now = new Date(LATE.getTime() + DAY);
    const locked = await ask(s, [[SHOP], []], { now });
    assert.deepEqual([locked.result, locked.code, s.active], ['rolled-back', 'other', true], locked.message!);
    assert.match(locked.message!, /database is locked/);
    assert.equal(Date.parse(locked.next!) - now.getTime(), 120_000);
    isBack();

    // Their reply cannot be read: at the terminal the app stays stopped, here either certificate starts with either settings
    writeFileSync(server, `if (process.argv.includes('use-local')) { console.log('?'); process.exit(0); }\n${good}`);
    s.calls.length = 0;
    now = new Date(now.getTime() + DAY);
    const unread = await ask(s, [[SHOP], []], { now });
    assert.deepEqual([unread.result, unread.code, s.active], ['failed', 'other', true], unread.message!);
    assert.equal(appCalls(s).at(-1), 'start --no-block itemlogistics.service');
    assert.match(unread.message!, /the app is started with the earlier certificate/);
    assert.doesNotMatch(unread.message!, /left stopped|systemctl start/);
    isBack();
    writeFileSync(server, good);

    // Nor does the way back start it: one more order to start, and the answer says so
    s.failStart = true;
    s.calls.length = 0;
    now = new Date(now.getTime() + DAY);
    const dead = await ask(s, [[SHOP], []], { now });
    assert.deepEqual([dead.result, dead.code, webState(s.l).failures], ['failed', 'start', 4]);
    assert.match(dead.message!, /The app could not be started: sudo systemctl start itemlogistics$/);
    assert.equal(appCalls(s).at(-1), 'start --no-block itemlogistics.service');
    isBack();
    assert.equal(marked(s).length, 4, 'the certificates that were not used are marked too');
});

test('words of the app in a failed switch reach the journal and the answer without control characters, on one line', async () => {
    const s = await ready();
    const good = readFileSync(serverFile(s), 'utf8'), evil = '\u001b[2J\u001b]0;title\u0007\u202eA', shown = '\\u001b[2J\\u001b]0;title\\u0007\\u202eA';
    const says = (command: string): string => `if (process.argv.includes('${command}')) { console.error(${JSON.stringify(`${evil}\nforged line${evil}`)}); process.exit(1); }\n${good}`;
    const clean = (said: Answer, words: string): void => {
        const lines = [...s.out, ...s.err];
        assert.deepEqual(lines.filter((line) => /[\u0000-\u001f\u007f-\u009f\u202e]/.test(line)), []);
        assert.ok(said.message!.includes(words) && s.err.some((line) => line.includes(words)), said.message!);
    };
    writeFileSync(serverFile(s), says('use-local'));
    const first = await ask(s, [[SHOP], []]);
    assert.equal(first.result, 'rolled-back');
    clean(first, `forged line${shown}`);
    // The same for the commands of the terminal, which the nightly renewal uses too
    s.out.length = s.err.length = 0;
    assert.equal(await s.cert(['use'], { host }), 1);
    clean({ ...first, message: s.err.join(' ') }, `forged line${shown}`);

    // The settings cannot be put back: all that was said, on one line
    writeFileSync(serverFile(s), says('restore'));
    s.servePfx = readFileSync(inData(s, 'https.pfx'));
    s.out.length = s.err.length = 0;
    const second = await ask(s, [[SHOP], []], { now: new Date(LATE.getTime() + DAY), healthTimeoutMs: 200 });
    assert.equal(second.result, 'failed');
    clean(second, `the settings were not put back (${shown}\\u000aforged line${shown})`);
});

test('a certificate is marked before it is there: a run that ends between the two leaves none that looks like one of the terminal', async (t) => {
    const s = await ready();
    const before = issued(s);
    failing(t, 'open', /\/issued\/[0-9a-f]+\/server\.crt$/, 'EIO');
    const said = await ask(s, [[SHOP], []]);
    assert.deepEqual([said.result, said.code, said.stopped], ['failed', 'other', false], said.message!);
    const [made, ...more] = issued(s).filter((name) => !before.includes(name));
    assert.deepEqual([marked(s), more, readdirSync(join(s.l.ca, 'issued', made!))], [[made], [], ['web']]);
});

test('fifteen requests: the newest certificates of requests stay, those of the terminal and every approved name too', async () => {
    const s = await ready();
    const terminal = issued(s), list = readFileSync(join(s.l.ca, 'names.json'), 'utf8');
    // Of a run that was killed before it had a certificate; and a folder that is no certificate's
    cpSync(s.l.inbox, join(s.l.ca, 'issued', 'b'.repeat(32)), { recursive: true });
    writeFileSync(join(s.l.ca, 'issued', 'b'.repeat(32), 'web'), '');
    mkdirSync(join(s.l.ca, 'issued', 'notes'));
    const made: string[] = [];
    for (let i = 0; i < 15; i++) {
        const said = await ask(s, [[i % 2 === 0 ? SHOP : FULL], []], { now: new Date(LATE.getTime() + i * 60_000) });
        assert.deepEqual([said.result, webState(s.l).failures], ['changed', 0], said.message!);
        made.push(serial(served(s)));
    }
    assert.deepEqual(marked(s), made.slice(-KEPT).sort());
    assert.deepEqual(issued(s), [...terminal, ...made.slice(-KEPT), 'notes'].sort());
    assert.equal(readFileSync(join(s.l.ca, 'names.json'), 'utf8'), list);
    assert.equal(KEPT, 10);

    // One from before is served again and stays, however old it is
    const oldest = made.at(-KEPT)!;
    await cert(s, 'use', oldest);
    await cert(s, 'issue', '--dns', FULL);
    for (let i = 0; i < 2; i++) {
        s.servePfx = readFileSync(inData(s, 'https.pfx'));
        const said = await ask(s, [[FULL], [IP]], { now: new Date(LATE.getTime() + (i + 1) * DAY), healthTimeoutMs: 200 });
        assert.equal(said.result, 'rolled-back');
    }
    assert.equal(serial(served(s)), oldest);
    assert.equal(marked(s).length, KEPT + 1);
    assert.ok(marked(s).includes(oldest));

    // No longer served but the last issued one: `use` takes it, and a renewal its addresses
    s.servePfx = null;
    await cert(s, 'use', terminal[0]!);
    setCaState(s, { lastIssued: oldest });
    s.servePfx = readFileSync(inData(s, 'https.pfx'));
    assert.equal((await ask(s, [[FULL, SHORT], [IP]], { now: new Date(LATE.getTime() + 4 * DAY), healthTimeoutMs: 200 })).result, 'rolled-back');
    assert.deepEqual([marked(s).length, marked(s).includes(oldest)], [KEPT + 1, true]);
});

test('a run that was killed: the answer is ended, and the app is started only when the run had stopped it', async () => {
    const s = await ready();
    const killed = async (stopped: boolean) => {
        await writeAnswer(s.l.webFile, { ...newAnswer(newId(), 'cert', new Date()), stopped });
        s.calls.length = 0;
        assert.equal(await s.update(['ended'], { host, now: LATE, waitMs: 300 }), 0);
        const { state, result, code } = answer(s.l);
        assert.deepEqual([state, result, code], ['done', 'interrupted', null]);
        return appCalls(s);
    };
    assert.deepEqual(await killed(false), []);
    s.active = false;
    assert.deepEqual(await killed(true), ['start --no-block itemlogistics.service']);
    assert.equal(s.active, true);
    assert.deepEqual(await killed(true), [], 'it runs already');
    assert.deepEqual(webState(s.l).blocked, [], 'a certificate blocks no version');
});

test('a run that was killed after the new certificate was in place: status.json has it before the answer ends, a failed renewal is over', async (t) => {
    const s = await ready();
    const old = readFileSync(inData(s, 'https.pfx'));
    assert.equal((await ask(s, [[SHOP], []])).result, 'changed');
    const fresh = readFileSync(inData(s, 'https.pfx'));
    const files = written(t);
    // By `ended`, and by the resume before the next start of the app after a power cut
    for (const command of ['ended', 'resume']) {
        writeFileSync(inData(s, 'https.pfx'), old);
        // What was noted before the run
        await cert(s, 'issue', '--dns', FULL);
        for (const [pfx, dns, failed] of [[old, [FULL], true], [fresh, [SHOP], false]] as const) {
            setCaState(s, { renewFailed: { at: NOW.toISOString(), message: 'disk full' } });
            writeFileSync(inData(s, 'https.pfx'), pfx);
            await writeAnswer(s.l.webFile, { ...newAnswer(newId(), 'cert', new Date()), stopped: true });
            files.length = 0;
            assert.equal(await s.update([command], { host, now: LATE, waitMs: 300 }), 0, s.err.join('\n'));
            assert.deepEqual([answer(s.l).result, details(s).dns, !!caState(s).renewFailed], ['interrupted', dns, failed], command);
            assert.deepEqual(files.filter((name) => ['web.json', 'status.json'].includes(name)), ['status.json', 'web.json']);
            assert.equal(existsSync(s.l.lockFile), false);
        }
    }

    // Early in the boot after a power cut the server has no address yet: what may be chosen stays as it was
    const { names } = details(s), booting = { ...host, interfaces: {} };
    assert.ok(names.ips.includes(IP));
    writeFileSync(inData(s, 'https.pfx'), old);
    await writeAnswer(s.l.webFile, { ...newAnswer(newId(), 'cert', new Date()), stopped: true });
    assert.equal(await s.update(['resume'], { host: booting, now: LATE, waitMs: 300 }), 0, s.err.join('\n'));
    assert.deepEqual([answer(s.l).result, details(s).dns, details(s).names], ['interrupted', [FULL], names]);
});
