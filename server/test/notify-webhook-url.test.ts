// Which webhook addresses can be saved (src/notify/webhook-url.ts): the cases of WebhookUrlTests.cs (deleted in #65
// step 6d), and a table of inputs with the answer .NET 11 gave on Linux for each (Uri.TryCreate(url.Trim(),
// UriKind.Absolute), then the scheme), run once with a small .NET program when the rules moved. The rules gave .NET's
// answer for each of about 209,000 generated inputs (every scheme .NET knows, odd hosts, ports, IPv6, Unicode).
import assert from 'node:assert/strict';
import test from 'node:test';
import { urlRefusal } from '../src/notify/webhook-url.ts';

test('the cases of WebhookUrlTests: web addresses are saved, other schemes and paths are not', () => {
    for (const url of ['https://example.com/hooks/inventory', 'http://192.168.1.20:8080/hook', '  https://example.com/hook  ', 'HTTPS://EXAMPLE.COM/hook'])
        assert.equal(urlRefusal(url), null, url);
    for (const url of ['file:///etc/passwd', 'ftp://example.com/hook', 'javascript:alert(1)', 'mailto:ops@example.com'])
        assert.equal(urlRefusal(url), 'not-http', url);
    // Linux parses a bare path as a file URL
    assert.equal(urlRefusal('/hooks/inventory'), 'not-http');
    for (const url of [null, undefined, '', '   ', 'example.com/hook', 'hooks']) assert.equal(urlRefusal(url), 'not-absolute', String(url));
});

// What .NET answered: saved, "must start with http:// or https://", "a valid absolute URL is required"
const SAVED = [
    "https://example.com/hooks/inventory", "http://192.168.1.20:8080/hook", "  https://example.com/hook  ",
    "HTTPS://EXAMPLE.COM/hook", "http://host:/x", "http://host:65535/", "http://ex_ample.com/", "http://[::1]:8080/",
    "http://1.2.3/", "http://256.256.256.256/", "http://user:pass@host/", "http://host/path with space",
    "http://host/%zz", "http://\u4f8b\u3048.jp/", "http://host#frag", "http://host?q=1", "http://host/\n",
    "http://-host-/", "http://host./", "http://[fe80::1%25eth0]/", "http://0x7f.1/", "http://127.1/", "HTTP://host",
    "hTtP://host", "\u00a0https://x.y/\u00a0", "\u0085https://x.y/", "https://x.y/\u2028", "http://[::ffff:1.2.3.4]/",
    "http://x/y?%zz", "http://xn--nxasmq6b.com/", "http://\u2603.net/", "http://a.b.c.d.e/",
    "http://12345678901234567890/", "http://0/", "http://4294967295/", "http://4294967296/", "http://h:0/",
    "http://host/a\\b", "http://host/a\u0001b", "http://host/a b", "http://host/a{|}^`\"<>b", "http://host/?a b#c#d",
    "http://host/%", "http://host#a b\u0001", "http://h\u00a0x/", "http://h\u200bx/", "http://ab\u00adc/",
    "http://\u00c4\u00d6\u00dc.de/", "http://a.-b/", "http://a-.b/", "http://_/", "http://-/", "http://1/",
    "http://h:/", "http://h:00080/", "http://h:0065535/", "http://[::]/", "http://[::1]:/", "http://[::1%eth0]/",
    "http://[fe80::1%25]/", "http://@h/", "http://:@h/", "http://u:p:q@h/", "http://u p@h/", "http://u%zz@h/",
    "http://u#@h/", "http://h?@x/", "http://h/@x", "http://\u00fc@h/", "http:/\\h/", "http:\\/h/", "http://a\u2028b/",
    "http://a\u3002b/", "http://a\uff0eb/", "http://a\u00a0/", "http://\u00a0/", "http://\u00e9_b/", "http://[::1%]/",
    "http://[::1%25%]/", "http://[::1]:80/x", "http://[::1.2.3.4]/", "http://[0:0:0:0:0:0:0:0]/", "http://[::1]?x",
    "http://[::1]#x", "http://h:80?x", "http://h:80#x", "http://h:#", "http://h?", "http://h#", "http://h:65535",
    "http:/\\h", "http:\\\\h", "http://h.", "http://h./x", "http://a.b./", "http://[::1]", "http://[::1]:",
    "http://[::1]:080", "http://[::1%25eth0]:80/", "http://h\u00a01", "http://1\u00a0", "http://x\u00a01",
    "http://\u00a01", "http://a\u00a01", "http://a\u00a0a1", "http://a\u00a01a", "http://\u00e91", "http://1\u00e9",
    "http://_\u00e9", "http://\u00e9_", "http://_.\u00e9", "http://\u00e9.1", "http://_.\u00a0", "http://a.\u00a0",
    "http://\u00a0.a", "http://\u00e9.\u00e9", "http://a1.\u00e9", "http://x.1\u00a0", "http://\u00e9-1",
    "http://1-\u00e9", "http://xn--\u00e9", "http://\u00e99", "http://e9\u00e9",
];
const NOT_HTTP = [
    "file:///etc/passwd", "ftp://example.com/hook", "javascript:alert(1)", "mailto:ops@example.com",
    "/hooks/inventory", "ftp://hooks.example.test/inventory", "//host/path", "\\\\server\\share", "C:\\path",
    "c:/path", "example.com:8080/hook", "localhost:3000", "foo:", "news:comp.lang", "urn:isbn:123", "uuid:abc",
    "git+ssh://x/y", "s3://bucket", "x-y.z:1", "a1+.-:x", "/", "\\\\\\\\x", "//host", "//host/", "///x", "/ x",
    "/\u0001", "//-/x", "\\\\host", "\\\\host\\", "//host\\x", "/\\x", "//h_o/x", "//[::1]/x", "//a.b/x",
    "//1.2.3.4/x", "file://", "mailto:", "javascript:", "foo:bar baz", "wss://h", "ldap://", "news:", "uuid:",
    "foo://", "foo:///x", "foo://h/x", "foo:\u0001", "foo: x", "foo:%zz", "file:///", "xy:", "ab:/", "ab:\\x", "a:/x",
    "a:\\x", "A:/", "z:\\\\", "mailto:a@b", "news:a b", "uuid:a b", "urn:a b", "foo:a b", "javascript:a b",
    "file:\\\\\\h", "file:\\\\h", "//h.", "//\u00e9/x", "//_", "mailto:a", "mailto:a b@c", "mailto:a?x y",
    "mailto:a#x y", "mailto:a@[::1]", "mailto://x y", "mailto:a\u00e9", "news:a<b", "foo:a<b", "foo:a\\b",
    "file:\\\\\\\\h", "file:////h", "file:////", "file:\\/h", "ftp:\\\\h", "ws:\\\\h", "mailto:a/b", "mailto:a:25",
    "mailto:u:p@h", "mailto:/x", "mailto:/", "mailto:?x", "mailto:#x", "mailto:a@b/c", "mailto:[::1]", "mailto:a@b.",
    "mailto:a_b", "file:///\\\\x", "file:////x/y", "////x", "//\\\\x", "\\\\//x",
];
const NOT_ABSOLUTE = [
    "", "   ", "example.com/hook", "hooks", "hooks.example.test/inventory", "http://", "https://", "http:",
    "http:/foo", "http:foo", "http:\\\\host\\path", "http://host:99999/", "http://host:65536/",
    "http://exa mple.com/", "http://[::1/", "\\foo", "C:path", "a:b", "1abc:def", "+x:y", "http://host\u0000/",
    "http://ho\tst/", "http://host..com/", "http://.host/", "http://%41.com/", "http://a@b@c/",
    "http://*.example.com/", "http://ex!ample.com/", "http://exa$mple.com/", "http://host:8o/", "http:// host/",
    "http://host:80:80/", "https:///host", "http:///host", "http:////host", "\ufeffhttps://x.y/", "http://host\\path",
    "http://[1:2:3:4:5:6:7:8:9]/", "http://%zz/", "http://x y.com", "https://exa%2Emple.com/", "http://host;x/",
    "http://host,x/", "http://ho'st/", "http://ho\"st/", "http://ho<st/", "http://ho{st/", "http://ho|st/",
    "http://ho^st/", "http://ho`st/", "http://ho~st/", "http://ho=st/", "http://ho&st/", "http://ho+st/",
    "http://ho(st)/", "http://[::1]x/", "http://h:-1/", "http://h:+80/", "http://h: 80/", "//", "///", "\\\\",
    "//h o/x", "//host:80/x", "//h%41/x", "//*/x", "//h:/x", "//h:99999/x", "//a@b/x", "foo://exa mple/",
    "foo://a@b@c", "foo://h:99999", "foo://h:x", "ftp://exa mple/", "ftp://", "file:", "ws://x y", "ws://",
    "gopher://h o", "telnet://", "nntp://", "net.tcp://", "net.pipe://h o", "file://h o/x", "file:/x", "file:x",
    "mailto:a b", "unknown://[::1/", "x:y", "a:", "\u00e9://x", "foo\u00e9:x", "fo_o:x", "http://a..b/", "http://./",
    "http://../", "http://[v1.x]/", "http://u@/", "http://\u0080x/", "http://a b\u00e9/", "http://\u00e9 \u00e9/",
    "http://\u00e9\u0001/", "http://\u00e9\tb/", "http://\u00e9*b/", "http://\u00e9..b/", "http://u\\p@h/",
    "http://[::1%a b]/", "http://[::1]]/", "http://[::1]:99999/", "http://[]/", "http://[1.2.3.4]/", "http:/h/",
    "http:\\h", "http://\\h/", "http:///\\h", "http://h\\/", "mailto:<a>", "ldap://h o", "ldap:", "ws:/h", "wss:h",
    "foo:\\\\h o", "\\\\h o\\x", "\\\\h:1\\x", "//h..x/", "//h?x", "//h#x", "http://.", "http://a.b../",
    "http://[::1%\u00e9]/", "http://[::1%\u0001]/", "http://[::1%]]/", "http://[::1%/]/", "http://[::1%?]/",
    "http://[::1%#]/", "mailto:a@b c", "mailto:a\tb", "mailto:a\"b", "mailto:a{b", "mailto:a|b", "mailto:a\\b",
    "mailto:a%zz", "mailto:@", "mailto:a@", "mailto:a@b@c", "mailto:a,b", "mailto:a;b", "mailto:a\u0001",
    "file:/\\h o", "mailto:a:x", "mailto:a.b..c", "mailto:a\\@b", "mailto:a@b:99999", "foo://a..b", "foo://.a",
    "foo://*.b", "foo://a*b", "foo://a~b", "foo://a!b", "foo://a%41", "foo://a$b", "foo://a(b", "foo://a;b",
    "foo://a=b", "foo://a+b", "foo://a,b", "foo://a&b", "foo://a'b", "ldap://.", "ldap://a..b", "ws://.",
    "ftp://a..b", "file://a..b", "file://.", "//.", "//a..b", "mailto:.", "/////",
];

// Where a host name is checked as .NET checks it: a domain name (labels that start with a letter, a digit or a
// character from U+00A0; U+3002 and the like count as dots; U+FFFE fails) or else a UNC name (only letters count beyond
// ASCII, so "_" with U+00A0 fails), and the syntax of each scheme .NET knows
const HOSTS = [
    [null, ["http://a_\u00a0b/", "http://\u00a0_/", "http://x_\u00a0/", "http://a/\ufffe", "http://u\ufffe@a/", "http://_\u00e9/",
        "http://-\u00e9.b/", "http://\u00e9\u00e9.\u00e9/", "http://[::1%~]/"]],
    ['not-http', ["mailto:a", "foo:%", "foo:*", "foo:", "xy::", "foo:\\\\\\\\x", "foo://c:\\x", "foo://.", "foo://..", "file://a:/x",
        "ftp://_a/"]],
    ['not-absolute', ["http://_\u00a0x/", "http://_\u00a0/", "http://-\u00a0/", "http://_a\u00a0/", "http://a._\u00a0/", "http://a\u00a0._/",
        "http://a\u3002_b/", "http://_\u3002b/", "http://a.\u3002b/", "http://a\u3002\u3002b/", "http://\u3002/", "http://a\ufffe/",
        "http://5\ufffe20/", "http://[::1%!]/", "http:1", "http:\u00e9", "ldap:", "ldap:x", "wss:h", "mailto:@", "mailto:.", "mailto:~",
        "foo://...", "vsmacros:", "vsmacros://a:", "file:///\\*", "file://\\\\~?\\a~", "file:///b:x", "file:////~a", "file:////]",
        "//\ufffe", "//a\ufffe/x", "file://\ufffe_", "net.tcp://_a/", "net.pipe://a:1/"]],
] as const;

test('every input of the table gets the answer .NET gave', () => {
    for (const [expected, inputs] of HOSTS) for (const url of inputs) assert.equal(urlRefusal(url), expected, JSON.stringify(url));
    for (const [expected, inputs] of [[null, SAVED], ['not-http', NOT_HTTP], ['not-absolute', NOT_ABSOLUTE]] as const)
        for (const url of inputs) assert.equal(urlRefusal(url), expected, JSON.stringify(url));
});

test('the lengths .NET counts: the host, its DNS labels, the scheme; the address itself has no limit', () => {
    const labels = (n: number, k: number): string => Array(k).fill('a'.repeat(n)).join('.');
    for (const host of ['a'.repeat(256), `${'x'.repeat(255)}.`, `${'x'.repeat(127)}.${'y'.repeat(127)}`, labels(60, 20), labels(63, 10), 'é'.repeat(256)])
        assert.equal(urlRefusal(`http://${host}/`), null, `${host.length} characters`);
    for (const host of ['a'.repeat(257), `${'x'.repeat(256)}.`, `${'x'.repeat(128)}.${'y'.repeat(128)}`, `${labels(64, 1)}.${labels(10, 30)}`,
        `${'é'.repeat(63)}.${labels(63, 4)}`])
        assert.equal(urlRefusal(`http://${host}/`), 'not-absolute', `${host.length} characters`);
    assert.equal(urlRefusal(`http://h/${'x'.repeat(70_000)}`), null);
    assert.equal(urlRefusal(`${'a'.repeat(1024)}:x`), 'not-http');
    assert.equal(urlRefusal(`${'a'.repeat(1025)}:x`), 'not-absolute');
    assert.equal(urlRefusal(`/${'x'.repeat(70_000)}`), 'not-http');
});
