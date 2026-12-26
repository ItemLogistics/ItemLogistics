// Tests for the service worker and pwa.js, run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { webText } from './script-page.mjs';


// The service worker in an empty worker scope. `stored` holds the caches by name, `network` answers fetch.
function worker(version, { stored = {}, network = () => Promise.resolve({ from: 'network' }), preloads = true } = {}) {
    const listeners = {};
    const caches = {
        open: async name => {
            const cache = stored[name] || (stored[name] = {});
            return {
                add: async request => { cache[request.url] = { from: 'cache', url: request.url, mode: request.cache }; },
                match: async url => cache[url]
            };
        },
        keys: async () => Object.keys(stored),
        delete: async name => delete stored[name]
    };
    const scope = {
        URL, Promise,
        location: { href: `https://inventory.test/sw.js?v=${encodeURIComponent(version)}` },
        caches, fetch: network,
        Request: class { constructor(url, init) { this.url = url; this.cache = init && init.cache; } },
        Response: { error: () => ({ from: 'error' }) },
        addEventListener: (type, fn) => { listeners[type] = fn; },
        skipWaiting: async () => { scope.skipped = true; },
        clients: { claim: async () => { scope.claimed = true; } },
        registration: preloads ? { navigationPreload: { enable: async () => { scope.preload = true; } } } : {}
    };
    scope.self = scope;
    vm.createContext(scope);
    vm.runInContext(webText('sw.js'), scope);
    const run = async (type, event = {}) => {
        let waited = null, answer;
        listeners[type](Object.assign(event, { waitUntil: p => { waited = p; }, respondWith: p => { answer = p; } }));
        await waited;
        return answer;
    };
    return { scope, stored, run };
}

const headers = accept => ({ get: name => (name.toLowerCase() === 'accept' ? accept : null) });
const navigation = (url, method = 'GET', accept = 'text/html,application/xhtml+xml,*/*;q=0.8') =>
    ({ request: { url, mode: 'navigate', method, headers: headers(accept) } });

test('the cache is named after the version, and holds only the offline page', async () => {
    const { stored, run, scope } = worker('26.1215.1000-abc');
    await run('install');

    assert.deepEqual(Object.keys(stored), ['itemlogistics-26.1215.1000-abc']);
    assert.deepEqual(Object.keys(stored['itemlogistics-26.1215.1000-abc']), ['/Offline']);
    assert.equal(stored['itemlogistics-26.1215.1000-abc']['/Offline'].mode, 'reload');   // never from the browser's cache
    assert.equal(scope.skipped, true);
});

test('a new version deletes the caches of all older ones', async () => {
    // The second one as the releases before #344 named it: a browser that comes from there has it
    const stored = { 'itemlogistics-1.0-old': { '/Offline': {} }, 'inventory-store-1.0-older': { '/Offline': {} } };
    const { run, scope } = worker('1.1-new', { stored });
    await run('install');
    await run('activate');

    assert.deepEqual(Object.keys(stored), ['itemlogistics-1.1-new']);
    assert.equal(scope.claimed, true);
});

test('a new version lets the browser load a page ahead, and takes over the open pages also where it cannot', async () => {
    for (const preloads of [true, false]) {
        const { run, scope } = worker('1', { preloads });
        await run('activate');
        assert.deepEqual([scope.preload ?? false, scope.claimed], [preloads, true]);
    }
});

test('pages come from the server while it answers', async () => {
    const { run } = worker('1');
    await run('install');
    assert.deepEqual(await run('fetch', navigation('https://inventory.test/Terminal')), { from: 'network' });
});

test('without a connection, opening a page shows the offline page', async () => {
    const { run } = worker('1', { network: () => Promise.reject(new TypeError('Failed to fetch')) });
    await run('install');
    const page = await run('fetch', navigation('https://inventory.test/Terminal'));
    assert.equal(page.url, '/Offline');
});

test('a file opened like a page never gets the offline page', async () => {
    const { run } = worker('1', { network: () => Promise.reject(new TypeError('Failed to fetch')) });
    await run('install');
    for (const url of [
        'https://inventory.test/Reports?handler=ExportCsv',
        'https://inventory.test/Reports?handler=ExportLostCsv&show=writtenoff',
        'https://inventory.test/Settings?handler=DownloadBackup',
        'https://inventory.test/api/clients/3/history.csv?show=All',
        'https://inventory.test/api/inventory/search?q=x'
    ]) await assert.rejects(run('fetch', navigation(url)), TypeError, url);
    // Only a page the browser shows
    await assert.rejects(run('fetch', navigation('https://inventory.test/Inventory', 'GET', 'application/octet-stream')), TypeError);
    assert.equal((await run('fetch', navigation('https://inventory.test/nope.html'))).url, '/Offline');
});

test('a file comes from the answer the browser loaded ahead, so it is made once', async () => {
    const { run } = worker('1', { network: () => assert.fail('asked twice') });
    const file = await run('fetch', Object.assign(navigation('https://inventory.test/Settings?handler=DownloadBackup'),
        { preloadResponse: Promise.resolve({ from: 'preload' }) }));
    assert.deepEqual(file, { from: 'preload' });
});

test('the answer the browser loaded ahead is used', async () => {
    const { run } = worker('1', { network: () => assert.fail('asked twice') });
    const page = await run('fetch', Object.assign(navigation('https://inventory.test/'), { preloadResponse: Promise.resolve({ from: 'preload' }) }));
    assert.deepEqual(page, { from: 'preload' });
});

test('scripts, answers of the server and sent forms are left alone', async () => {
    const { run } = worker('1');
    for (const request of [
        { url: 'https://inventory.test/js/site.js', mode: 'no-cors', method: 'GET' },
        { url: 'https://inventory.test/api/inventory/status/1', mode: 'cors', method: 'GET' },
        { url: 'https://inventory.test/api/inventory/checkout', mode: 'cors', method: 'POST' },
        { url: 'https://inventory.test/Settings?handler=Save', mode: 'navigate', method: 'POST' }
    ]) assert.equal(await run('fetch', { request }), undefined, request.url);
});

test('the certificate for the devices is left to the browser, which has to see its type; what only looks like it is a page', async () => {
    const { run } = worker('1', { network: () => assert.fail('asked by the worker') });
    for (const path of ['/ca.crt', '/ca.pem', '/ca-new.crt', '/ca-new.pem', '/CA.CRT', '/ca.crt?a=1'])
        assert.equal(await run('fetch', navigation('http://inventory.test' + path)), undefined, path);
    const other = worker('1');
    for (const path of ['/ca.crtx', '/ca.crt/x', '/x/ca.crt', '/ca-old.crt', '/ca'])
        assert.deepEqual(await other.run('fetch', navigation('http://inventory.test' + path)), { from: 'network' }, path);
});

// pwa.js in an empty page. `online` is navigator.onLine, `health` answers /health (true, false or a promise).
function page({ online = true, standalone = false, health = true } = {}) {
    const capture = [], bubble = [], others = {};
    const toasts = [], checks = [], sent = [], released = [];
    const window = {
        console, Promise, clearTimeout,
        setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref(); return timer; },   // the test does not wait for them
        localStorage: { setItem() {} },
        navigator: { onLine: online, userAgent: 'test', maxTouchPoints: 0 },
        matchMedia: () => ({ matches: standalone }),
        document: {
            readyState: 'complete', currentScript: null, documentElement: { lang: 'de' },
            getElementById: () => null, querySelectorAll: () => [],
            addEventListener() {},
            createEvent: () => ({ initEvent(type) { this.type = type; } })
        },
        addEventListener: (type, fn, useCapture) => {
            if (type === 'submit') (useCapture ? capture : bubble).push(fn); else (others[type] = others[type] || []).push(fn);
        },
        removeEventListener: (type, fn) => { others[type] = (others[type] || []).filter(other => other !== fn); },
        fetch: (url, init) => {
            checks.push([url, init.cache]);
            return Promise.resolve(health).then(ok => (ok === 'down' ? Promise.reject(new TypeError('Failed to fetch')) : { ok }));
        },
        AbortController: class { constructor() { this.signal = {}; } abort() {} },
        showToast: (text, kind) => toasts.push([text, kind]),
        noConnection: () => 'no connection'
    };
    window.window = window;
    vm.createContext(window);
    vm.runInContext(webText('js/pwa.js'), window);

    // The browser: capture on window, the page's own handlers, then the bubbling ones on window. Without
    // preventDefault the form is sent.
    function dispatch(form, submitter, pageHandler) {
        const event = {
            target: form, submitter, defaultPrevented: false, stopped: false,
            preventDefault() { this.defaultPrevented = true; },
            stopImmediatePropagation() { this.stopped = true; }
        };
        for (const fn of capture) { fn(event); if (event.stopped) break; }
        if (!event.stopped && pageHandler) pageHandler(event);
        if (!event.stopped) for (const fn of bubble) fn(event);
        if (!event.defaultPrevented) sent.push([form.name, submitter ? submitter.value : null]);
        return event;
    }
    function form(method, { name = 'form', pageHandler = null } = {}) {
        const f = {
            name, tagName: 'FORM', pageRuns: 0,
            getAttribute: attr => (attr === 'method' ? method : null),
            dispatchEvent(e) { released.push([f.name, e.type]); },
            requestSubmit(submitter) { dispatch(f, submitter, f.pageHandler); }
        };
        f.pageHandler = e => { f.pageRuns++; if (pageHandler) pageHandler(e); };
        f.click = (submitter = null) => dispatch(f, submitter, f.pageHandler);
        return f;
    }
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    // Other events on window: beforeunload, pointerdown, keydown, focus
    const fire = (type, event = {}) => (others[type] || []).slice().forEach(fn => fn(event));
    return { window, toasts, checks, sent, released, form, settle, fire };
}

test('the way to install follows the browser', () => {
    const { pwaInstallKind } = page().window;
    const env = (o) => Object.assign({ standalone: false, secure: true, prompt: false, ios: false, android: false }, o);

    assert.equal(pwaInstallKind(env({ standalone: true, prompt: true })), 'installed');
    assert.equal(pwaInstallKind(env({ prompt: true, android: true })), 'prompt');
    assert.equal(pwaInstallKind(env({ ios: true })), 'ios');
    assert.equal(pwaInstallKind(env({ ios: true, secure: false })), 'http');
    assert.equal(pwaInstallKind(env({ android: true, secure: false })), 'http');
    assert.equal(pwaInstallKind(env({})), 'other');
});

test('a form is not sent without a connection, and says so', async () => {
    const { toasts, checks, sent, form, settle } = page({ online: false });
    const f = form('post');
    assert.equal(f.click().defaultPrevented, true);
    await settle();
    assert.deepEqual(toasts, [['no connection', 'danger']]);
    assert.deepEqual(checks, []);                        // nothing was asked either
    assert.deepEqual(sent, []);
    form('get').click();                                 // searching and filtering open a page, which shows the offline page
    assert.deepEqual(sent, [['form', null]]);
});

test('a form is sent once the server has answered, with the button that was pressed', async () => {
    const { toasts, checks, sent, form, settle } = page({ online: true });
    const f = form('post');
    assert.equal(f.click({ form: f, value: 'save', getAttribute: () => null }).defaultPrevented, true);   // held back for the question
    assert.deepEqual(checks, [['/health', 'no-store']]);
    await settle();
    assert.deepEqual(sent, [['form', 'save']]);
    assert.equal(f.pageRuns, 1);                         // a confirm() of the page is not asked twice
    assert.deepEqual(toasts, []);
});

test('the server is down but the device is online: the form stays, with the message', async () => {
    for (const health of [false, 'down']) {
        const { toasts, sent, form, settle } = page({ online: true, health });
        form('post').click();
        await settle();
        assert.deepEqual(sent, [], String(health));
        assert.deepEqual(toasts, [['no connection', 'danger']]);
    }
});

test('a double click sends the form once', async () => {
    let answer;
    const { checks, sent, form, settle } = page({ online: true, health: new Promise(resolve => { answer = resolve; }) });
    const f = form('post');
    f.click();
    f.click();
    answer(true);
    await settle();
    f.click();                                           // the page is on its way to the next one
    await settle();
    assert.equal(checks.length, 1);
    assert.equal(sent.length, 1);
});

test('a form the page stops itself is left alone', async () => {
    const { checks, sent, form, settle } = page({ online: true });
    form('post', { pageHandler: e => e.preventDefault() }).click();     // a confirm() answered with Cancel, or a form sent by script
    await settle();
    assert.deepEqual(checks, []);
    assert.deepEqual(sent, []);
});

// site.js in an empty page. `online` is navigator.onLine, `network` answers fetch.
function siteScript({ online = true, network = () => Promise.reject(new TypeError('Failed to fetch')) } = {}) {
    const calls = [];
    const window = { console, Promise, URL, Request, Headers, location: new URL('http://localhost/'), t: text => text,
        fetch: (url, init) => { calls.push([url, init && init.method]); return network(); }, addEventListener() {}, navigator: { onLine: online },
        document: { addEventListener() {}, getElementById: () => null, querySelector: () => null } };
    window.window = window;
    vm.createContext(window);
    vm.runInContext(webText('js/site.js'), window);
    return { window, calls };
}

test('a booking without an answer does not claim it was not sent', async () => {
    const { window } = siteScript();
    await assert.rejects(window.apiSend('/api/inventory/checkout', { itemId: 1 }), message => message === window.noAnswer());
    await assert.rejects(window.apiFetch('/api/clients/3', { method: 'DELETE' }), message => message === window.noAnswer());
    assert.match(window.noAnswer(), /^No answer from the server\. It may have been saved\. Check before trying again\.$/);
    assert.doesNotMatch(window.noAnswer(), /Not sent/);
});

test('a refused booking shows the text of its answer: plain, or the error of a JSON answer', async () => {
    const refusal = (status, text) => siteScript({ network: async () => ({ ok: false, status, url: 'http://localhost/api/inventory/checkout', text: async () => text }) })
        .window.apiSend('/api/inventory/checkout', { itemId: 1 }).then(() => 'booked', message => message);
    assert.equal(await refusal(400, 'Only 5 available. Cannot check out 6.'), 'Only 5 available. Cannot check out 6.');
    assert.equal(await refusal(503, '{"error":"The data is in use right now."}'), 'The data is in use right now.');
    assert.equal(await refusal(400, '{"error":"The request is not valid."}\n'), 'The request is not valid.');
    // Braces that hold no error text are shown as they are, an error page never
    for (const text of ['{"message":"x"}', '{Drill} is not available.']) assert.equal(await refusal(400, text), text);
    assert.equal(await refusal(500, '<html></html>'), 'Something went wrong ({0}).');
});

test('without a network a booking is not sent at all, and says so', async () => {
    const { window, calls } = siteScript({ online: false });
    await assert.rejects(window.apiSend('/api/inventory/checkout', { itemId: 1 }), message => message === window.noConnection());
    assert.deepEqual(calls, []);
    assert.match(window.noConnection(), /^Not sent: .*What was typed is still here/);
});

test('reading something says there is no connection', async () => {
    const { window } = siteScript();
    await assert.rejects(window.apiGet('/api/inventory/status/1'), message => message === window.noServer());
    assert.equal(window.noServer(), 'No connection to the server.');
});

test('the page hears when a form really goes (site.js forgets what signing out forgets only then), not when it is held back', async () => {
    for (const [online, health, goes] of [[true, true, true], [false, true, false], [true, false, false], [true, 'down', false]]) {
        const { released, form, settle } = page({ online, health });
        form('post', { name: 'logout' }).click();
        await settle();
        assert.deepEqual(released, goes ? [['logout', 'pwa-release']] : [], `${online} ${health}`);
    }
});

test('the page asked before leaving and Cancel kept it: the form is free again at the next tap, not after 15 seconds', async () => {
    const { checks, sent, form, settle, fire } = page({ online: true });
    const f = form('post');
    f.click();
    await settle();
    assert.equal(sent.length, 1);
    fire('beforeunload', { defaultPrevented: true });     // the page asked, and the answer was Cancel: the page is still there
    f.click();                                           // without a tap first the form is still busy (a keyboard user's Enter comes with keydown)
    await settle();
    assert.equal(sent.length, 1);
    fire('pointerdown');
    f.click();
    await settle();
    assert.equal(checks.length, 2);
    assert.equal(sent.length, 2);

    // Not asked: the page leaves, a second click meanwhile still sends nothing
    const other = page({ online: true });
    const g = other.form('post');
    g.click();
    await other.settle();
    other.fire('beforeunload', { defaultPrevented: false });
    other.fire('pointerdown');
    g.click();
    await other.settle();
    assert.equal(other.sent.length, 1);
});
