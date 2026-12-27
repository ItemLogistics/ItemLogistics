// The files for people from outside: SECURITY.md, CONTRIBUTING.md and the forms of .github/ISSUE_TEMPLATE. They are read on Forgejo
// and on GitHub, so every link has its full address.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { textProblems } from '../../tools/publish-release.mjs';

const at = (name) => new URL(`../../${name}`, import.meta.url);
const read = (name) => readFileSync(at(name), 'utf8');
const FORMS = readdirSync(at('.github/ISSUE_TEMPLATE')).map((name) => `.github/ISSUE_TEMPLATE/${name}`);
const FILES = ['SECURITY.md', 'CONTRIBUTING.md', ...FORMS];

const GITHUB = 'https://github.com/ItemLogistics/ItemLogistics', FORGEJO = 'https://forgejo.skyfar.de/SkyfaR/ItemLogistics';
/** The pages of the two sites that are linked, besides files of the repository. */
const PAGES = [FORGEJO, `${FORGEJO}.git`, `${FORGEJO}/releases`, `${GITHUB}/releases`, `${GITHUB}/security/advisories/new`, `${GITHUB}/issues/new/choose`];

/** The anchors of the headings of a document, as both sites make them. */
const anchors = (text) => [...text.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => heading.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));

/** The links of a text that lead nowhere, and those without a full address. */
function wrongLinks(text) {
    const relative = [...text.matchAll(/\]\(([^)]*)\)/g)].map(([, to]) => to).filter((to) => !to.startsWith('https://'));
    const full = [...text.matchAll(/https?:\/\/[^\s)>]+/g)].map(([to]) => to.replace(/[.,]$/, ''));
    return [...relative, ...full.filter((to) => {
        if (PAGES.includes(to)) return false;
        const form = to.startsWith(`${GITHUB}/issues/new?template=`) && to.slice(`${GITHUB}/issues/new?template=`.length);
        if (form) return !existsSync(at(`.github/ISSUE_TEMPLATE/${form}`));
        const start = [`${GITHUB}/blob/master/`, `${FORGEJO}/src/branch/master/`].find((s) => to.startsWith(s));
        if (start === undefined) return true;
        const [file, anchor] = to.slice(start.length).split('#');
        return !existsSync(at(file)) || anchor !== undefined && !anchors(read(file)).includes(anchor);
    })];
}

test('every link has its full address and leads to a page or a file that is there', () => {
    for (const name of FILES) assert.deepEqual(wrongLinks(read(name)), [], name);
    for (const link of ['[a](docs/install.md)', '[a](#here)', `${GITHUB}/blob/master/none.md`, `${GITHUB}/issues/new?template=none.md`,
        `${FORGEJO}/src/branch/master/README.md#none`, 'https://example.com/x', 'http://forgejo.skyfar.de/SkyfaR/ItemLogistics']) assert.equal(wrongLinks(link).length, 1, link);
});

test('the texts of each release: for both sites, in both languages, with short notes for the app', () => {
    const versions = readdirSync(at('docs/releases')).filter((name) => name.endsWith('.md')).map((name) => name.slice(0, -3));
    assert.ok(versions.includes('1.0.0'));
    for (const version of versions) {
        const page = read(`docs/releases/${version}.md`);
        assert.deepEqual(textProblems(page), [], version);
        const own = page.replaceAll(`/blob/v${version}/`, '/blob/master/');
        // The credit has the link of the README
        assert.deepEqual(wrongLinks(own).filter((to) => !read('README.md').includes(`](${to})`)), [], version);
        assert.equal([...page.matchAll(/^## (.+)$/gm)].map(([, heading]) => heading).join(), 'Deutsch', `${version}: English first, then German`);
        const [english, german] = page.split('\n## Deutsch\n');
        const shape = (text) => text.split('\n').filter((line) => /^(### |- )/.test(line)).map((line) => line.slice(0, 2)).join();
        assert.equal(shape(german), shape(english), `${version}: both languages say the same`);
        const notes = ['en', 'de'].map((lang) => read(`docs/releases/${version}.${lang}.txt`).trimEnd());
        for (const note of notes) assert.ok(note.length > 0 && note.length <= 1500 && !/[*_`#<>[\]]/.test(note), `${version}: plain text of at most 1500 characters`);
        for (const text of [german, notes[1]]) assert.doesNotMatch(text, /\b([Dd]u|[Dd]ein\w*|Sie|Ihr\w*)\b/, `${version}: neutral`);
    }
});

test('a message of the installer, the backup, the updater or the certificate tool says where the document is that it names', () => {
    const files = ['linux/system', 'server/src/update'].flatMap((folder) => readdirSync(at(folder)).map((name) => `${folder}/${name}`)).filter((name) => /\.(sh|ts)$/.test(name));
    let named = 0;
    for (const file of files) for (const line of read(file).split('\n')) {
        // Not a comment, nor one that install.sh writes into a file
        if (!/docs\/[\w.-]+\.md/.test(line) || /^\s*(#|\/?\*|\/\/|echo "# )/.test(line)) continue;
        assert.ok(line.includes(GITHUB) || /\$DOCS\b|\$\{DOCS\}/.test(line), `${file}: ${line}`);
        named++;
    }
    assert.ok(named >= 14, String(named));
    for (const [file, start] of [['linux/system/install.sh', 'DOCS='], ['server/src/update/paths.ts', "export const DOCS = '"]]) assert.ok(read(file).includes(`\n${start}${GITHUB}`), file);
});

test('security reports come in only through the private form: it is linked, and there is no mail address', () => {
    for (const name of ['SECURITY.md', '.github/ISSUE_TEMPLATE/config.yml', '.github/ISSUE_TEMPLATE/question.md']) assert.ok(read(name).includes(`${GITHUB}/security/advisories/new`), name);
    for (const name of FILES) assert.doesNotMatch(read(name), /[\w.+-]+@[\w-]+\.\w|mailto:/, name);
});

test('SECURITY.md names the keys that a release trusts, with their fingerprints', () => {
    const trusted = [...read('server/src/update/trusted-keys.ts').matchAll(/^ {4}(?:current|next): \{ keyId: '([^']+)', publicKey: '([^']+)' \},$/gm)]
        .map(([, id, key]) => [id, createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)]);
    assert.ok(trusted.length >= 1);
    assert.deepEqual([...read('SECURITY.md').matchAll(/^\| `(il-[^`]+)` \| `([0-9a-f]{32})` \|$/gm)].map(([, id, print]) => [id, print]), trusted);
});

test('there is a form for every report, and no issue without one', () => {
    assert.match(read('.github/ISSUE_TEMPLATE/config.yml'), /^blank_issues_enabled: false$/m);
    const forms = FORMS.filter((name) => name.endsWith('.md'));
    assert.deepEqual(forms.map((name) => /^name: (.+)$/m.exec(read(name))[1]).sort(), ['Bug report', 'Feature request', 'Question or patch']);
    for (const name of forms) assert.match(read(name), /^---\nname: .+\nabout: .+\nlabels: \[\w+, Triage\]\n---\n/, name);
});
