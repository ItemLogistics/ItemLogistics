// The texts of a page (pages/texts.ts): t, tn as Texts.Tn (one only for a count of exactly 1), THtml as HtmlTexts.THtml
// (the sentence as markup, its values escaped) and N (the literal itself).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html } from '../src/pages/html.ts';
import { pageTexts } from '../src/pages/texts.ts';
import { texts } from './pages-helpers.ts';

const en = pageTexts(texts, 'en'), de = pageTexts(texts, 'de');

test('t translates and fills the values', () => {
    assert.equal(en.lang, 'en');
    assert.equal(en.t('Error'), 'Error');
    assert.equal(de.t('Error'), 'Fehler');
    assert.equal(de.t('v{0} available', '1.2'), texts.translator('de')('v{0} available', '1.2'));
    assert.equal(de.t('A text no catalog has'), 'A text no catalog has');
});

test('tn picks the first text only for a count of exactly 1, the count filling {0}', () => {
    assert.equal(en.tn(1, '{0} item', '{0} items'), '1 item');
    for (const n of [0, 2, -1, 11]) assert.equal(en.tn(n, '{0} item', '{0} items'), `${n} items`);
    assert.equal(en.tn(3, '{0} of {1}', '{0} of {1} all', 'x'), '3 of x all');
    assert.equal(texts.plural('en')(1, '{0} item', '{0} items'), '1 item');
});

test('THtml keeps the translated sentence as markup and escapes the values', () => {
    assert.equal(de.THtml('Request ID: <code>{0}</code>', '<b>"&\'').toString(),
        `${de.t('Request ID: <code>{0}</code>').replace('{0}', '&lt;b&gt;&quot;&amp;&#39;')}`);
    assert.match(de.THtml('Request ID: <code>{0}</code>', 'x').toString(), /<code>x<\/code>/);
    assert.equal(en.THtml('Tap {0} to consume, {1} to add stock.', html`<b>−</b>`, html`<b>+</b>`).toString(),
        'Tap <b>−</b> to consume, <b>+</b> to add stock.');
});

test('N returns the literal as it is, in every language', () => {
    assert.equal(de.N('Error'), 'Error');
    assert.equal(en.N('Error'), 'Error');
});
