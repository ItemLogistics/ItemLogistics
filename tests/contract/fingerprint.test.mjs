// The page fingerprint (lib/fingerprint.mjs) without a server: normalizing, the masks, the split into shell, body and
// scripts, the options, and the part files the records name. node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BODY, SCRIPTS, addAssets, assetsOutside, assetsRecord, collectAssets, fingerprint, framePage, normalize, referencedParts, tokenize,
    utcTimes,
} from './lib/fingerprint.mjs';

const page = (main, { tail = '', foot = 'ItemLogistics &copy; 2026' } = {}) => `<!DOCTYPE html>
<html lang="en"><head><title>T</title><script src="/js/theme.js?v=abc"></script></head>
<body><main class="p-3">${main}</main><footer>${foot}</footer>
<script src="/js/site.js?v=def"></script><script src="/js/pwa.js?v=ghi" data-sw="/sw.js?v=1-2"></script>
${tail}</body></html>`;

test('tokenize: a letter whose small form is longer moves nothing after it', () => {
    assert.deepEqual(tokenize('<p>\u0130\u0130</p><!-- no --><SCRIPT>x</SCRIPT>').map(t => t.name ?? t.text), ['p', '\u0130\u0130', 'p', 'script', 'x', 'script']);
});

test('tokenize: tags, attributes and texts; comments dropped; a "<" in a script starts no tag', () => {
    const tokens = tokenize('<p a=1 B="x" c>hi<!-- <b>no</b> --></p><script>if (a < b) x("</p>")</script><br/>');
    assert.deepEqual(tokens.map(t => t.t), ['open', 'text', 'close', 'open', 'raw', 'close', 'open']);
    assert.deepEqual(tokens[0].attrs, [['a', '1'], ['b', 'x'], ['c', '']]);
    assert.equal(tokens[4].text, 'if (a < b) x("</p>")');
});

test('normalize: attributes sorted, entities decoded, white space collapsed, void tags without end, empty text dropped', () => {
    const { lines } = normalize('<div  id="a"\n class=" x  y "  hidden>  A &amp;&nbsp;B\n\n &copy; </div><input value="1"/> <br>');
    assert.deepEqual(lines, ['<div class="x y" hidden="" id="a">', '"A & B ©"', '</div>', '<input value="1">', '<br>']);
});

test('normalize: the masks of mask.mjs and the footer year, the request id and the account values', () => {
    const html = page('<code>0HNA1B2C3D4E5:00000001</code><div id="scan-list-box" data-account="7" data-keep="c-admin" data-forget="it-scan-open-7-8de"></div>'
        + '<input id="af-token" value="CfDJ8abc">');
    const { lines } = normalize(html);
    assert.ok(lines.includes('"<trace>"'));
    assert.ok(lines.includes('<div data-account="<acct>" data-forget="<acct>" data-keep="<acct>" id="scan-list-box">'));
    assert.ok(lines.includes('<input id="af-token" value="<af>">'));
    assert.ok(lines.includes('"ItemLogistics © <year>"'));
    assert.ok(lines.includes('<script src="/js/theme.js?v=<v>">'));
});

test('fingerprint: the shell holds the frame with the body and the page scripts as placeholders', () => {
    const a = fingerprint(page('<h1>A</h1>', { tail: '<script src="/js/a.js"></script>' }));
    const b = fingerprint(page('<h1>B</h1>', { tail: '<script src="/js/b.js"></script>' }));
    assert.equal(a.record.shell, b.record.shell, 'one shell for both pages');
    assert.notEqual(a.record.body, b.record.body);
    assert.notEqual(a.record.scripts, b.record.scripts);
    const shell = a.parts.find(p => p.dir === 'shells').lines;
    assert.deepEqual(shell.slice(shell.indexOf(BODY) - 1, shell.indexOf(BODY) + 2), ['<main class="p-3">', BODY, '</main>']);
    assert.deepEqual(shell.slice(shell.indexOf(SCRIPTS) - 1), ['</script>', SCRIPTS, '</body>', '</html>']);
    assert.deepEqual(a.parts.find(p => p.lines.includes('"A"')).lines, ['<h1>', '"A"', '</h1>']);
    assert.match(a.record.shell, /^[0-9a-f]{12}$/);
    // scanner.js ends the frame when it is there (signed in)
    const signedIn = fingerprint(page('', { tail: '<script src="/js/scanner.js?v=1"></script><script src="/js/x.js"></script>' }));
    assert.deepEqual(signedIn.parts.at(-1).lines, ['<script src="/js/x.js">', '</script>']);
});

test('fingerprint: whole pages, hash-only bodies, and a page without the frame', () => {
    const html = '<html><body><main lang="en">A 12</main><main lang="de">B</main></body></html>';
    const whole = fingerprint(html, { whole: true });
    assert.deepEqual([whole.record.body, whole.record.scripts, whole.parts.length], ['', '', 1]);
    const hashOnly = fingerprint(html, { whole: true, bodyHashOnly: true });
    assert.match(hashOnly.record.shell, /^#[0-9a-f]{12}$/);
    assert.equal(hashOnly.parts.length, 0);
    assert.equal(fingerprint(html.replace('12', '345'), { whole: true, bodyHashOnly: true }).record.shell, hashOnly.record.shell,
        'digits do not count in a hash-only part');
    assert.throws(() => fingerprint(html), /no frame to split/);
    const body = fingerprint(page('<p>3 days</p>'), { bodyHashOnly: true });
    assert.match(body.record.body, /^#/);
    assert.equal(body.parts.length, 2, 'shell and scripts only');
});

test('fingerprint: maskTimes and dropOptions', () => {
    const row = days => `<tbody id="co-tbody"><tr><td>Drill</td><td>Bob</td><td>-</td><td>45</td><td>${days}</td></tr></tbody>`;
    const time = '<time class="js-dt" datetime="2026-12-18T10:00:00.000Z" data-fmt="date">Dec 18</time>';
    const lines = html => fingerprint(page(html), { maskTimes: true }).parts.find(p => p.dir === 'fragments').lines;
    assert.deepEqual(lines(row(354)).slice(-5, -3), ['<td>', '"<days>"']);
    assert.ok(lines(row(354)).includes('"45"'), 'only the fifth cell');
    assert.ok(lines(row(10)).includes('"10"'), 'a fixture of the run keeps its days');
    assert.deepEqual(lines(time), ['<time class="js-dt" data-fmt="date" datetime="<time>">', '"<time>"', '</time>']);
    const select = '<select id="setup-timezone"><option value="UTC">UTC</option><option>Europe/Berlin</option></select>';
    assert.deepEqual(fingerprint(page(select), { dropOptions: 'setup-timezone' }).parts.find(p => p.dir === 'fragments').lines,
        ['<select id="setup-timezone">', '</select>']);
    const named = '<select name="timeZoneId"><option value="">Each device</option><option>UTC</option></select>';
    assert.deepEqual(fingerprint(page(named), { dropOptions: 'timeZoneId' }).parts.find(p => p.dir === 'fragments').lines,
        ['<select name="timeZoneId">', '</select>'], 'or by its name');
});

test('collectAssets and referencedParts', () => {
    const assets = collectAssets(page(''), new Map());
    assert.deepEqual([...assets].map(([path, v]) => [path, [...v]]),
        [['/js/theme.js', ['abc']], ['/js/site.js', ['def']], ['/js/pwa.js', ['ghi']]]);
    const records = { a: { status: 200, fingerprint: { shell: 'aaa', body: '#bbb', scripts: 'ccc' } }, b: { answer: { status: 200,
        fingerprint: { shell: 'ddd', body: '', scripts: '' } } } };
    assert.deepEqual([...referencedParts([records])].sort(), ['fragments/ccc', 'shells/aaa', 'shells/ddd']);
});

test('framePage: the title, the active links and the return address of the language links go into page', () => {
    const shell = ['<title>', '"Settings - ItemLogistics"', '</title>', '<a aria-current="page" class="topnav-link active" href="/Settings">',
        '<a class="" href="/">', '<a aria-current="page" class="x" href="/Clients">', '<a class="dropdown-item" href="/language/de?returnUrl=%2FSettings" hreflang="de">',
        '<a class="active" href="#tab">'];
    assert.deepEqual(framePage(shell), {
        shell: ['<title>', '"{{title}}"', '</title>', '<a class="topnav-link" href="/Settings">', '<a class="" href="/">', '<a aria-current="page" class="x" href="/Clients">',
            '<a class="dropdown-item" href="/language/de?returnUrl={{return}}" hreflang="de">', '<a class="active" href="#tab">'],
        page: { title: 'Settings - ItemLogistics', active: ['/Settings'], returnUrl: '%2FSettings' },
    });
    const html = title => page('').replace('<title>T</title>', `<title>${title}</title>`);
    const [a, b] = [fingerprint(html('A')), fingerprint(html('B'))];
    assert.equal(a.record.shell, b.record.shell, 'one shell for two titles');
    assert.deepEqual([a.record.page.title, b.record.page.title], ['A', 'B']);
});

test('framePage: the signed-in user\'s name goes into page, so two users share a shell but not a record', () => {
    const html = (menu, name) => page('<p>x</p>', { foot: `<div id="scan-list" class="d-none"><div id="scan-list-box"
        data-name="${name}" data-account="7" data-keep="k"></div></div>` }).replace('<body>', `<body><ul><li><span
        class="dropdown-header">${menu}</span></li><li><span class="dropdown-header">Other</span></li></ul>`);
    const [a, b] = [fingerprint(html('Contract Admin', 'contract admin')), fingerprint(html('Manager Contract', '&quot;&gt;x'))];
    assert.equal(a.record.shell, b.record.shell, 'one shell for two users');
    assert.deepEqual(a.record.page.user, { menu: 'Contract Admin', name: 'contract admin' });
    assert.deepEqual(b.record.page.user, { menu: 'Manager Contract', name: '">x' });
    assert.notDeepEqual(a.record, b.record, 'a wrong name fails the compare');
    const shell = a.parts.find(p => p.dir === 'shells').lines;
    assert.ok(shell.includes('"{{user-menu}}"') && shell.includes('"Other"'), 'only the first header is the user menu');
    assert.ok(shell.includes('<div data-account="<acct>" data-keep="<acct>" data-name="{{user-name}}" id="scan-list-box">'));
    // A frame without the scan list (viewer) keeps the menu only; one without a user has no user
    assert.deepEqual(fingerprint(html('Viewer', 'v').replace(' id="scan-list-box"', '')).record.page.user, { menu: 'Viewer', name: null });
    assert.equal(fingerprint(page('')).record.page.user, undefined);
});

test('normalize: only HTML white space collapses; U+2028 stays, written escaped', () => {
    assert.deepEqual(normalize('<p> a b  </p>').lines, ['<p>', '"a\\u2028b "', '</p>']);
});

test('maskTimes: runs of the seed\'s old checkout rows in text order, the run\'s own rows as they came', () => {
    const tr = (name, days) => `<tr><td>${name}</td><td>b</td><td>c</td><td>1</td><td>${days}</td></tr>`;
    const body = rows => fingerprint(page(`<table><tbody id="co-tbody">${rows.join('')}</tbody></table>`), { maskTimes: true })
        .record.body;
    assert.equal(body([tr('B', 354), tr('A', 354), tr('Z', 10), tr('Y', 3)]), body([tr('A', 354), tr('B', 354), tr('Z', 10), tr('Y', 3)]));
    assert.notEqual(body([tr('A', 354), tr('Z', 10), tr('Y', 3)]), body([tr('A', 354), tr('Y', 3), tr('Z', 10)]));
});

test('utcTimes: the fixed dates unmasked, in page order; other times left out', () => {
    const html = '<p><time class="small js-dt" datetime="2025-03-03T14:05:09.123Z" data-fmt="date">Mar 3, 2025</time>'
        + '<time class="js-dt" datetime="2026-12-21T10:00:00.000Z" data-fmt="date">Dec 21, 2026</time>'
        + '<time class="js-dt" data-fmt="datetime-short" datetime="2099-07-04T00:00:00.000Z"> Jul 4, 12:00 AM </time></p>';
    assert.deepEqual(utcTimes(html, ['2099-07-04 00:00:00', '2025-03-03 14:05:09.1239']), [
        { fmt: 'date', datetime: '2025-03-03T14:05:09.123Z', text: 'Mar 3, 2025' },
        { fmt: 'datetime-short', datetime: '2099-07-04T00:00:00.000Z', text: 'Jul 4, 12:00 AM' },
    ]);
});

test('assets: the first-run page added; phase B checked against the record', () => {
    const met = collectAssets('<script src="/js/site.js?v=a"></script>', new Map());
    assert.deepEqual(assetsRecord(addAssets({ '/js/setup-zone.js': 'z' }, met)), { '/js/setup-zone.js': 'z', '/js/site.js': 'a' });
    assert.deepEqual(assetsOutside({ '/js/site.js': 'a', '/js/setup-zone.js': 'z' }, met), []);
    assert.deepEqual(assetsOutside({ '/js/site.js': 'b' }, collectAssets('<script src="/js/site.js?v=a"></script>', new Map())),
        ['/js/site.js: a (recorded: b)']);
});
