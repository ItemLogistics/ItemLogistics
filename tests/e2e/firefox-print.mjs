// Prints pages to PDF in Firefox. Playwright's page.pdf() works only in Chromium, but the same Firefox build answers
// Marionette, Firefox's own remote protocol, and that one can print.
// const fx = await openFirefox(port, token);   token: signIn(port).cookie; the browser is signed in and on no page yet
// await fx.go('/Reports'); await fx.run('return document.title'); await fx.pdf(file); await fx.close();
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exe, out } from './lib.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The preferences of the fresh profile: a free port from the system for Marionette (0), and the proxy that is not there
// (noNet in lib.mjs), so that the browser cannot reach the internet. Playwright's Firefox would send localhost there too.
const prefs = {
  'marionette.port': 0,
  'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': 9,
  'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': 9, 'network.proxy.failover_direct': false,
  'network.proxy.no_proxies_on': 'localhost,127.0.0.1',
};

// The wire: every message is "<bytes>:<json>". Firefox greets, then a request [0, id, command, parameters] gets the
// answer [1, id, error, result].
async function wire(port) {
  const socket = connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
  const waiting = new Map();
  let data = Buffer.alloc(0), last = 0, gone = null, greeted;
  const greeting = new Promise(resolve => { greeted = resolve; });
  const end = error => {
    gone ??= error ?? new Error('Firefox closed the connection');
    for (const { reject } of waiting.values()) reject(gone);
    waiting.clear();
    greeted();
  };
  socket.on('error', end);
  socket.on('close', () => end());
  socket.on('data', chunk => {
    data = Buffer.concat([data, chunk]);
    for (;;) {
      const colon = data.indexOf(':');
      if (colon < 0) return;
      const stop = colon + 1 + Number(data.toString('latin1', 0, colon));
      if (data.length < stop) return;
      const message = JSON.parse(data.toString('utf8', colon + 1, stop));
      data = data.subarray(stop);
      if (!Array.isArray(message)) { greeted(); continue; }
      const [, id, error, result] = message, call = waiting.get(id);
      waiting.delete(id);
      if (error) call?.reject(new Error(`${error.error}: ${error.message}`)); else call?.resolve(result);
    }
  });
  await greeting;
  return {
    send(command, parameters = {}) {
      if (gone) return Promise.reject(gone);
      const id = ++last, text = JSON.stringify([0, id, command, parameters]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${command}: no answer within 60 s`)); }, 60000);
        const done = settle => value => { clearTimeout(timer); settle(value); };
        waiting.set(id, { resolve: done(resolve), reject: done(reject) });
        socket.write(`${Buffer.byteLength(text)}:${text}`);
      });
    },
    end: () => socket.destroy(),
  };
}

export async function openFirefox(port, token) {
  const base = `http://localhost:${port}`;
  const profile = mkdtempSync(join(out(port), 'firefox-'));
  writeFileSync(join(profile, 'user.js'), Object.entries(prefs).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`).join(''));
  const firefox = spawn(exe.firefox, ['--headless', '--marionette', '--no-remote', '--profile', profile], { stdio: 'ignore' });
  let failed = null, browser = null;
  const ended = new Promise(resolve => { firefox.once('exit', resolve); firefox.once('error', error => { failed = error; resolve(); }); });
  const running = () => !failed && firefox.exitCode === null && firefox.signalCode === null;

  const close = async () => {
    try {
      browser?.end();
      if (running()) firefox.kill('SIGTERM');
      await Promise.race([ended, sleep(10000)]);
      if (running()) { firefox.kill('SIGKILL'); await ended; }
    } finally { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  };

  try {
    // Firefox writes the port it took into the profile
    const file = join(profile, 'MarionetteActivePort');
    let taken = 0;
    for (const start = Date.now(); !taken; await sleep(100)) {
      if (!running()) throw failed ?? new Error('Firefox ended at its start');
      if (Date.now() - start > 60000) throw new Error('Firefox did not open its remote port within 60 s');
      if (existsSync(file)) taken = Number(readFileSync(file, 'utf8'));
    }
    browser = await wire(taken);
    await browser.send('WebDriver:NewSession');
    const go = path => browser.send('WebDriver:Navigate', { url: base + path });
    await go('/Auth/Login');
    await browser.send('WebDriver:AddCookie', { cookie: { name: 'inv_session', value: token, path: '/', httpOnly: true } });
    return {
      go,
      // The value the script returns; it runs in the page like a function body
      run: async script => (await browser.send('WebDriver:ExecuteScript', { script, args: [] })).value,
      // page: a paper size in cm, { width: 21, height: 29.7 }; without it the page's own @page rule counts
      async pdf(file, page) { writeFileSync(file, Buffer.from((await browser.send('WebDriver:Print', page ? { page } : {})).value, 'base64')); },
      close,
    };
  } catch (error) { await close(); throw error; }
}
