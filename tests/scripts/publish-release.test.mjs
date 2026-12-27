// Tests for tools/publish-release.mjs and tools/release-sites.mjs against a pretended Forgejo and GitHub (release-sites.mjs here),
// with throwaway keys and repositories. Nothing reaches the network, a real key or a real repository.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { publishDraft } from '../../.forgejo/scripts/publish-release.mjs';
import { closingWords, main, onePerLine, textProblems } from '../../tools/publish-release.mjs';
import { assetName } from '../../server/src/update/rules.ts';
import { isReal, place, REAL } from '../../tools/release-sites.mjs';
import {
    changed, emptyGitHub, files, folder, forgejoWithDraft, git, hasSshKeygen, NAMES, OLD_KEY, OTHER_KEY, OTHER_TEST_KEY, PACKAGE, PAGE, REAL_KEY, repository,
    sha256, SOURCES, TAG, TEST_KEY, VERSION,
} from './release-sites.mjs';

const it = (name, run) => test(name, { skip: hasSshKeygen ? false : 'ssh-keygen is missing' }, run);
const repo = hasSshKeygen ? repository() : '';
const dir = hasSshKeygen ? files(repo) : '';
const commit = hasSshKeygen ? git(repo, 'rev-parse', `${TAG}^{commit}`) : '';

/** Both sites before the release, and the command against them in place of the real ones. */
async function sites(use = repo, from = dir) {
    const [forgejo, github] = [await forgejoWithDraft(use, from), await emptyGitHub()];
    const real = { forgejo: place('forgejo', forgejo.url), github: place('github', github.url, github.bare) };
    const run = async (...args) => {
        const lines = [];
        const o = { dir: from, repo: use, env: { FORGEJO_TOKEN: forgejo.token, GITHUB_TOKEN: github.token } };
        if (typeof args.at(-1) === 'object') Object.assign(o, args.pop());
        try {
            const done = await main([VERSION, '--dir', o.dir, '--repo', o.repo, ...args], { log: (line) => lines.push(line), env: o.env, real });
            return { done, text: lines.join('\n') };
        } catch (error) {
            return { error: error.message, text: `${lines.join('\n')}\n${error.message}` };
        }
    };
    return { forgejo, github, run };
}
const writes = (site) => site.calls.filter((call) => !call.startsWith('GET '));
/** The release holds the five files, byte for byte. */
const assertFiles = (release, from = dir) => assert.deepEqual(Object.fromEntries(release.assets.map((a) => [a.name, sha256(a.data)])),
    Object.fromEntries(NAMES.map((name) => [name, sha256(readFileSync(join(from, name)))])));

it('without --go it checks both sites and sends nothing; --go without a site is refused', async () => {
    const { forgejo, github, run } = await sites();
    const look = await run();
    assert.equal(look.done, false);
    assert.match(look.text, /Forgejo: the draft is there/);
    assert.match(look.text, /GitHub: not ready: v1\.0\.0 is not public on Forgejo .*--go forgejo comes first/);
    for (const name of NAMES) assert.ok(look.text.includes(name), name);
    for (const args of [['--go'], ['--go', 'both'], ['--go', '--trial'], ['--go', 'forgejo', '--go', 'github']]) assert.match((await run(...args)).error, /--go/, args.join(' '));
    assert.deepEqual([writes(forgejo), writes(github), github.refs()], [[], [], '']);
});

it('Forgejo: the draft gets signature, source archive and text and is published; GitHub hears nothing', async () => {
    const { forgejo, github, run } = await sites();
    const result = await run('--go', 'forgejo');
    assert.equal(result.error, undefined);
    const [release] = forgejo.releases;
    assertFiles(release);
    assert.deepEqual([release.draft, release.prerelease, release.name], [false, false, 'ItemLogistics 1.0.0']);
    assert.ok(release.body.startsWith(PAGE.trim()));
    for (const part of [sha256(readFileSync(join(dir, PACKAGE))), 'il-2027-1', `${github.url}/releases/tag/v1.0.0`]) assert.ok(release.body.includes(part), part);
    assert.deepEqual([github.calls, github.refs()], [[], '']);
    // Again: nothing to do, and a published release is not changed
    forgejo.calls.length = 0;
    assert.match((await run('--go', 'forgejo')).text, /is published with all files, nothing to do/);
    release.assets[3].data = Buffer.from('x'.repeat(release.assets[3].size));
    assert.match((await run('--go', 'forgejo')).error, /is published, but .*\.sig\.json is another file there/);
    assert.deepEqual(writes(forgejo), []);
});

it('GitHub: master and this one tag are pushed, the files attached and read back, then it is published', async () => {
    const { forgejo, github, run } = await sites();
    await run('--go', 'forgejo');
    git(repo, 'tag', '-f', 'v0.0.1', `${TAG}^{commit}~1`);
    forgejo.calls.length = 0;
    const result = await run('--go', 'github');
    assert.equal(result.error, undefined);
    assert.doesNotMatch(result.text, /warning/);
    assertFiles(github.releases[0]);
    assert.deepEqual([github.releases.length, github.releases[0].draft, github.releases[0].tag_name], [1, false, TAG]);
    assert.ok(github.releases[0].body.includes(`${forgejo.url}/releases/tag/v1.0.0`));
    assert.equal(github.refs(), `refs/heads/master ${commit}\nrefs/tags/v1.0.0 ${git(repo, 'rev-parse', TAG)}`);
    assert.deepEqual(writes(forgejo), []);
    github.calls.length = 0;
    assert.equal((await run()).done, true);
    assert.match((await run('--go', 'github')).text, /GitHub: v1\.0\.0 is published with all files, nothing to do/);
    assert.deepEqual(writes(github), []);
});

it('a run that broke goes on where it stopped', async () => {
    const { forgejo, github, run } = await sites();
    // Forgejo breaks at the second file, then before publishing; what was attached stays
    let posts = 0;
    forgejo.cut = (call) => call.startsWith('POST') && ++posts === 2;
    assert.match((await run('--go', 'forgejo')).error, /Forgejo: POST .*: no connection/);
    assert.equal(forgejo.releases[0].assets.length, 4);
    forgejo.cut = (call) => call.startsWith('PATCH');
    assert.match((await run('--go', 'forgejo')).error, /PATCH/);
    assert.equal(forgejo.releases[0].draft, true);
    forgejo.cut = () => false;
    forgejo.calls.length = 0;
    assert.equal((await run('--go', 'forgejo')).error, undefined);
    assert.deepEqual(writes(forgejo), ['PATCH /releases/7']);

    // GitHub: after the push, after the draft, and with half a file
    github.cut = (call) => call === 'POST /releases';
    assert.match((await run('--go', 'github')).error, /POST/);
    assert.match(github.refs(), /refs\/heads\/master/);
    github.cut = (call) => call.startsWith('POST') && call.endsWith('/assets') && github.releases[0].assets.length === 2;
    assert.match((await run('--go', 'github')).error, /POST/);
    github.attach(github.releases[0], NAMES[2], Buffer.alloc(0));
    github.releases[0].assets.at(-1).state = 'starter';
    github.cut = () => false;
    github.calls.length = 0;
    const result = await run('--go', 'github');
    assert.equal(result.error, undefined);
    assert.doesNotMatch(result.text, /pushed/);
    assert.equal(github.releases.length, 1);
    assertFiles(github.releases[0]);
    assert.equal(writes(github).filter((call) => call.startsWith('POST')).length, 3);
    assert.equal(writes(github).filter((call) => call.startsWith('DELETE')).length, 1);
});

it('refused: a wrong signature, empty or other notes, a file that is missing or changed, another source archive', async () => {
    const text = (name) => readFileSync(join(dir, name), 'utf8');
    const damaged = Buffer.from(readFileSync(join(dir, PACKAGE)));
    damaged[damaged.length - 9] ^= 1;
    const cases = [
        [files(repo, { by: OTHER_KEY }), /the signature does not match/],
        [files(repo, { trusted: [OTHER_KEY] }), /the packed update\.mjs trusts/],
        [files(repo, { trusted: [REAL_KEY, TEST_KEY] }), /trusts the test key test-trial/],
        [files(repo, { trusted: [TEST_KEY], by: TEST_KEY }), /does not trust/],
        [files(repo, { says: { commit: 'a'.repeat(40) } }), /the manifest is of 1\.0\.0 and the commit a{40}, but v1\.0\.0 is [0-9a-f]{40}/],
        [files(repo, { says: { version: '1.0.1', name: assetName('1.0.1') } }), /the manifest is of 1\.0\.1 and the commit/],
        [files(repo, { inside: { VERSION: '1.0.1' } }), /app\/VERSION in the package is not 1\.0\.0/],
        [files(repo, { inside: { COMMIT: 'a'.repeat(40) } }), /app\/COMMIT in the package is not [0-9a-f]{40}/],
        [files(repo, { notes: { en: '', de: '' } }), /has no notes \(en\)/],
        [files(repo, { notes: { en: 'The first release.', de: ' ' } }), /has no notes \(de\)/],
        [files(repo, { notes: { en: 'Another text.', de: 'Die erste Version.' } }), /not those of docs\/releases\/1\.0\.0\.en\.txt/],
        ...NAMES.map((name) => [changed(dir, { [name]: null }), new RegExp(`${name.replaceAll('.', '\\.')} cannot be read \\(ENOENT\\)`)]),
        [changed(dir, { [PACKAGE]: damaged }), /not the file that the signed manifest names/],
        [changed(dir, { [`${PACKAGE}.sha256`]: text(`${PACKAGE}.sha256`).replace(/^./, 'g') }), /not the checksum/],
        [changed(dir, { [`${PACKAGE}.manifest.json`]: text(`${PACKAGE}.manifest.json`).replace('"unpackedSize":99', '"unpackedSize":98') }), /does not say the same/],
        [changed(dir, { [SOURCES]: 'other sources' }), /but NOTICES\.md names/],
    ];
    const { forgejo, github, run } = await sites();
    for (const [folderOf, reason] of cases) for (const go of ['forgejo', 'github']) assert.match((await run('--go', go, { dir: folderOf })).error, reason);
    assert.deepEqual([forgejo.calls, github.calls], [[], []]);
});

it('refused: a tag that is not signed or is another commit on Forgejo, and a text with a bare number or a relative link', async () => {
    const { forgejo, run } = await sites();
    forgejo.tags[TAG] = '0'.repeat(40);
    assert.match((await run('--go', 'forgejo')).error, /v1\.0\.0 is 0+ on Forgejo/);
    delete forgejo.tags[TAG];
    assert.match((await run('--go', 'forgejo')).error, /Forgejo has no tag/);
    for (const [page, reason] of [[`${PAGE}\nRepairs #12.\n`, /"#12" means another issue/], [`${PAGE}\n[here](docs/install.md)\n`, /"docs\/install\.md" has no full address/]]) {
        const other = repository({ page });
        assert.match((await run('--go', 'forgejo', { repo: other, dir: files(other) })).error, reason);
    }
    const unsigned = repository();
    git(unsigned, 'tag', '-f', '-a', '-m', 'x', TAG, `${TAG}^{commit}`);
    assert.match((await run('--go', 'forgejo', { repo: unsigned, dir: files(unsigned) })).error, /git verify-tag v1\.0\.0 failed/);
    assert.deepEqual(writes(forgejo), []);
});

it('refused by Forgejo: a draft with another package, one without it, one with a foreign file, and no draft', async () => {
    const { forgejo, run } = await sites();
    const [draft] = forgejo.releases;
    const [first] = draft.assets;
    draft.assets[0] = { ...first, data: Buffer.from('x'.repeat(first.size)) };
    assert.match((await run('--go', 'forgejo')).error, /has another itemlogistics-1\.0\.0-linux-x64\.tar\.gz than the folder/);
    draft.assets = draft.assets.slice(1);
    assert.match((await run('--go', 'forgejo')).error, /has no itemlogistics-1\.0\.0-linux-x64\.tar\.gz/);
    draft.assets.unshift(first);
    forgejo.attach(draft, 'extra.txt', Buffer.from('x'));
    assert.match((await run('--go', 'forgejo')).error, /does not belong to it: extra\.txt/);
    forgejo.releases.length = 0;
    assert.match((await run('--go', 'forgejo')).error, /has no draft/);
    assert.deepEqual(writes(forgejo), []);
});

it('a file that a site gives back in another way than it was sent stops the run before publishing', async () => {
    const { forgejo, github, run } = await sites();
    const damages = [(data) => data.subarray(1), (data) => Buffer.concat([data.subarray(0, -1), Buffer.from([data.at(-1) ^ 1])])];
    for (const store of damages) {
        forgejo.store = store;
        assert.match((await run('--go', 'forgejo')).error, /Forgejo gives back another .*\.sig\.json than was sent/);
        assert.equal(forgejo.releases[0].draft, true);
    }
    forgejo.store = (data) => data;
    assert.equal((await run('--go', 'forgejo')).error, undefined);
    for (const store of damages) {
        github.store = store;
        assert.match((await run('--go', 'github')).error, /GitHub gives back another itemlogistics-1\.0\.0-linux-x64\.tar\.gz than was sent/);
        assert.equal(github.releases[0].draft, true);
    }
});

it('the look compares the files of both sites with the folder and changes nothing', async () => {
    const { forgejo, github, run } = await sites();
    const [draft] = forgejo.releases;
    const own = [...draft.assets];
    const look = async (reason) => {
        const [f, g] = [writes(forgejo).length, writes(github).length];
        const result = await run();
        assert.equal(result.done, false);
        assert.match(result.text, reason);
        assert.deepEqual([writes(forgejo).length, writes(github).length], [f, g]);
    };
    draft.assets = [{ ...own[0], data: Buffer.from('x'.repeat(own[0].size)) }, ...own.slice(1)];
    await look(/Forgejo: not ready: the draft on Forgejo has another itemlogistics-1\.0\.0-linux-x64\.tar\.gz than the folder/);
    draft.assets = own.slice(0, 2);
    await look(/Forgejo: not ready: the draft on Forgejo has no .*\.manifest\.json/);
    draft.assets = [...own];
    forgejo.attach(draft, 'extra.txt', Buffer.from('x'));
    await look(/Forgejo: not ready: .*does not belong to it: extra\.txt/);
    draft.assets = [...own];
    for (const go of ['forgejo', 'github']) assert.equal((await run('--go', go)).error, undefined);
    const [release] = github.releases;
    const all = release.assets;
    release.assets = all.slice(0, 4);
    await look(/GitHub: not ready: the release on GitHub is published, but zbar-wasm-0\.11\.0-source\.tar\.gz is missing/);
    release.assets = [...all.slice(0, 4), { ...all[4], data: Buffer.alloc(all[4].size) }];
    await look(/GitHub: not ready: .*zbar-wasm-0\.11\.0-source\.tar\.gz is another file there/);
    release.assets = all;
    assert.equal((await run()).done, true);
});

it('an emergency rotation: only with its option, and only signed with a key that the releases before trust', async () => {
    const drop = '--release-drops-signing-key';
    const rotated = repository({ before: OLD_KEY });
    const from = files(rotated, { by: OLD_KEY, says: { minFromVersion: '0.9.0' } });
    const { forgejo, github, run } = await sites(rotated, from);
    assert.match((await run('--go', 'forgejo')).error, /v1\.0\.0 does not trust il-2026-9, the key that signed it\. .*--release-drops-signing-key/);
    const cases = [
        [files(rotated, { by: { ...OTHER_KEY, keyId: OLD_KEY.keyId }, says: { minFromVersion: '0.9.0' } }), /v0\.9\.0 would refuse this release: the signature does not match/],
        [files(rotated, { by: { ...OTHER_KEY, keyId: 'il-2026-8' }, says: { minFromVersion: '0.9.0' } }), /v0\.9\.0 would refuse this release: signed with the key il-2026-8/],
        [files(rotated, { by: OLD_KEY }), /there is no release from 1\.0\.0 on that 1\.0\.0 could update/],
        [files(rotated, { says: { minFromVersion: '0.9.0' } }), /v1\.0\.0 trusts il-2027-1, the key that signed it/],
        [files(rotated, { by: OLD_KEY, trusted: [OLD_KEY], says: { minFromVersion: '0.9.0' } }), /the packed update\.mjs trusts/],
    ];
    for (const [folderOf, reason] of cases) assert.match((await run('--go', 'forgejo', drop, { dir: folderOf })).error, reason);
    assert.deepEqual([forgejo.calls, github.calls], [[], []]);
    for (const go of ['forgejo', 'github']) assert.equal((await run('--go', go, drop)).error, undefined);
    assertFiles(github.releases[0], from);
    assert.ok(github.releases[0].body.includes('il-2026-9'));
    assert.equal((await run(drop)).done, true);
    // A release before that is not signed says nothing about keys
    git(rotated, 'tag', '-f', '-a', '-m', 'x', 'v0.9.0', 'v0.9.0^{commit}');
    assert.match((await run(drop)).error, /git verify-tag v0\.9\.0 failed/);
});

it('refused by GitHub: a private repository, immutable releases off, Forgejo not public, a master or a tag from elsewhere', async () => {
    const { forgejo, github, run } = await sites();
    const refused = async (reason) => {
        const refs = github.refs();
        assert.match((await run('--go', 'github')).error, reason);
        assert.deepEqual([writes(github), github.refs()], [[], refs]);
    };
    await refused(/not public on Forgejo/);
    await run('--go', 'forgejo');
    forgejo.private = true;
    await refused(/not public on Forgejo/);
    forgejo.private = false;
    github.private = true;
    await refused(/o\/r is private on GitHub/);
    github.private = false;
    github.immutable = false;
    await refused(/immutable releases of o\/r are off/);
    github.immutable = true;
    // Another tag of that name
    git(repo, 'push', '-q', github.bare, `${commit}~1:refs/tags/${TAG}`);
    await refused(/another tag v1\.0\.0/);
    git(github.bare, 'update-ref', '-d', `refs/tags/${TAG}`);
    // A commit that this repository does not know
    const foreign = repository({ message: 'Foreign' });
    writeFileSync(join(foreign, 'foreign.txt'), 'x');
    git(foreign, 'add', '-A');
    git(foreign, 'commit', '-q', '-m', 'Foreign');
    git(foreign, 'push', '-q', github.bare, 'HEAD:refs/heads/master');
    await refused(/is not a commit before v1\.0\.0\. Nothing is ever forced/);
});

it('closing words in the new commits are a warning, and none on the first push', async () => {
    const other = repository({ message: 'A repair\n\nFixes #12' });
    const from = files(other);
    const { github, run } = await sites(other, from);
    await run('--go', 'forgejo');
    assert.doesNotMatch((await run()).text, /warning/);
    git(other, 'push', '-q', github.bare, `${TAG}^{commit}~1:refs/heads/master`);
    const result = await run('--go', 'github');
    assert.match(result.text, /warning: the commit [0-9a-f]{8} says "Fixes #12"/);
    assert.equal(github.releases[0].draft, false);
    assert.equal(closingWords(`${'a'.repeat(40)} fixes the list, see #12\0${'b'.repeat(40)} Closed: #3\0`).length, 1);
});

it('--trial takes private repositories and a throwaway key, never those of the project or a real key', async () => {
    const trial = files(repo, { trusted: [REAL_KEY, TEST_KEY], by: TEST_KEY, notes: { en: 'A test.', de: 'Ein Test.' } });
    // The draft that CI leaves holds the normal package
    const { forgejo, github, run } = await sites();
    forgejo.private = github.private = true;
    const addresses = ['--trial', '--forgejo', forgejo.url, '--github', github.url, '--github-git', github.bare];
    assert.match((await run('--go', 'forgejo', ...addresses, { dir })).error, /a real key; its files could be those of the release/);
    assert.match((await run('--go', 'forgejo', ...addresses, { dir: files(repo, { trusted: [REAL_KEY, TEST_KEY], by: OTHER_TEST_KEY }) })).error,
        /the updater of the package refuses the release: .*the signature does not match/s);
    assert.match((await run('--go', 'forgejo', ...addresses, { dir: trial })).error, /has another itemlogistics-1\.0\.0-linux-x64\.tar\.gz than the folder/);
    // As docs/update-signing.md says: the three files of the test build take the place of those of CI
    await publishDraft({ api: place('forgejo', forgejo.url).api, token: forgejo.token, tag: TAG, files: NAMES.slice(0, 3).map((name) => join(trial, name)) });
    for (const go of ['forgejo', 'github']) assert.equal((await run('--go', go, ...addresses, { dir: trial })).error, undefined);
    assertFiles(github.releases[0], trial);
    for (const [name, address] of Object.entries(REAL)) {
        const swapped = addresses.map((a) => (a === { forgejo, github }[name].url ? address : a));
        assert.match((await run('--go', name, ...swapped)).error, /--trial refuses the repositories of the project/);
    }
    assert.match((await run('--go', 'forgejo', '--trial')).error, /--trial needs/);
    assert.match((await run('--release-drops-signing-key', ...addresses)).error, /do not go together/);
    assert.match((await run('--go', 'forgejo', '--forgejo', forgejo.url)).error, /--trial needs/);
    for (const address of ['git@github.com:itemlogistics/ItemLogistics.git', 'https://GITHUB.com/ItemLogistics/ItemLogistics/', 'ssh://git@forgejo.skyfar.de/SkyfaR/ItemLogistics.git']) assert.ok(isReal(address), address);
    assert.ok(!isReal('https://forgejo.skyfar.de/SkyfaR/itemlogistics-private'));
    assert.throws(() => place('github', 'http://example.com/o/r', 'x'), /https/);
});

it('a token can come from a file, and is in no message, also when the site sends it back', async () => {
    const { forgejo, run } = await sites();
    const file = join(folder('token'), 'token');
    writeFileSync(file, `${forgejo.token}\n`);
    const wrong = await run('--go', 'forgejo', { env: { FORGEJO_TOKEN: 'a-wrong-secret' } });
    assert.match(wrong.error, /HTTP 401 .*\*\*\*/);
    assert.ok(!wrong.text.includes('a-wrong-secret'));
    // Also when the answer, of which 300 characters are shown, ends within the token
    for (const before of [235, 241, 246, 250]) {
        forgejo.answer = (req) => `${'\u00e4\n'.repeat(20)}${'x'.repeat(before)}${req.headers.authorization}`;
        const { text } = await run('--go', 'forgejo');
        assert.match(text, /HTTP 400 /);
        assert.ok(!text.includes(forgejo.token.slice(0, 4)), text);
    }
    forgejo.answer = null;
    assert.match((await run('--go', 'forgejo', { env: {} })).error, /there is no token for Forgejo/);
    const good = await run('--go', 'forgejo', '--forgejo-token-file', file, { env: {} });
    assert.equal(good.error, undefined);
    assert.ok(!good.text.includes(readFileSync(file, 'utf8').trim()));
});

it('no file is sent with fetch, which would cut off every one that takes longer than five minutes', async (t) => {
    const { forgejo, github, run } = await sites();
    const real = globalThis.fetch;
    const sent = [];
    t.mock.method(globalThis, 'fetch', (url, options) => {
        if (options.method !== 'GET') sent.push(`${options.method} ${typeof options.body}`);
        return real(url, options);
    });
    for (const go of ['forgejo', 'github']) assert.equal((await run('--go', go)).error, undefined);
    assertFiles(github.releases[0]);
    assertFiles(forgejo.releases[0]);
    assert.deepEqual(sent, ['PATCH string', 'POST string', 'PATCH string']);
});

test('a text for both sites: full addresses, no bare numbers, no names of accounts', () => {
    const good = ['`#12` and [a](https://example.com/x#12)', '```text\n#12 [a](b)\n```', 'see https://github.com/o/r/issues/12#issuecomment-1', '# Title', 'mail @ home'];
    for (const text of good) assert.deepEqual(textProblems(text), [], text);
    const bad = ['', 'as in #12', '(#12)', 'o/r#12', 'GH-12', '[a](docs/x.md)', '![a](/x.png)', '[a](#there)', '[a](http://example.com)', '[a]: x.md', '<img src="x.png">', 'thanks to @somebody'];
    for (const text of bad) assert.equal(textProblems(text).length, 1, text);
});

test('a paragraph of the release page is one line, as both sites show its line ends as breaks', () => {
    const same = ['', 'a\n\nb', '### a\nb', '- a\n- b\n  - c\n1. d\n2) e', '```text\na\nb\n```\nc', '~~~\n```\na\n~~~', '| a |\n|---|\n| b |', 'a  \nb', 'a\\\nb', 'a\n\n---\n\nb', '> a\n> b'];
    for (const text of same) assert.equal(onePerLine(text), text, text);
    const joined = [['a\nb\nc\n\nd\ne', 'a b c\n\nd e'], ['- a\n  b\n- c\n  d', '- a b\n- c d'], ['[a](https://a.example) ·\n[b](https://b.example)', '[a](https://a.example) · [b](https://b.example)'],
        ['a\n**b** c\n```\nd\ne\n```\nf\ng', 'a **b** c\n```\nd\ne\n```\nf g'], ['a\n- b\nc', 'a\n- b c']];
    for (const [text, page] of joined) assert.equal(onePerLine(text), page);
});
