// Tests for the Node part of the Windows installer (#65 step 3e), without building it: node-folder.sh lays out the
// folder for both targets, build-installer.sh and build-local-installer.ps1 use the same pin and names, and setup.iss
// installs every file of the folder by name, stops Node before it replaces files and keeps the data on uninstall.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const folderScript = read('.forgejo/scripts/node-folder.sh');
const buildScript = read('.forgejo/scripts/build-installer.sh');
const localBuild = read('build-local-installer.ps1');
const setup = read('installer/setup.iss');
const fetchNode = read('.forgejo/scripts/fetch-node.sh');
const translations = readdirSync(join(root, 'src/InventoryStore.Application/Localization')).filter((f) => f.endsWith('.json'));

// The lines of one [Section] of setup.iss, without comments and empty lines.
function section(name) {
    const lines = setup.split(/\r?\n/);
    const start = lines.indexOf(`[${name}]`);
    assert.notEqual(start, -1, `setup.iss has no [${name}]`);
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => /^\[\w+\]$/.test(line));
    return rest.slice(0, end === -1 ? undefined : end).filter((line) => line.trim() !== '' && !line.startsWith(';'));
}

// The body of a [Code] function or procedure, up to the first "end;" at the start of a line.
function routine(name) {
    const match = setup.match(new RegExp(`^(?:function|procedure) ${name}\\b[\\s\\S]*?^end;$`, 'm'));
    assert.ok(match, `setup.iss has no ${name}`);
    return match[0];
}

test('node-folder.sh refuses an unknown target and an existing folder before it downloads anything', () => {
    const work = mkdtempSync(join(tmpdir(), 'node-folder-'));
    try {
        const run = (...args) => spawnSync('sh', ['.forgejo/scripts/node-folder.sh', ...args], { cwd: root, encoding: 'utf8' });
        const unknown = run(join(work, 'new'), 'win-arm64');
        assert.notEqual(unknown.status, 0);
        assert.match(unknown.stderr, /usage/);
        const existing = run(work, 'win-x64');
        assert.notEqual(existing.status, 0);
        assert.match(existing.stderr, /already exists/);
        assert.doesNotMatch(existing.stderr + unknown.stderr, /downloading/);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});

test('node-folder.sh takes the Node program of the pin and names it per target', () => {
    assert.match(folderScript, /^ {2}linux-x64\) program=node ;;$/m);
    assert.match(folderScript, /^ {2}win-x64\) program=ItemLogistics\.Node\.exe ;;$/m);
    assert.match(folderScript, /fetch-node\.sh linux-x64\.tar\.gz\)/, 'the bundle is built with the pinned Linux Node');
    assert.match(folderScript, /win-x64\) source=\$\(sh \.forgejo\/scripts\/fetch-node\.sh win-x64\/node\.exe\)/);
    assert.match(folderScript, /cp "\$node_dir\/LICENSE" "\$tmp\/server\/dist\/server\.mjs" "\$dir\/"/);
    assert.match(folderScript, /cp src\/InventoryStore\.Application\/Localization\/\*\.json "\$dir\/texts\/"/);
    assert.match(folderScript, /cmp -s "\$dir\/\$program" "\$source"/, 'the shipped program is checked against the pin');
});

test('the installer build and the Linux package build their node/ folder the same way', () => {
    assert.match(buildScript, /^sh \.forgejo\/scripts\/node-folder\.sh publish\/node win-x64$/m);
    assert.match(buildScript,
        /^sh \.forgejo\/scripts\/set-node-paths\.sh publish\/app\/appsettings\.json node\/ItemLogistics\.Node\.exe node\/server\.mjs$/m);
    const pack = read('.forgejo/scripts/package-linux.sh');
    assert.match(pack, /^sh \.forgejo\/scripts\/node-folder\.sh "\$tmp\/node" linux-x64$/m);
});

test('setup.iss installs every file of the node folder by name, where appsettings.json looks for it', () => {
    const expected = ['ItemLogistics.Node.exe', 'LICENSE', 'server.mjs', ...translations.map((f) => `texts\\${f}`)];
    assert.ok(translations.includes('de.json'));
    const nodeLines = section('Files').filter((line) => line.includes('publish\\node'));
    const listed = nodeLines.map((line) => {
        const match = line.match(/^Source: "\.\.\\publish\\node\\([^"]+)"; DestDir: "([^"]+)"; Flags: ignoreversion$/);
        assert.ok(match, `unexpected [Files] line: ${line}`);
        const [, file, dest] = match;
        assert.ok(!/[*?]/.test(file), `a wildcard would not fail on a missing file: ${line}`);
        const folder = file.includes('\\') ? `\\${file.slice(0, file.lastIndexOf('\\'))}` : '';
        assert.equal(dest, `{app}\\node${folder}`, line);
        return file;
    });
    assert.deepEqual([...listed].sort(), [...expected].sort());
    assert.match(buildScript, /node\/ItemLogistics\.Node\.exe node\/server\.mjs/);
    // The node files come before the wildcard line of the app's files.
    const files = section('Files');
    const appWildcard = files.findIndex((line) => line.startsWith('Source: "..\\publish\\app\\*"'));
    assert.ok(appWildcard >= 0, 'setup.iss installs the app with a wildcard line');
    for (const line of nodeLines) assert.ok(files.indexOf(line) < appWildcard, `after the app's wildcard: ${line}`);
});

test('setup.iss never deletes the node folder as a whole', () => {
    // Setup cannot bring back what [InstallDelete] removed: a cancelled or failed update would leave the app without
    // Node. A file that is no longer shipped is removed on its own (Type: files).
    for (const line of section('InstallDelete')) {
        assert.match(line, /^Type: files; Name: "[^"*?]+"$/, `only single files are deleted: ${line}`);
    }
    assert.ok(!section('InstallDelete').some((line) => /filesandordirs|delaftercopy|dirifempty/.test(line)));
    assert.doesNotMatch(setup, /filesandordirs;\s*Name: "\{app\}\\node/i);
});

test('setup.iss stops the service, the tray and Node before it replaces files, and before the Restart Manager check', () => {
    const prepare = routine('PrepareToInstall');
    const net = prepare.indexOf("'stop InventoryStore'");
    const tray = prepare.indexOf("'/F /IM InventoryStore.Tray.exe'");
    const node = prepare.indexOf("'/F /IM ItemLogistics.Node.exe'");
    assert.ok(net > 0 && tray > net && node > net, 'service first, then the tray and Node');
    assert.match(prepare, /Result := '';/, 'an empty result lets Setup go on');
    assert.doesNotMatch(routine('CurStepChanged'), /stop InventoryStore|taskkill/, 'no second stop at ssInstall');
    // A cancelled or failed install starts the service that it stopped again.
    assert.match(routine('DeinitializeSetup'), /if ServiceStopped and not FilesInstalled then[\s\S]*'start InventoryStore'/);
});

test('uninstalling stops the service, then Node, and keeps the data', () => {
    const run = section('UninstallRun');
    const at = (text) => run.findIndex((line) => line.includes(text));
    assert.ok(at('"stop InventoryStore"') >= 0);
    assert.ok(at('/F /IM ItemLogistics.Node.exe') > at('"stop InventoryStore"'), 'Node is ended after the service stopped');
    assert.ok(at('"delete InventoryStore"') > at('/F /IM ItemLogistics.Node.exe'));
    assert.ok(!/DelTree|usPostUninstall/.test(setup), 'nothing in [Code] deletes the data');
    assert.deepEqual(section('UninstallDelete'), ['Type: dirifempty; Name: "{commonappdata}\\InventoryStore"']);
});

test('every [UninstallRun] entry has its own RunOnceId', () => {
    // An entry is one line, or several joined by a trailing backslash.
    const entries = section('UninstallRun').join('\n').split(/(?<!\\)\n/);
    assert.ok(entries.length >= 3);
    const ids = entries.map((entry) => {
        const id = entry.match(/RunOnceId: "([^"]+)"/)?.[1];
        assert.ok(id, `no RunOnceId: ${entry}`);
        return id;
    });
    assert.equal(new Set(ids).size, ids.length, 'the RunOnceIds differ');
});

test('build-local-installer.ps1 uses the pin of fetch-node.sh and the same layout', () => {
    // The two patterns of the script, in JavaScript: they must find the pin in fetch-node.sh.
    const version = localBuild.match(/'\(\?m\)\^NODE_VERSION=([^']+)'/)?.[1];
    const sha = localBuild.match(/'\(\?m\)\^SHA256_WIN_X64_ZIP=([^']+)'/)?.[1];
    const exeSha = localBuild.match(/'\(\?m\)\^SHA256_WIN_X64_NODE_EXE=([^']+)'/)?.[1];
    assert.ok(version && sha && exeSha, 'the script reads NODE_VERSION, SHA256_WIN_X64_ZIP and SHA256_WIN_X64_NODE_EXE');
    assert.equal(fetchNode.match(new RegExp(`^NODE_VERSION=${version}`, 'm'))?.[1],
        fetchNode.match(/^NODE_VERSION=(\S+)$/m)?.[1]);
    assert.equal(fetchNode.match(new RegExp(`^SHA256_WIN_X64_ZIP=${sha}`, 'm'))?.[1],
        fetchNode.match(/^SHA256_WIN_X64_ZIP=(\S+)$/m)?.[1]);
    assert.equal(fetchNode.match(new RegExp(`^SHA256_WIN_X64_NODE_EXE=${exeSha}`, 'm'))?.[1],
        fetchNode.match(/^SHA256_WIN_X64_NODE_EXE=(\S+)$/m)?.[1]);
    assert.match(localBuild, /Get-FileHash -Algorithm SHA256 \$part/);
    // It ships the standalone win-x64/node.exe, as node-folder.sh does; the zip's node.exe is a different build and
    // only runs npm.
    assert.match(localBuild, /Get-PinnedNodeFile \$version 'win-x64\/node\.exe' \$exeSha256/);
    assert.match(localBuild, /Invoke-WebRequest -UseBasicParsing -Uri "https:\/\/nodejs\.org\/dist\/v\$Version\/\$Remote"/);
    assert.match(localBuild, /Copy-Item \$node\.Exe "\$Target\\ItemLogistics\.Node\.exe"/);
    assert.match(localBuild, /\(Get-FileHash -Algorithm SHA256 "\$Target\\ItemLogistics\.Node\.exe"\)\.Hash -ne \$node\.ExeSha256/);
    assert.doesNotMatch(localBuild, /Copy-Item "\$nodeDir\\node\.exe"/, 'not the node.exe of the zip');
    assert.match(localBuild, /Copy-Item src\\InventoryStore\.Application\\Localization\\\*\.json "\$Target\\texts"/);
    assert.match(localBuild, /New-NodeFolder \(Join-Path \$PSScriptRoot 'publish\\node'\)/);
    // The same two lines that set-node-paths.sh writes.
    assert.ok(localBuild.includes(`'  "ITEMLOGISTICS_NODE_EXE": "node/ItemLogistics.Node.exe",'`));
    assert.ok(localBuild.includes(`'  "ITEMLOGISTICS_NODE_SERVER": "node/server.mjs",'`));
});
