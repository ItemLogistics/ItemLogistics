// The log file of `server.mjs start` (hosting/log-file.ts, #65 step 12g): its place and the one it falls back to, the layout,
// the sizes, the priorities for the journal, and that neither a full disk nor a folder nobody may write to stops anything.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, test } from 'node:test';
import { fileLine, logFileIn, MAX_BYTES, openLogFile, toJournal } from '../src/hosting/log-file.ts';
import { log, writeLogWith } from '../src/log.ts';
import { tempFolder } from './db-helpers.ts';

afterEach(() => writeLogWith());

/** The log open below root (ITEMLOGISTICS_LOG_DIR) or data/logs, with what went to stdout and stderr. */
function opened(root: string | undefined, dataDir: string, maxBytes = MAX_BYTES) {
    const out: string[] = [];
    const err: string[] = [];
    const file = openLogFile({ env: { ITEMLOGISTICS_LOG_DIR: root }, dataDir, maxBytes, out: (text) => void out.push(text), err: (text) => void err.push(text) });
    return { file, out, err, lines: () => readFileSync(file, 'utf8').split('\n').slice(0, -1) };
}

test('a line in the file is the time in UTC, the level and the JSON line of stdout', (t) => {
    const folder = tempFolder(t);
    const { file, out, err, lines } = opened(` ${folder} `, '/nowhere');
    assert.equal(file, join(folder, 'itemlogistics/itemlogistics.log'));
    log('info', 'ready', { port: 5050 });
    log('warn', 'two\nlines');
    log('error', 'a "quote"', { ok: false });
    log('debug', 'not written');
    assert.equal(out.length, 3);
    assert.deepEqual(lines().map((line) => line.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /, '').replace(/"time":"[^"]+",/, '')), [
        'INFO  [main] server - {"level":"info","msg":"ready","port":5050}',
        'WARN  [main] server - {"level":"warn","msg":"two\\nlines"}',
        'ERROR [main] server - {"level":"error","msg":"a \\"quote\\"","ok":false}',
    ]);
    for (const [i, line] of lines().entries()) {
        const json = out[i]!.trimEnd();
        assert.ok(line.endsWith(` - ${json}`), 'the same JSON');
        assert.ok(line.startsWith((JSON.parse(json) as { time: string }).time), 'the same time');
    }
    assert.deepEqual(err, []);
    assert.equal(fileLine(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 6)), 'info', '{}'), '2026-01-02T03:04:05.006Z INFO  [main] server - {}\n');
});

test('a second start goes on in the same file', (t) => {
    const folder = tempFolder(t);
    opened(folder, folder);
    log('info', 'first');
    const { lines } = opened(folder, folder);
    log('info', 'second');
    assert.deepEqual(lines().map((line) => /"msg":"(\w+)"/.exec(line)![1]), ['first', 'second']);
});

test('at its size the file becomes .1, .1 becomes .2, and .2 goes', (t) => {
    const folder = tempFolder(t);
    const { file, err } = opened(folder, folder, 200);
    const holds = (name: string): string[] => (existsSync(name) ? [...readFileSync(name, 'utf8').matchAll(/"n":(\d+)/g)].map((m) => m[1]!) : []);
    // One line is over 100 bytes, two reach the size
    for (let n = 1; n <= 8; n++) log('info', 'a line of the log', { n });
    assert.deepEqual([`${file}.2`, `${file}.1`, file].map(holds), [['3', '4'], ['5', '6'], ['7', '8']]);
    assert.deepEqual(err, []);
    assert.equal(MAX_BYTES, 524_288_000);
});

test('a file that cannot be rolled goes on growing, and stderr says it once', (t) => {
    const folder = tempFolder(t);
    const { file, err, lines } = opened(folder, folder, 200);
    mkdirSync(`${file}.1/x`, { recursive: true });
    mkdirSync(`${file}.2/x`, { recursive: true });
    for (let n = 1; n <= 5; n++) log('info', 'a line of the log', { n });
    assert.equal(lines().length, 5);
    assert.equal(err.length, 1);
    assert.match(err[0]!, /^the log file .*itemlogistics\.log is full and cannot be renamed \(.+\); it goes on growing\n$/);
});

test('a folder that cannot be written: the log goes to the data folder, and stderr says so once', (t) => {
    const folder = tempFolder(t);
    const blocked = join(folder, 'a-file');
    writeFileSync(blocked, '');
    // Below a file, below a system folder, and a log file that is a folder
    mkdirSync(logFileIn(join(folder, 'taken')), { recursive: true });
    for (const [i, root] of [blocked, '/proc/none', join(folder, 'taken')].entries()) {
        const data = join(folder, `data${i}`);
        const { file, err, lines } = opened(root, data);
        assert.equal(file, join(data, 'logs/itemlogistics/itemlogistics.log'), root);
        log('info', 'here');
        log('info', 'again');
        assert.equal(lines().length, 2);
        assert.equal(err.length, 1);
        assert.ok(err[0]!.startsWith(`the log file ${logFileIn(root)} cannot be written (`), err[0]);
    }
});

test('no folder can be written: stdout goes on, and the file follows once it can be made', (t) => {
    const folder = tempFolder(t);
    const data = join(folder, 'data');
    writeFileSync(data, '');
    const { file, out, err, lines } = opened('/proc/none', data);
    for (const text of ['one', 'two']) log('info', text);
    assert.equal(out.length, 2);
    assert.equal(err.length, 2, 'one line for the first place, one for the second');
    rmSync(data);
    log('info', 'three');
    log('info', 'four');
    assert.ok(file.startsWith(data));
    assert.deepEqual(lines().filter((line) => line !== '').map((line) => /"msg":"(\w+)"/.exec(line)![1]), ['three', 'four']);
    assert.equal(err.length, 2);
});

test('a full disk: stdout goes on, stderr says it once, and the file goes on when there is room', (t) => {
    const folder = tempFolder(t);
    const file = logFileIn(folder);
    mkdirSync(dirname(file), { recursive: true });
    symlinkSync('/dev/full', file);
    const { out, err, lines } = opened(folder, join(folder, 'data'));
    for (const text of ['one', 'two', 'three']) log('warn', text);
    assert.equal(out.length, 3);
    assert.equal(err.length, 1);
    assert.match(err[0]!, /cannot be written \(ENOSPC.*\); the log goes on without it\n$/);
    rmSync(file);
    log('info', 'four');
    log('info', 'five');
    assert.deepEqual(lines().map((line) => /"msg":"(\w+)"/.exec(line)?.[1]), [undefined, 'four', 'five'], 'a line of its own after one that was cut');
    rmSync(file);
    symlinkSync('/dev/full', file);
    log('info', 'six');
    assert.equal(err.length, 2, 'told again');
});

test('a file or folder that was taken away is made again', (t) => {
    const folder = tempFolder(t);
    const { file, err, lines } = opened(folder, folder);
    log('info', 'one');
    rmSync(join(folder, 'itemlogistics'), { recursive: true });
    log('info', 'two');
    assert.equal(lines().length, 1);
    assert.ok(statSync(file).isFile());
    assert.deepEqual(err, []);
});

test('only the stream that systemd opened gets priorities', (t) => {
    const file = join(tempFolder(t), 'stream');
    const fd = openSync(file, 'w');
    t.after(() => closeSync(fd));
    const { dev, ino } = fstatSync(fd);
    assert.equal(toJournal({ JOURNAL_STREAM: `${dev}:${ino}` }, fd), true);
    for (const stream of [undefined, '', `${dev}:${ino + 1}`, `${dev}:${ino} `]) assert.equal(toJournal({ JOURNAL_STREAM: stream }, fd), false, String(stream));
    assert.equal(toJournal({ JOURNAL_STREAM: `${dev}:${ino}` }, 1_000_000), false);
});

test('under systemd each line of stdout begins with its priority; the last line before a kill is in the file', async (t) => {
    const folder = tempFolder(t);
    const program = join(folder, 'program.mjs');
    const src = (name: string): string => JSON.stringify(new URL(`../src/${name}`, import.meta.url).href);
    writeFileSync(program, `import { openLogFile } from ${src('hosting/log-file.ts')};
import { log } from ${src('log.ts')};
openLogFile({ env: process.env, dataDir: ${JSON.stringify(folder)} });
for (const level of ['debug', 'info', 'warn', 'error']) log(level, level);
process.kill(process.pid, 'SIGKILL');
`);
    const fd = openSync(join(folder, 'journal'), 'w');
    t.after(() => closeSync(fd));
    const { dev, ino } = fstatSync(fd);
    const child = spawn(process.execPath, [program], { env: { ...process.env, ITEMLOGISTICS_LOG_DIR: '/proc/none', JOURNAL_STREAM: `${dev}:${ino}` }, stdio: ['ignore', fd, fd] });
    await new Promise((resolve) => child.once('exit', resolve));
    const lines = readFileSync(join(folder, 'journal'), 'utf8').split('\n').slice(0, -1);
    assert.deepEqual(lines.map((line) => line.replace(/"time":"[^"]+",/, '').replace(/cannot.*/, '')), [
        '<4>the log file /proc/none/itemlogistics/itemlogistics.log ', '<6>{"level":"info","msg":"info"}',
        '<4>{"level":"warn","msg":"warn"}', '<3>{"level":"error","msg":"error"}',
    ]);
    const written = readFileSync(logFileIn(join(folder, 'logs')), 'utf8').split('\n').slice(0, -1);
    assert.deepEqual(written.map((line) => line.slice(25, 31)), ['INFO  ', 'WARN  ', 'ERROR ']);
});

for (const broken of ['a full disk', 'a reader that is gone'])
    test(`neither the log file nor stderr can be written (${broken}): the server goes on, and stdout has every line`, async (t) => {
        const folder = tempFolder(t);
        const program = join(folder, 'program.mjs');
        const src = (name: string): string => JSON.stringify(new URL(`../src/${name}`, import.meta.url).href);
        // It begins once stdin ends. An error of stderr comes after the write, so each step leaves time for it.
        writeFileSync(program, `import { setImmediate as turn } from 'node:timers/promises';
import { openLogFile } from ${src('hosting/log-file.ts')};
import { log } from ${src('log.ts')};
for await (const _ of process.stdin);
openLogFile({ env: { ITEMLOGISTICS_LOG_DIR: '/proc/none' }, dataDir: '/proc/none' });
for (const text of ['one', 'two', 'three']) {
    for (let i = 0; i < 5; i++) await turn();
    log('info', text);
}
for (let i = 0; i < 5; i++) await turn();
`);
        const full = broken === 'a full disk' ? openSync('/dev/full', 'w') : null;
        const child = spawn(process.execPath, [program], { stdio: ['pipe', 'pipe', full ?? 'pipe'] });
        if (full !== null) closeSync(full);
        const ended = once(child, 'close');
        let out = '';
        child.stdout!.setEncoding('utf8').on('data', (text: string) => void (out += text));
        if (child.stderr) {
            const closed = once(child.stderr, 'close');
            child.stderr.destroy();
            await closed;
        }
        child.stdin!.end();
        assert.deepEqual(await ended, [0, null]);
        assert.deepEqual([...out.matchAll(/"msg":"(\w+)"/g)].map((m) => m[1]), ['one', 'two', 'three']);
    });
