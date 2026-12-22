// The reset link and its mail (#65 step 8i, signin/reset-mail.ts and lib/net-uri.ts): the mail in both languages
// against tests/fixtures/reset-mail.json (taken from the .NET app in step 8b), the link's start from Settings or from
// the request, and the request's scheme, host and port as the .NET app wrote them, rows measured with System.Uri.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { INVALID, requestAuthority } from '../src/lib/net-uri.ts';
import { pageTexts } from '../src/pages/texts.ts';
import { linkBase, resetLink, resetMail } from '../src/signin/reset-mail.ts';
import { repositoryTexts } from './texts-helpers.ts';

const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/reset-mail.json', import.meta.url), 'utf8')) as
    Record<string, { to: string; subject: string; html: string; text: string }>;

test('the mail in English and German, byte for byte as the .NET app wrote it', () => {
    for (const lang of ['en', 'de']) {
        const t = pageTexts(repositoryTexts(), lang).t;
        const link = resetLink('http://127.0.0.1:7155/', 'Ab-_9');
        assert.equal(link, 'http://127.0.0.1:7155/Auth/ResetPassword?token=Ab-_9');
        const mail = resetMail(t, 'nh-mail', link);
        const masked = JSON.parse(JSON.stringify({ to: '<address>', ...mail }).replaceAll('Ab-_9', '<token>').replaceAll(':7155', ':<port>'));
        assert.deepEqual(masked, fixture[lang], lang);
    }
});

test('the name and the link are encoded as WebUtility.HtmlEncode does; the text part decodes them after the tags went', () => {
    const t = pageTexts(repositoryTexts(), 'en').t;
    const mail = resetMail(t, `<b>"O'Brien" & Jürgen</b>`, 'https://shop.example/inv?x=1&y=2/Auth/ResetPassword?token=t');
    assert.match(mail.html, /account \(&lt;b&gt;&quot;O&#39;Brien&quot; &amp; J&#252;rgen&lt;\/b&gt;\)\./);
    assert.match(mail.html, /<a href="https:\/\/shop\.example\/inv\?x=1&amp;y=2\/Auth\/ResetPassword\?token=t">/);
    assert.match(mail.text, /account \(<b>"O'Brien" & Jürgen<\/b>\)\. This link/);
    assert.match(mail.text, / https:\/\/shop\.example\/inv\?x=1&y=2\/Auth\/ResetPassword\?token=t /);
});

test('the link starts with the public base URL of Settings when one is set, without its trailing slashes', () => {
    const never = (): boolean => assert.fail('the host is not asked while a base URL is set');
    assert.equal(linkBase('https://inventory.example.org/shop/', false, 'other.example', never), 'https://inventory.example.org/shop/');
    assert.equal(resetLink('https://inventory.example.org/shop//', 'c'), 'https://inventory.example.org/shop/Auth/ResetPassword?token=c');
    assert.equal(resetLink('https://inventory.example.org', 'c'), 'https://inventory.example.org/Auth/ResetPassword?token=c');
    // blank as .NET's IsNullOrWhiteSpace: the request decides
    const asked: string[] = [];
    const own = (host: string): boolean => (asked.push(host), host === 'store-pc');
    assert.equal(linkBase(' \u00a0', false, 'STORE-PC:5050', own), 'http://store-pc:5050');
    assert.equal(linkBase(null, true, 'store-pc:443', own), 'https://store-pc');
    assert.equal(linkBase(undefined, false, 'other-pc:5050', own), null, 'no link from another name');
    assert.deepEqual(asked, ['store-pc', 'store-pc', 'other-pc']);
});

// [Host header, https, the link's start as System.Uri made it (null: not a valid address, so http://invalid)]
const ROWS: [string, boolean, string | null][] = [
    ['localhost:5050', false, 'http://localhost:5050'], ['localhost:80', false, 'http://localhost'], ['localhost:080', false, 'http://localhost'],
    ['localhost:443', false, 'http://localhost:443'], ['localhost:80', true, 'https://localhost:80'], ['localhost:443', true, 'https://localhost'],
    ['localhost:0', false, 'http://localhost:0'], ['localhost:65535', false, 'http://localhost:65535'], ['localhost:65536', false, null],
    ['localhost:00000000000000080', false, 'http://localhost'], ['A', false, 'http://a'], ['A.', false, 'http://a.'], ['Ab', false, 'http://ab'],
    ['', false, null], ['.a', false, null], ['.A', false, null], ['.-a', false, null], ['.a-', false, null],
    ['[::1]', false, 'http://[::1]'], ['[::1]:80', false, 'http://[::1]'], ['[::1]:443', true, 'https://[::1]'], ['[::1]:5000', false, 'http://[::1]:5000'],
    ['[::ffff:1.2.3.4]:5000', false, 'http://[::ffff:1.2.3.4]:5000'], ['[1.2.3.4]', false, null], ['[1.2.3.4]:5000', false, null],
    ['0', false, 'http://0.0.0.0'], ['00', false, 'http://0.0.0.0'], ['08', false, 'http://08'], ['010', false, 'http://0.0.0.8'],
    ['255', false, 'http://0.0.0.255'], ['256', false, 'http://0.0.1.0'], ['4294967295', false, 'http://255.255.255.255'],
    ['4294967296', false, 'http://4294967296'], ['0x7f', false, 'http://0.0.0.127'], ['0X7F', false, 'http://0.0.0.127'],
    ['0x7f.', false, 'http://0x7f.'], ['0X7F.', false, 'http://0x7f.'], ['0x7f.0x7f', false, 'http://127.0.0.127'], ['127.1', false, 'http://127.0.0.1'],
    ['0.', false, 'http://0.'], ['010.', false, 'http://010.'], ['0x', false, 'http://0x'], ['0xg.256', false, 'http://0xg.256'],
    ['1.2.3.4.', false, 'http://1.2.3.4.'], ['1.2.3.4.5', false, 'http://1.2.3.4.5'], ['1.2.3.4.5:80', false, 'http://1.2.3.4.5'],
    ['_x', false, 'http://_x'], ['._x', false, null], ['x_.', false, 'http://x_.'], ['0x7f.\'', false, null], ['0x7f.a$b', false, null],
    ['0.-a', false, null], ['0._x', false, null], ['a.-a', false, 'http://a.-a'], ['a._x', false, 'http://a._x'],
    [`0.${'x'.repeat(64)}`, false, null], [`a.${'x'.repeat(64)}`, false, `http://a.${'x'.repeat(64)}`], ['x'.repeat(64), false, `http://${'x'.repeat(64)}`],
];

test('the request\'s scheme, host and port as System.Uri wrote them (rows measured with the .NET app\'s runtime)', () => {
    for (const [host, https, left] of ROWS) {
        const got = requestAuthority(https, host);
        assert.equal(got.left, left ?? INVALID.left, `${host} ${https}`);
        if (left === null) assert.equal(got.host, 'invalid');
    }
    assert.equal(requestAuthority(false, '[::FFFF:1.2.3.4]').host, '[::ffff:1.2.3.4]');
    assert.equal(requestAuthority(false, 'Store-PC.Fritz.Box:5050').host, 'store-pc.fritz.box');
});
