// Service worker for ItemLogistics: makes the app and the Terminal installable, and shows our own page while the server cannot
// be reached.
// It stores one thing only: the offline page, which carries everything it needs. Pages, scripts and answers of the server always
// come from the server, so a phone never runs old scripts with new pages, and nobody sees stored data of a sign-in. Nothing is
// sent or booked later: a request without a connection fails.
// The page registers it as /sw.js?v=<version>. A new version is a new address, so the browser installs it, and its activation
// deletes the caches of every older version.
var VERSION = new URL(self.location.href).searchParams.get('v') || '0';
var CACHE = 'itemlogistics-' + VERSION;
var OFFLINE = '/Offline';

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE)
            .then(function (cache) { return cache.add(new Request(OFFLINE, { cache: 'reload' })); })
            .then(function () { return self.skipWaiting(); })
    );
});

self.addEventListener('activate', (event) => event.waitUntil(takeOver()));

// This version begins: what older ones stored goes, the browser may ask for a page while the worker still starts, and the pages
// that are open already belong to it.
async function takeOver() {
    const stored = await caches.keys(), older = stored.filter((name) => name !== CACHE);
    await Promise.all(older.map((name) => caches.delete(name)));
    await self.registration.navigationPreload?.enable();
    await self.clients.claim();
}

// Only opening a page is handled: from the server, or the offline page when the server cannot be reached.
// Everything else, sending a form included, goes to the server untouched.
self.addEventListener('fetch', function (event) {
    var request = event.request;
    if (request.mode !== 'navigate' || request.method !== 'GET') return;
    // The certificate for the devices: the browser itself has to see its type to offer the installation
    if (/^\/ca(-new)?\.(crt|pem)$/i.test(new URL(request.url).pathname)) return;
    var fromServer = Promise.resolve(event.preloadResponse).then(function (preloaded) { return preloaded || fetch(request); });
    // A file (CSV, backup) is opened like a page as well. It never gets the offline page: that page would
    // fetch the file again and again once the server is back.
    if (!isPage(request)) { event.respondWith(fromServer); return; }
    event.respondWith(fromServer.catch(function () {
        return caches.open(CACHE)
            .then(function (cache) { return cache.match(OFFLINE); })
            .then(function (page) { return page || Response.error(); });
    }));
});

// A page the browser shows, as opposed to a file it saves.
function isPage(request: Request) {
    var accept = (request.headers && request.headers.get('Accept')) || '';
    if (accept.indexOf('text/html') < 0) return false;
    var url = new URL(request.url);
    if (/^(export|download)/i.test(url.searchParams.get('handler') || '')) return false;
    if (/^\/api\//i.test(url.pathname)) return false;
    var extension = /\.([a-z0-9]+)$/i.exec(url.pathname);
    return !extension || /^html?$/i.test(extension[1]!);
}
