// t-code.mjs <port>: the code blocks of the user guide are readable (#41): contrast of text to background at least 4.5:1
// (WCAG AA). Other text in the guide below 4.5:1 is listed for information.
import { open, ok, summary, out } from './lib.mjs';
const { browser, page } = await open(+process.argv[2], { locale: 'de-DE', viewport: { width: 1200, height: 900 } });
await page.goto('/UserGuide'); const f = page.frameLocator('iframe'); await f.locator('pre').first().waitFor();
const guide = await (await page.$('iframe')).contentFrame();
// relative luminance of a CSS colour and the contrast of two, as WCAG defines them
await guide.evaluate(() => {
  window.lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; });
    return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  window.contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
});
const code = await guide.evaluate(() => [...document.querySelectorAll('pre code')]
  .map(c => +contrast(getComputedStyle(c).color, getComputedStyle(c.closest('pre')).backgroundColor).toFixed(1)));
ok(code.length > 0 && code.every(r => r >= 4.5), 'code blocks: contrast at least 4.5:1', code.join());
const other = await guide.evaluate(() => {
  const bg = e => { for (; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none') return null;
    const m = s.backgroundColor.match(/[\d.]+/g); if (m.length < 4 || +m[3] > .9) return s.backgroundColor; } return 'rgb(255,255,255)'; };
  const out = {};
  for (const e of document.querySelectorAll('body *')) {
    if (!e.offsetParent || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const b = bg(e); if (!b) continue; const r = contrast(getComputedStyle(e).color, b);
    if (r < 4.5) { const k = e.tagName + '.' + e.className + ' ' + r.toFixed(1) + ' "' + e.textContent.trim().slice(0, 30) + '"'; out[k] = (out[k] || 0) + 1; }
  }
  return out;
});
console.log('     other text below 4.5:1 (information):', JSON.stringify(other));
await f.locator('pre').first().scrollIntoViewIfNeeded(); await page.screenshot({ path: out(process.argv[2]) + 'code.png' });
await browser.close(); summary();
