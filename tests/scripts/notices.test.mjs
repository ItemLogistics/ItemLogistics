// NOTICES.md names everything the release package brings along from others, with its version and licence: the npm packages in
// server.mjs, Node, the libraries of the pages and Swagger UI. Read from the repository, nothing is installed for it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { NAME as SOURCE_ARCHIVE } from '../../tools/source-archive.mjs';

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** The entry of a heading, up to the next heading; '' without one. */
function entry(notices, heading) {
    const at = new RegExp(`^#{2,3} ${escaped(heading)}$`, 'm').exec(notices);
    if (at === null) return '';
    const rest = notices.slice(at.index + at[0].length);
    const next = rest.search(/^#{1,3} /m);
    return next === -1 ? rest : rest.slice(0, next);
}

/** The npm packages in the bundle: the dependencies of server/package-lock.json and what they need in turn. */
function bundled(lock) {
    const found = new Map();
    const walk = (names, from) => {
        for (const name of names) {
            // As Node resolves it: the innermost node_modules first
            let folder = from;
            while (lock.packages[`${folder}node_modules/${name}`] === undefined && folder !== '') {
                folder = folder.slice(0, Math.max(0, folder.lastIndexOf('node_modules/', folder.length - 2)));
            }
            const path = `${folder}node_modules/${name}`;
            const info = lock.packages[path];
            if (info === undefined || found.has(path)) continue; // an optional peer that is not installed
            found.set(path, { name, version: info.version, licence: info.license });
            walk(Object.keys({ ...info.dependencies, ...info.optionalDependencies, ...info.peerDependencies }), `${path}/`);
        }
    };
    walk(Object.keys(lock.packages[''].dependencies), '');
    return [...found.values()];
}

/** What is wrong with the entries of these packages. */
const missing = (notices, packages) => packages.flatMap(({ name, version, licence }) => {
    const text = entry(notices, name);
    if (text === '') return [`${name}: no entry`];
    return [
        ...(new RegExp(`Version ${escaped(version)}[\\s,]`).test(text) ? [] : [`${name}: not version ${version}`]),
        ...(new RegExp(`\\*\\*License:\\*\\* \\[?${escaped(licence)}\\b(?!-)`).test(text) ? [] : [`${name}: not licence ${licence}`]),
        ...(text.includes('**Copyright**') ? [] : [`${name}: no copyright`]),
    ];
});

const NOTICES = read('NOTICES.md');
const LOCK = JSON.parse(read('server/package-lock.json'));

/** An optional part of pg that the build leaves out of node/postgres.mjs (node-folder.sh checks it). */
const LEFT_OUT = 'pg-cloudflare';

test('every npm package in the bundle has an entry with its version, licence and copyright', () => {
    const packages = bundled(LOCK).filter((p) => p.name !== LEFT_OUT);
    for (const name of Object.keys(LOCK.packages[''].dependencies)) assert.ok(packages.some((p) => p.name === name), name);
    assert.deepEqual(missing(NOTICES, packages), []);
});

test('a package without an entry, or with an old one, is found', () => {
    const lock = { packages: {
        '': { dependencies: { a: '1.0.0' }, devDependencies: { tool: '1.0.0' } },
        'node_modules/a': { version: '1.0.0', license: 'MIT', dependencies: { b: '^2.0.0' }, peerDependencies: { absent: '*' } },
        'node_modules/a/node_modules/b': { version: '2.0.0', license: 'MIT', dependencies: { c: '^1.0.0' } },
        'node_modules/b': { version: '1.0.0', license: 'MIT', dev: true },
        'node_modules/c': { version: '1.5.0', license: 'ISC' },
        'node_modules/tool': { version: '1.0.0', license: 'MIT', dev: true },
    } };
    assert.deepEqual(bundled(lock).map((p) => `${p.name} ${p.version}`), ['a 1.0.0', 'b 2.0.0', 'c 1.5.0']);
    const text = '### a\n\nVersion 1.0.0.5, x\n\n**Copyright** x\n**License:** [MIT-0](#x)\n\n### b\n\nVersion 2.0.0, x\n\n**Copyright** x\n**License:** [MIT](#x)\n';
    assert.deepEqual(missing(text, bundled(lock)), ['a: not version 1.0.0', 'a: not licence MIT', 'c: no entry']);
});

/** What is wrong with the entries of the libraries of the pages, which have no licence in a lock file. */
const missingLibraries = (notices, names) => names.flatMap((name) => {
    const text = entry(notices, name);
    return [
        ...(/Version \d+\.\d+\.\d+/.test(text) ? [] : [`${name}: no version`]),
        ...(text.includes(`\`wwwroot/lib/${name}\``) ? [] : [`${name}: no folder`]),
        ...(/^\*\*Copyright\*\* \S/m.test(text) ? [] : [`${name}: no copyright`]),
        ...(/^\*\*License:\*\* \S/m.test(text) ? [] : [`${name}: no licence`]),
    ];
});

test('Node and every library of the pages have an entry with version, copyright and licence', () => {
    const node = /^NODE_VERSION=(\S+)$/m.exec(read('.forgejo/scripts/fetch-node.sh'))[1];
    assert.match(entry(NOTICES, 'Node.js'), new RegExp(`Version ${escaped(node)}, `));
    const libraries = readdirSync(new URL('../../server/wwwroot/lib', import.meta.url));
    assert.ok(libraries.length >= 5);
    assert.deepEqual(missingLibraries(NOTICES, libraries), []);
    // Each of them is missed without its copyright line
    for (const name of libraries) {
        const text = entry(NOTICES, name);
        const without = NOTICES.replace(text, () => text.replace(/^\*\*Copyright\*\*.*\n/m, ''));
        assert.deepEqual(missingLibraries(without, libraries), [`${name}: no copyright`]);
    }
});

test('the barcode reader names its authors, its exact sources and the archive that holds them', () => {
    const text = entry(NOTICES, 'zbar-wasm').replace(/\s+/g, ' ');
    const [, line] = /\*\*Copyright\*\* (.*?) \*\*License:\*\* LGPL-2\.1 or later/.exec(text);
    for (const name of ['2007-2011 Jeff Brown', '1999-2009 Timothy B. Terriberry', '1994-2008 The Xiph.Org Foundation', '1991-1995 Henry Minsky', 'F. Kasper'])
        assert.ok(line.includes(name), name);
    const [, version] = /Version (\d+\.\d+\.\d+)/.exec(text);
    for (const part of [`\`zbar-wasm-${version}-source.tar.gz\``, `zbar-wasm ${version}, commit c04ab59682681e27a24b36b36084806437a5d224 of https://github.com/undecaf/zbar-wasm.`,
        'https://linuxtv.org/downloads/zbar/zbar-0.23.90.tar.gz']) assert.ok(text.includes(part), part);
    // tools/source-archive.mjs makes this file, tools/publish-release.mjs reads its checksum here
    assert.equal(SOURCE_ARCHIVE, `zbar-wasm-${version}-source.tar.gz`);
    assert.match(text, new RegExp(`\`${escaped(SOURCE_ARCHIVE)}\` \\(SHA-256 \`[0-9a-f]{64}\`\\)`));
    for (const part of ['Emscripten 3.1.44', '2010-2014 Emscripten authors', '2005-2020 Rich Felker, et al.', 'compiler-rt of LLVM']) assert.ok(text.includes(part), part);
});

test('.NET, which parts of the server follow, has an entry with the files that do', () => {
    const text = entry(NOTICES, '.NET'), files = [...text.matchAll(/`(server\/src\/[^`]+)`/g)].map(([, file]) => file);
    assert.equal(files.length, 2);
    for (const file of files) assert.match(read(file), /\.NET/, file);
    for (const part of ['**Copyright** (c) .NET Foundation and Contributors', '**License:** [MIT](#mit-licence)']) assert.ok(text.includes(part), part);
});

/** The versions that the files of a library say in their first lines. */
const VERSIONS = [
    ['bootstrap', 'css/bootstrap.min.css', /Bootstrap +v(\S+)/],
    ['bootstrap', 'js/bootstrap.bundle.min.js', /Bootstrap +v(\S+)/],
    ['bootstrap-icons', 'font/bootstrap-icons.min.css', /Bootstrap Icons v(\S+)/],
    ['jsbarcode', 'JsBarcode.all.min.js', /JsBarcode v(\S+)/],
];

/** Files that do not say their version, or not what is in them. */
const FILES = {
    'server/wwwroot/lib/qrcode/qrcode.js': 'ba588dfaf738bf8980e5da3b680ab1ce3f205af7577454c16f9c0506fe744df4',
    'server/wwwroot/lib/zbar-wasm/index.js': '31ba69c462230c7c7333e5eb75fb3d694b2c8b4ac8430dd7f9f74a62cf92160a',
    'server/wwwroot/lib/zbar-wasm/zbar.wasm': '438f95e4b5d122c4c2a8da2b72ad19faa4ba4e541f473dcae0371e4cfc8159ee',
    'server/api-docs/swagger-ui-bundle.js': '36eeb4d5640b9c036b1d0f854499af1cceebbdb260b790a03a18be5e8488fbf5',
    'server/api-docs/swagger-ui-standalone-preset.js': '5243d492e14505e0cab87ac8b0195d0e615943e651743b2b698450a46eb470be',
    'server/api-docs/swagger-ui.css': 'ff25647c497a0084f764e2683fad8c8092954c5f1bf090a7f0e7f5c8aad1e6c7',
};

test('the libraries of the pages have the version of their files', () => {
    const covered = new Set(Object.keys(FILES).map((path) => /wwwroot\/lib\/([^/]+)/.exec(path)?.[1]));
    for (const [name, file, version] of VERSIONS) {
        const [, found] = version.exec(read(`server/wwwroot/lib/${name}/${file}`).slice(0, 300));
        assert.match(entry(NOTICES, name), new RegExp(`Version ${escaped(found)}[\\s,]`), `${name}/${file} is version ${found}`);
        covered.add(name);
    }
    for (const name of readdirSync(new URL('../../server/wwwroot/lib', import.meta.url))) assert.ok(covered.has(name), `${name}: no version checked`);
});

// A new Swagger UI: its npm package swagger-ui-dist lists the parts in log.bundle-sizes.swagger-ui.txt (its source maps can be
// of an older build), the package-lock.json of swagger-ui at that version has their versions
test('a changed library or Swagger UI needs a look at its entry', () => {
    for (const [path, hash] of Object.entries(FILES)) {
        assert.equal(sha256(readFileSync(new URL(`../../${path}`, import.meta.url))), hash, `${path} changed: correct NOTICES.md, then this hash`);
    }
});

test('Swagger UI has an entry with its version and the parts in its files', () => {
    const [, version] = /UI_VERSION = '([^']+)'/.exec(read('server/src/front/api-docs.ts'));
    const text = entry(NOTICES, 'Swagger UI');
    assert.ok(text.includes(`Version ${version} in `) && text.includes(`listed for version ${version}.`), version);
    const rows = text.split('\n').filter((line) => line.startsWith('| ')).slice(2).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
    const parts = rows.flatMap(([names]) => names.split(', '));
    for (const part of parts) assert.match(part, /^(@[\w-]+\/)?[\w.-]+ \d+\.\d+\.\d+$/);
    // 115 in the size list of swagger-ui-dist 5.34.1, and two of the style sheet
    assert.equal(new Set(parts).size, 117);
    for (const [names, copyright, licence] of rows) assert.ok(copyright !== '' && /MIT|Apache|BSD|ISC|Unlicense/.test(licence), names);
    // Some of the largest, by what they leave in the script
    const script = read('server/api-docs/swagger-ui-bundle.js');
    for (const [name, trace] of [['highlight.js', 'hljs'], ['lodash', '__lodash_hash_undefined__'], ['js-yaml', 'YAMLException'],
        ['immutable', '@@__IMMUTABLE'], ['autolinker', 'Autolinker'], ['core-js-pure', 'zloirock/core-js']]) {
        assert.equal(script.includes(trace), parts.some((part) => part.startsWith(`${name} `)), name);
    }
});

/** SHA-256 of the licence texts, every run of white space as one space: as in the packages, MIT-0 as in the SPDX list. */
const TEXTS = {
    'MIT licence': 'fe2a9817987f862eaced948f0468c7f51d2fedfc48c5c505b246a49a3870e9a5',
    'MIT-0 licence': '6c0fe4001061a2cc11528179f3e52bd7d864efdbc714965aef4b7c61aecb4adc',
    'BSD-2-Clause licence': '971850f7f84e5dc88bd6b52e0d0c1fbffdaec4eae2fd311b1511d42bf7855c51',
    'BSD-3-Clause licence': '70435d703f5e4bdca9a1fa6b9291501b0dd850d2ad5457b491ce936217b1e063',
    'ISC licence': '4829cc8e654be69dd1edcebedbda21758a239c230e38f532d6bf4b0adc1a0427',
    '0BSD licence': '1fc595850815e2afbaf6b3aa49edaa2fb51a99028bc3a78d0ebe834ead586914',
};

test('the licence texts the entries refer to are there, complete', () => {
    for (const [heading, hash] of Object.entries(TEXTS)) {
        assert.equal(sha256(entry(NOTICES, heading).replace(/\s+/g, ' ').trim()), hash, heading);
    }
    const headings = [...NOTICES.matchAll(/^#{1,3} (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));
    for (const [, target] of NOTICES.matchAll(/\]\(#([^)]+)\)/g)) {
        assert.ok(headings.includes(target), target);
        assert.ok(Object.keys(TEXTS).some((heading) => heading.toLowerCase().replaceAll(' ', '-') === target), `${target}: its text is not checked`);
    }
    // Paths in the package and the file they come from
    const from = [['node/LICENSE', null], ['node/api-docs/', 'server/api-docs/'], ['wwwroot/', 'server/wwwroot/']];
    for (const [, path] of NOTICES.matchAll(/`((?:node|wwwroot)\/[^`]*LICENSE)`/g)) {
        const source = from.find(([start]) => path.startsWith(start));
        assert.ok(source !== undefined, path);
        if (source[1] !== null) assert.ok(read(path.replace(source[0], source[1])).length > 500, path);
    }
});
