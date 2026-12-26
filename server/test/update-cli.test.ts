// itemlogistics-update as the wrapper runs it: the commands of cli.ts, then the bundle node/update.mjs itself, built
// here with the command of `npm run build:update` (a normal build, a test build with a throwaway key as
// TEST_UPDATE_KEYS makes it, and a normal build of sources with a throwaway key in a slot) and run with an empty
// environment. Also: the updater's sources import nothing but Node's own modules and each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { printable, run, type Context } from '../src/update/cli.ts';
import { slotEntries } from '../src/update/keys.ts';
import { TRUSTED_KEYS } from '../src/update/trusted-keys.ts';
import { INSTALLED, newKey, signed, trust, VERSION, workFolder, writePackage } from './update-helpers.ts';

const key = newKey('il-2027-1');
const dir = workFolder();
const { path: tarball, manifest } = writePackage(dir);
writeFileSync(`${tarball}.sig.json`, signed(manifest, key));

function context(root: string, keys = trust([key, 'current'])): Context & { output: string[]; errors: string[] } {
    const output: string[] = [];
    const errors: string[] = [];
    return { keys, root, io: { out: (l) => output.push(l), err: (l) => errors.push(l) }, output, errors };
}

/** A root folder with /opt/itemlogistics/current/VERSION, as install.sh leaves it. */
function installed(version: string | null): string {
    const root = join(dir, `root-${version ?? 'none'}`);
    mkdirSync(join(root, 'opt/itemlogistics/current'), { recursive: true });
    if (version) writeFileSync(join(root, 'opt/itemlogistics/current/VERSION'), `${version}\n`);
    return root;
}

test('verify reports what it checked, and refuses with the step', async () => {
    const ok = context(installed(INSTALLED));
    assert.equal(await run(['verify', tarball], ok), 0, ok.errors.join('\n'));
    assert.equal(ok.output[0], `verified: itemlogistics ${VERSION} (commit ${'c'.repeat(40)})`);
    assert.match(ok.output.join('\n'), /signed with il-2027-1 \(current key, fingerprint [0-9a-f]{32}\)/);
    assert.match(ok.output.join('\n'), new RegExp(`installed ${INSTALLED}: the update is newer`));
    assert.match(ok.output.join('\n'), /notes \(de\): Behebt den Scanner\./);
    assert.deepEqual(ok.errors, []);

    const explicit = context(installed(null));
    assert.equal(await run(['verify', tarball, `${tarball}.sig.json`], explicit), 0);
    assert.match(explicit.output.join('\n'), /no installed release found here, so the version order was not checked/);

    const same = context(installed(VERSION));
    assert.equal(await run(['verify', tarball], same), 1);
    assert.deepEqual(same.errors, [`itemlogistics-update: refused (check 4 of 6): ${VERSION} is already installed`]);

    const other = context(installed(INSTALLED), trust([newKey('il-2027-2'), 'current']));
    assert.equal(await run(['verify', tarball], other), 1);
    assert.match(other.errors[0]!, /check 2 of 6\): signed with the key il-2027-1, which this updater does not trust/);
});

test('wrong use exits 2; the unit\'s commands take no argument and find nothing to do', async () => {
    for (const argv of [[], ['verify'], ['verify', 'a', 'b', 'c'], ['verify', '--reinstall', tarball], ['keys', 'x'], ['nonsense'], ['run', 'x'], ['ended', '--now']]) {
        const c = context(installed(null));
        assert.equal(await run(argv, c), 2, argv.join(' '));
        assert.match(c.errors.join('\n'), /^usage: itemlogistics-update verify/);
    }
    const unit = context(installed(null));
    assert.equal(await run(['ended'], unit), 0);
    assert.deepEqual([unit.output, unit.errors], [[], []]);
    const cert = context(installed(null));
    assert.equal(await run(['cert', 'nonsense'], cert), 2);
    assert.match(cert.errors.join('\n'), /^usage: itemlogistics-cert init/);
    const keys = context(installed(null));
    assert.equal(await run(['keys'], keys), 0);
    assert.deepEqual(keys.output.map((l) => JSON.parse(l).keyId), ['il-2027-1']);
});

/** A root whose drop-in (in folder) has the old name of the proxy port, with the new one beside it or not. */
function site(name: string, folder: string, line: string): string {
    const root = join(dir, name);
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, 'hosted.conf'), `[Service]\nEnvironment=${line}\n`);
    return root;
}
const DROP_INS = 'etc/systemd/system/itemlogistics.service.d';
const OLD_NAME = 'INVENTORYSTORE_PROXY_PORT=8080';

test('old-names, which install.sh asks: 0 and no word, or 1 and what to write; the argument is a folder to take over', async () => {
    const asked = async (root: string, ...args: string[]) => {
        const c = context(root);
        return { code: await run(['old-names', ...args], c), out: c.output.join('\n'), err: c.errors.join('\n') };
    };
    const said = /^the setting INVENTORYSTORE_PROXY_PORT has a new name: write ITEMLOGISTICS_PROXY_PORT with the same value beside it in \/.*\/hosted\.conf\./;
    assert.deepEqual(await asked(installed(null)), { code: 0, out: '', err: '' });
    assert.deepEqual(await asked(site('names-both', DROP_INS, `${OLD_NAME} ITEMLOGISTICS_PROXY_PORT=8080`)), { code: 0, out: '', err: '' });
    const alone = await asked(site('names-alone', DROP_INS, OLD_NAME));
    assert.deepEqual([alone.code, alone.err], [1, '']);
    assert.match(alone.out, said);
    const earlier = site('names-earlier', 'earlier.d', OLD_NAME);
    assert.equal((await asked(earlier)).code, 0);
    const taken = await asked(earlier, join(earlier, 'earlier.d'));
    assert.equal(taken.code, 1);
    assert.match(taken.out, said);
    const wrong = await asked(earlier, 'a', 'b');
    assert.equal(wrong.code, 2);
    assert.match(wrong.err, /^usage: itemlogistics-update verify/);
});

test('notes and messages cannot steer the terminal or start a line of their own', async () => {
    assert.equal(printable('ok\u001b[2Jx\u0007\u202e'), 'ok\\u001b[2Jx\\u0007\\u202e');
    assert.equal(printable('line one\nline two'), 'line one\\u000aline two');
    assert.equal(printable('a\r\nb\tc'), 'a\\u000d\\u000ab\tc');
    // Only the signed notes keep their newlines; a carriage return still cannot overwrite a line.
    assert.equal(printable('line one\nline two\rx', { newlines: true }), 'line one\nline two\\u000dx');
    // Marks and zero-width characters that reorder or hide text: LRM, RLM, ALM, ZWSP, ZWNJ, ZWJ, word joiner, BOM.
    assert.equal(printable('a\u200e\u200f\u061c\u200b\u200c\u200d\u2060\ufeffb'),
        'a\\u200e\\u200f\\u061c\\u200b\\u200c\\u200d\\u2060\\ufeffb');
    assert.equal(printable('Grüße, 1 × 2 – ok'), 'Grüße, 1 × 2 – ok');

    // An unsigned .sig.json names its unknown fields in the refusal: a newline there must not forge a result line.
    const forged = join(dir, 'forged.sig.json');
    writeFileSync(forged, JSON.stringify({ ...JSON.parse(signed(manifest, key)), [`x\nverified: itemlogistics ${VERSION}`]: 1 }));
    const c = context(installed(null));
    assert.equal(await run(['verify', tarball, forged], c), 1);
    assert.deepEqual(c.output, []);
    assert.equal(c.errors.length, 1);
    assert.doesNotMatch(c.errors[0]!, /\n/);
    assert.match(c.errors[0]!, /check 1 of 6\): the \.sig\.json has unknown fields: x\\u000averified: itemlogistics/);
});

const serverDir = fileURLToPath(new URL('..', import.meta.url));

/**
 * Builds the updater with the very command of `npm run build:update` (server/package.json), into this test's folder;
 * from another entry when given, plus the extra flags, as node-folder.sh appends its define for a test build.
 */
function bundle(name: string, extra: string[] = [], entry = 'src/update/main.ts'): string {
    const outfile = join(dir, name);
    const script = (JSON.parse(readFileSync(join(serverDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> })
        .scripts['build:update']!;
    const [program, ...args] = script.split(' ');
    assert.equal(program, 'esbuild');
    assert.ok(args.includes('--define:__TEST_UPDATE_KEYS__=undefined'), 'a normal build defines no test keys');
    const result = spawnSync(join(serverDir, 'node_modules/.bin/esbuild'), [
        ...args.map((a) => (a === 'src/update/main.ts' ? entry : a.startsWith('--outfile=') ? `--outfile=${outfile}` : a)),
        '--log-level=warning', ...extra,
    ], { cwd: serverDir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return outfile;
}

/** Runs a bundle the way the wrapper does: env -i, plus the variables given, and Node options before the file. */
const runBundle = (file: string, args: string[], env: Record<string, string> = {}, node: string[] = []) =>
    spawnSync(process.execPath, [...node, file, ...args], { encoding: 'utf8', env });

test('the bundle runs with an empty environment; a test build trusts its test key and reads IL_ROOT', () => {
    const plain = bundle('update.mjs');
    const text = readFileSync(plain, 'utf8');
    assert.doesNotMatch(text, /node_modules/, 'no third-party code');
    assert.doesNotMatch(text, /__TEST_UPDATE_KEYS__/, 'a normal build has no global to look up');
    for (const m of text.matchAll(/^import .* from "([^"]+)";$/gm)) assert.match(m[1]!, /^node:/, m[1]);
    // A normal build trusts exactly the slots of trusted-keys.ts (none until the owner commits the real key).
    const keys = runBundle(plain, ['keys']);
    assert.equal(keys.status, 0);
    const listed = keys.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, string>);
    assert.deepEqual(listed.map((k) => `${k.slot} ${k.keyId}`), slotEntries(TRUSTED_KEYS).map((k) => `${k.slot} ${k.keyId}`));
    assert.doesNotMatch(keys.stderr, /TEST BUILD/);
    const none = runBundle(plain, ['verify', tarball], { IL_ROOT: installed(INSTALLED) });
    assert.equal(none.status, 1);
    assert.match(none.stderr, /check 2 of 6\)/, 'the throwaway key of this test is never trusted by a normal build');

    const testKey = newKey('test-p2');
    const packageDir = join(dir, 'test-build');
    mkdirSync(packageDir);
    const { path, manifest: m } = writePackage(packageDir, VERSION, 'test-signed package');
    writeFileSync(`${path}.sig.json`, signed(m, testKey));
    // As node-folder.sh does it: the script's own define first, the test keys' define after it.
    const testBuild = bundle('update-test.mjs', [`--define:__TEST_UPDATE_KEYS__="test-p2:${testKey.publicKey}"`]);
    const testKeys = runBundle(testBuild, ['keys']);
    assert.match(testKeys.stderr, /THIS IS A TEST BUILD/);
    assert.equal(testKeys.status, 0);
    const { keyId, slot, fingerprint } = JSON.parse(testKeys.stdout.split('\n').filter(Boolean).at(-1)!) as Record<string, string>;
    assert.deepEqual([keyId, slot], ['test-p2', 'test']);
    assert.match(fingerprint!, /^[0-9a-f]{32}$/);

    const good = runBundle(testBuild, ['verify', path], { IL_ROOT: installed(INSTALLED) });
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /^verified: itemlogistics 27\.0115\.0930-il/);
    assert.match(good.stdout, new RegExp(`installed ${INSTALLED}`));
    const older = runBundle(testBuild, ['verify', path], { IL_ROOT: installed('27.0201.0000-il') });
    assert.equal(older.status, 1);
    assert.match(older.stderr, /check 4 of 6\): 27\.0115\.0930-il is older than the installed 27\.0201\.0000-il/);
    // The key of the first tests is not trusted by this build.
    const foreign = runBundle(testBuild, ['verify', tarball], { IL_ROOT: installed(INSTALLED) });
    assert.equal(foreign.status, 1);
    assert.match(foreign.stderr, /il-2027-1, which this updater does not trust \(it trusts (\S+, )*test-p2\)/);
    // As install.sh calls it
    const names = runBundle(testBuild, ['old-names'], { IL_ROOT: site('names-bundle', DROP_INS, OLD_NAME) });
    assert.equal(names.status, 1);
    assert.match(names.stdout, /^the setting INVENTORYSTORE_PROXY_PORT has a new name: /);
    const fine = runBundle(testBuild, ['old-names'], { IL_ROOT: installed(null) });
    assert.deepEqual([fine.status, fine.stdout], [0, '']);
    writeFileSync(path, 'test-signed packagE');
    const tampered = runBundle(testBuild, ['verify', path], { IL_ROOT: installed(INSTALLED) });
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /check 5 of 6\): the sha256 of .* the package was changed/);
});

test('a normal build ignores a global __TEST_UPDATE_KEYS__ set before it runs, and with it IL_ROOT', () => {
    // A normal build of sources whose current slot holds this test's throwaway real key, so verify gets to check 4.
    const sources = join(dir, 'slot-build/src/update');
    mkdirSync(sources, { recursive: true });
    for (const file of readdirSync(join(serverDir, 'src/update'))) {
        let source = readFileSync(join(serverDir, 'src/update', file), 'utf8');
        if (file === 'trusted-keys.ts') {
            source = source.replace(/^( *)current: .*$/m, `$1current: { keyId: '${key.keyId}', publicKey: '${key.publicKey}' },`);
        }
        writeFileSync(join(sources, file), source);
    }
    // The other folders the updater imports from, as they are.
    for (const folder of ['tls', 'db', 'signin']) cpSync(join(serverDir, 'src', folder), join(dir, 'slot-build/src', folder), { recursive: true });
    const slotBuild = bundle('update-slot.mjs', [], join(sources, 'main.ts'));
    const evil = newKey('test-evil');
    const preload = join(dir, 'preload.mjs');
    writeFileSync(preload, `globalThis.__TEST_UPDATE_KEYS__ = ${JSON.stringify(`test-evil:${evil.publicKey}`)};\n`);
    const node = ['--import', pathToFileURL(preload).href];

    const keys = runBundle(slotBuild, ['keys'], {}, node);
    assert.equal(keys.status, 0, keys.stderr);
    assert.deepEqual(keys.stdout.split('\n').filter(Boolean).map((l) => (JSON.parse(l) as Record<string, string>).keyId), [key.keyId]);
    assert.doesNotMatch(keys.stderr, /TEST BUILD/);

    // With IL_ROOT honoured, the same version installed there would be refused at check 4; it is not read.
    const sameInstalled = runBundle(slotBuild, ['verify', tarball], { IL_ROOT: installed(VERSION) }, node);
    assert.doesNotMatch(sameInstalled.stderr, /already installed|TEST BUILD/);
    assert.match(sameInstalled.stdout + sameInstalled.stderr, /verified: itemlogistics|check 4 of 6/);

    // And a package signed with the preloaded key is not trusted.
    const packageDir = join(dir, 'evil');
    mkdirSync(packageDir);
    const { path, manifest: m } = writePackage(packageDir, VERSION, 'evil package');
    writeFileSync(`${path}.sig.json`, signed(m, evil));
    const refused = runBundle(slotBuild, ['verify', path], {}, node);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /check 2 of 6\): signed with the key test-evil, which this updater does not trust \(it trusts il-2027-1\)/);
});

// src/db and src/signin only for the sign-ins carried over a data rollback (update/sessions-carry.ts; the carry file's
// code drops open notifications, db/notify-data.ts) and the note of the audit history (update/audit-note.ts): src/db imports nothing but node: and its own files
// (db-schema-file.test.ts), src/signin/rules.ts nothing but node:.
test('the updater imports only Node\'s modules, its own folder, src/tls and the sign-in rules, carry file and audit note', () => {
    const src = join(serverDir, 'src');
    const folders = [join(src, 'update'), join(src, 'tls')];
    const shared = [join(src, 'db'), join(src, 'db', 'migrations'), join(src, 'signin')];
    const seen = new Set<string>();
    const visit = (file: string): void => {
        if (seen.has(file)) return;
        seen.add(file);
        const source = readFileSync(file, 'utf8');
        for (const m of source.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+'([^']+)'/gm)) {
            const spec = m[1]!;
            if (spec.startsWith('node:')) continue;
            assert.match(spec, /^\.\.?\/([a-z]+\/)?[a-z0-9-]+\.ts$/, `${file} imports ${spec}`);
            const target = resolve(dirname(file), spec);
            assert.ok([...folders, ...shared].includes(dirname(target)), `${file} imports ${spec} from outside the updater's folders`);
            visit(target);
        }
    };
    visit(join(folders[0]!, 'main.ts'));
    const inside = (f: string) => folders.includes(dirname(f));
    assert.deepEqual([...seen].filter(inside).map((f) => f.slice(src.length + 1)).sort(),
        folders.flatMap((f) => readdirSync(f).map((name) => `${f.slice(src.length + 1)}/${name}`)).sort(),
        'every file of src/update and src/tls is part of the updater');
    assert.deepEqual([...seen].filter((f) => !inside(f)).map((f) => f.slice(src.length + 1)).sort(), [
        'db/audit-head-file.ts', 'db/migrations/types.ts', 'db/notify-data.ts', 'db/schema.ts', 'db/search-names.ts', 'db/sessions-carry-file.ts', 'db/signin-data.ts', 'db/sqlite.ts',
        'signin/rules.ts',
    ]);
});
