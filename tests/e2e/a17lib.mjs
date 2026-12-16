// a17lib.mjs: helpers for the Android 17 emulator (inv-test-37, emulator-5600): adb, uiautomator, Chrome over DevTools (host port 7109).
import { createRequire } from 'module'; import { execFileSync } from 'child_process';
const require = createRequire(import.meta.url);
export const pw = require('playwright-core');
export const H = new URL('.', import.meta.url).pathname.replace(/\/$/, ''), P = H + '/android', OUT = H + '/.data/a17';
export const adb = (...a) => execFileSync(P + '/adb37', a).toString();
export const ui = (...a) => { try { return execFileSync('python3', ['-I', P + '/ui.py', ...a], { env: { ...process.env, ADB: 'adb37' } }).toString().trim(); } catch (e) { return (e.stdout || '').toString().trim(); } };
export const shot = name => { ui('shot', `${OUT}/${name}.png`); return `${OUT}/${name}.png`; };
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export let failures = 0;
export const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
export const info = (what) => console.log(`  info ${what}`);
export const connect = async () => {
  try { adb('forward', 'tcp:7109', 'localabstract:chrome_devtools_remote'); } catch {}
  const browser = await pw.chromium.connectOverCDP('http://localhost:7109');
  return { browser, ctx: browser.contexts()[0] };
};
export const pageAt = async (ctx, test, ms = 20000) => {
  for (let t = 0; t < ms; t += 500) {
    const p = ctx.pages().filter(p => test(p.url())).pop();
    if (p) return p;
    await sleep(500);
  }
  return null;
};
// The page that runs as the installed app (display-mode standalone).
export const appPage = async (ctx, ms = 20000) => {
  for (let t = 0; t < ms; t += 500) {
    for (const p of ctx.pages()) if (await p.evaluate(() => matchMedia('(display-mode: standalone)').matches).catch(() => false)) return p;
    await sleep(500);
  }
  return null;
};
export const top = () => (adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find(l => /topResumedActivity/.test(l)) || '').trim();
