// .NET's WebUtility.HtmlEncode and HtmlDecode and the text part of a mail (#65 step 8i, lib/net-html.ts), as the
// .NET runtime does them (measured with dotnet fsi).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlDecodeNet, htmlEncodeNet, stripHtml } from '../src/lib/net-html.ts';

test('HtmlEncode and HtmlDecode as WebUtility does them, and the text part of a mail', () => {
    assert.equal(htmlEncodeNet(`&<>"' a\u00a0\u00ff\u0100é😀`), '&amp;&lt;&gt;&quot;&#39; a&#160;&#255;\u0100&#233;&#128512;');
    assert.equal(htmlEncodeNet('x\ud800y\udc00'), 'x\ufffdy\ufffd', 'a lone surrogate');
    assert.equal(htmlDecodeNet('&amp;&lt;&gt;&quot;&#39;&#160;&#x41;&#X42;&#128512;&#0;'), '&<>"\'\u00a0AB😀\u0000');
    for (const kept of ['&#xD800;', '&#55296;', '&#x110000;', '&#;', '&#x;', '&amp'])
        assert.equal(htmlDecodeNet(kept), kept, kept);
    assert.equal(stripHtml('<div>\n  <h2 a="b">Head</h2>\u00a0<p>A &amp; B&#160;C</p>\r\n</div>'), 'Head A & B C');
    assert.equal(stripHtml('a<b'), 'a<b', 'no closing bracket: no tag');
});

test('every code point comes back from the encoder through the decoder of the text part', () => {
    let wrong = 0;
    for (let cp = 0; cp <= 0x10ffff; cp++) {
        if (cp >= 0xd800 && cp <= 0xdfff) continue;
        const ch = String.fromCodePoint(cp);
        if (htmlDecodeNet(htmlEncodeNet(`a${ch}b`)) !== `a${ch}b`) wrong++;
    }
    assert.equal(wrong, 0);
});
