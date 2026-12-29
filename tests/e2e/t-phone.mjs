// t-phone.mjs <port>: the main pages on a phone (390 px, touch, #58): they open, nothing scrolls sideways, no input field
// below 16 px font (iOS would zoom in), the service worker is there, and the Terminal opens offline. Buttons lower than
// 32 px are counted for information.
import { open, ok, summary, out, watchCalls, settled, until } from './lib.mjs';
const { browser, context } = await open(+process.argv[2], { locale: 'de-DE', onContext: watchCalls, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await context.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
for (const u of ['/', '/Inventory', '/Terminal', '/Clients', '/Orders', '/Reports', '/Settings', '/UserGuide']) {
  const r = await page.goto(u); await settled(page);
  const o = await page.evaluate(async () => {
    await document.fonts.ready;
    const w = innerWidth, d = document.documentElement;
    const small = [...document.querySelectorAll('button,a.btn,input:not([type=hidden]),select')].filter(e => { const b = e.getBoundingClientRect(); return b.width && b.height < 32; }).length;
    const tiny = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]),select,textarea')]
      .filter(e => e.offsetWidth && parseFloat(getComputedStyle(e).fontSize) < 16).length;
    return { w, sw: d.scrollWidth, small, tiny };
  });
  ok(r.status() === 200 && o.sw <= o.w && o.tiny === 0, u + ': opens, no sideways scrolling, input fields at least 16 px', JSON.stringify(o));
  await page.screenshot({ path: out(process.argv[2]) + `phone${u.replace(/\W/g, '_')}.png` });
}
await page.goto('/');
ok(await until(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated')), 'service worker registered');
await context.setOffline(true);
const off = await page.goto('/Terminal').then(r => r.status(), e => e.message.split('\n')[0]);
ok(off === 200, 'offline: the Terminal still opens', off);
ok(!errs.length, 'no script errors', errs.join(' | '));
await browser.close(); summary();
