// The colours of the tags (browser/tag-input.ts, #336): the field and the lists of the browser draw a tag as the Tags tab of the
// settings does, which gets it from the server. The field itself is in tests/e2e/t-add-fields.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { tagColor } from '../src/modules/settings/tags.ts';
import { webText } from './web-files.ts';

const page = vm.createContext({ document: { addEventListener() {}, querySelectorAll: () => [] }, addEventListener() {}, t: (text: string) => text }) as unknown as
    { window: unknown; tagColor(name: string): string; tagPillHtml(name: string): string };
page.window = page;
for (const name of ['js/site.js', 'js/tag-input.js']) vm.runInContext(webText(name), page as object);

const NAMES = ['', 'a', 'Fragile', 'FRAGILE', 'fragile', 'Öl', 'ÄÖÜ ẞ', 'a much longer name of a tag 12345', '😀 tag', '100 % <b>', 'Ведро', '工具', 'ΟΔΟΣ', 'İzmir',
    ...Array.from({ length: 60 }, (_, i) => `Tag ${i}`)];

test('a tag has the same colour in the browser and in the settings', () => {
    const seen = new Set<string>();
    for (const name of NAMES) {
        const { color, darkText } = tagColor(name);
        seen.add(color);
        assert.equal(page.tagColor(name), color, name);
        assert.equal(/class="[^"]*\btext-dark\b/.test(page.tagPillHtml(name)), darkText, name);
        assert.ok(page.tagPillHtml(name).includes(`style="background:${color}"`), name);
    }
    assert.equal(seen.size, 11, 'every colour was in it');
});

test('the name of a tag is text in its HTML', () => {
    const pill = page.tagPillHtml('<img src=x onerror="a()"> & Co');
    assert.match(pill, /^<span class="badge rounded-pill[^"<>]*" style="background:#[0-9a-f]{6}">&lt;img src=x onerror=&quot;a\(\)&quot;&gt; &amp; Co<\/span>$/);
});
