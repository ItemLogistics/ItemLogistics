// A server with an inbox (docs/offline-updates.md, section 4.3) for the tests of an update from the browser: the test
// root of update-root.ts, requests as the app writes them, and disks that are full or files of somebody else.
import fs from 'node:fs/promises';
import { chmodSync, existsSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, type Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { run, type Context } from '../src/update/cli.ts';
import type { Layout } from '../src/update/paths.ts';
import { requestText, type Answer } from '../src/update/web-files.ts';
import { trust, type TestKey } from './update-helpers.ts';
import { fakeService, makeRoot, migrated, OLD, type Built, type FakeService } from './update-root.ts';

/** An id as the app makes them, another one each time. */
let ids = 0;
export const newId = (): string => (++ids).toString(16).padStart(32, 'a');

/** Makes the inbox as systemd does; the parent closed for others, whatever the umask is. */
export function makeInbox(l: Layout): void {
    chmodSync(l.updateDir, 0o755);
    mkdirSync(l.inbox, { mode: 0o750 });
}

/** The two files of an update under a new id, and the request for it. The id. */
export function ask(l: Layout, built: Built, request: (id: string) => string = requestText): string {
    const id = newId();
    copyFileSync(built.sigPath, join(l.inbox, `${id}.sig.json`));
    copyFileSync(built.path, join(l.inbox, `${id}.tar.gz`));
    writeFileSync(join(l.inbox, 'request'), request(id));
    return id;
}

export const answer = (l: Layout): Answer => JSON.parse(readFileSync(l.webFile, 'utf8')) as Answer;
export const webState = (l: Layout) =>
    JSON.parse(readFileSync(l.webStateFile, 'utf8')) as { until: string; failures: number; blocked: string[] };

/** Every file below folder with its bytes and the time of its last change. */
export const snapshot = (folder: string): unknown[] => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }) : [])
    .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort()
    .map((path) => [path, readFileSync(path, 'base64'), statSync(path, { bigint: true }).ctimeNs]);

export interface Web {
    readonly l: Layout;
    readonly fake: FakeService;
    readonly out: string[];
    readonly err: string[];
    /** More of the context for the next runs. */
    extra: Partial<Context>;
    run(...argv: string[]): Promise<number>;
    /** The calls that stop or start the app, and the unit that watches the inbox. */
    app(): string[];
    unwatched(): boolean;
    /** Forgets the pause after the last run. */
    later(): void;
}

/** A server that runs OLD, with an inbox and a new version that migrates the database at its start. */
export function webServer(dir: string, key: TestKey, port: number): Web {
    const { l } = makeRoot(dir);
    makeInbox(l);
    const fake = fakeService(l, port);
    fake.onStart = (v) => {
        if (v === OLD) return;
        writeFileSync(join(l.data, 'inventory.db'), migrated(v));
        rmSync(join(l.data, 'inventory.db-wal'), { force: true });
    };
    const w: Web = {
        l, fake, out: [], err: [], extra: {},
        run: (...argv) => run(argv, {
            keys: trust([key, 'test']), root: l.root, systemctl: fake.sc, selftest: async () => true, waitMs: 300,
            io: { out: (line) => w.out.push(line), err: (line) => void (line.includes('THIS IS A TEST BUILD') || w.err.push(line)) }, ...w.extra,
        }),
        app: () => fake.calls.filter((c) => /^(stop|start|restart)\b.* itemlogistics(\.service)?$/.test(c)),
        unwatched: () => fake.calls.includes('stop --no-block itemlogistics-update.path'),
        later: () => {
            if (existsSync(l.webStateFile)) writeFileSync(l.webStateFile, JSON.stringify({ format: 1, ...webState(l), until: null }));
        },
    };
    return w;
}

const enospc = (): Error => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });

/** While the test runs, a file written whole whose text matches cannot be written: the disk is full. */
export async function fullDisk(t: TestContext, probe: string, text: RegExp): Promise<void> {
    const handle = await fs.open(probe, 'w');
    const proto = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const real = proto.writeFile;
    t.mock.method(proto, 'writeFile', function (this: FileHandle, data: string, ...rest: []) {
        return text.test(String(data)) ? Promise.reject(enospc()) : real.call(this, data, ...rest);
    });
}

/** Calls act once, at the first read from an open file for which when() says so. */
export async function atRead(t: TestContext, probe: string, when: () => boolean, act: () => void): Promise<void> {
    const handle = await fs.open(probe, 'w');
    const proto = Object.getPrototypeOf(handle) as { read(...args: unknown[]): Promise<unknown> };
    await handle.close();
    const real = proto.read;
    let done = false;
    t.mock.method(proto, 'read', function (this: FileHandle, ...args: unknown[]) {
        if (!done && when()) {
            done = true;
            act();
        }
        return real.apply(this, args);
    });
}

/** While the test runs, open files for which other() says so belong to another user. */
export async function othersFile(t: TestContext, probe: string, other: (size: number) => boolean): Promise<void> {
    const handle = await fs.open(probe, 'w');
    const proto = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const real = proto.stat;
    t.mock.method(proto, 'stat', async function (this: FileHandle) {
        const stat = await real.call(this) as Stats;
        if (other(stat.size)) stat.uid += 1;
        return stat;
    });
}

/** While the test runs, a function of node:fs/promises fails for the paths that match. */
export function failing(t: TestContext, name: 'unlink' | 'rename' | 'lstat' | 'open' | 'rm', path: RegExp, code: string): void {
    const real = fs[name] as (path: string, ...rest: unknown[]) => Promise<unknown>;
    t.mock.method(fs, name, (first: string, ...rest: unknown[]) => (path.test(String(first))
        ? Promise.reject(Object.assign(new Error(`${code}: injected, ${name} '${first}'`), { code })) : real(first, ...rest)));
    syncBuiltinESMExports();
    t.after(() => {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    });
}
