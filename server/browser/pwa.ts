// ItemLogistics as an app on phones and tablets: the service worker, "Install as app" in the user menu,
// and forms that are not sent without a connection. Loaded after site.js where there is one (server/src/pages/layout/head.ts).
(function () {
    var script = document.currentScript as HTMLScriptElement | null;

    // The offline page has no other way to know the language of the app.
    try { localStorage.setItem('it-lang', document.documentElement.lang || 'en'); } catch (e) { }

    if ('serviceWorker' in navigator && script && script.dataset.sw) {
        // Once the page is there. Without it the app still works, only without the offline page.
        const address = script.dataset.sw;
        window.addEventListener('load', () => navigator.serviceWorker.register(address).catch(() => {}));
    }

    // ── Install as app ──────────────────────────────────────────────────────
    // Which way the app can be installed here. env: { standalone, secure, prompt, ios, android }.
    //   installed  already runs as the app: nothing to offer
    //   prompt     the browser installs it at once (Chrome, Edge, Samsung Internet)
    //   ios        iPhone and iPad: Share, then Add to Home Screen
    //   http       phones install only from https:// addresses
    //   other      the browser's own menu
    window.pwaInstallKind = function (env) {
        if (env.standalone) return 'installed';
        if (env.prompt) return 'prompt';
        if (!env.secure) return 'http';
        if (env.ios) return 'ios';
        return 'other';
    };

    function environment() {
        var ua = navigator.userAgent || '';
        return {
            standalone: (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || (navigator as PwaNavigator).standalone === true,
            secure: window.isSecureContext === true,
            prompt: !!deferred,
            // iPadOS reports itself as a Mac, but a Mac has no touch screen.
            ios: /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1),
            android: /Android/.test(ua)
        };
    }

    var deferred: PwaPromptEvent | null = null;
    window.addEventListener('beforeinstallprompt', function (e) {
        e.preventDefault();          // offered from the menu, not by the browser at a random moment
        deferred = e as PwaPromptEvent;
    });
    window.addEventListener('appinstalled', function () {
        deferred = null;
        var modal = document.getElementById('installAppModal');
        if (modal && window.bootstrap) bootstrap.Modal.getOrCreateInstance(modal).hide();
    });

    function showEntry() {
        var entry = document.getElementById('install-app-entry');
        if (entry) entry.hidden = environment().standalone;
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showEntry); else showEntry();

    window.installApp = function () {
        var env = environment();
        var kind = pwaInstallKind(env);
        // On a phone or tablet with Android the browser asks right away. On a computer the dialog also has the
        // code for the phone, but not for an http:// address, which a phone cannot install from.
        if (kind === 'prompt' && env.android) return promptInstall();
        openDialog(kind, !(env.ios || env.android) && kind !== 'http');
    };

    function promptInstall() {
        var e = deferred;
        if (!e) return Promise.resolve();
        deferred = null;             // a prompt can be shown once
        e.prompt();
        return e.userChoice.then(function (choice) {
            if (choice && choice.outcome === 'accepted') {
                var modal = document.getElementById('installAppModal');
                if (modal && window.bootstrap) bootstrap.Modal.getOrCreateInstance(modal).hide();
            }
        }, function () { });
    }

    function openDialog(kind: string, withCode: boolean) {
        var modal = document.getElementById('installAppModal');
        if (!modal) return;
        modal.querySelectorAll<HTMLElement>('[data-install]').forEach(function (part) {
            part.hidden = part.getAttribute('data-install') !== kind;
        });
        var box = document.getElementById('install-app-code')!;
        box.hidden = !withCode;
        if (withCode) drawCode();
        bootstrap.Modal.getOrCreateInstance(modal).show();
    }

    // The address of this page as a QR code, to open it on the phone. The library is only loaded here.
    function drawCode() {
        var address = location.origin + location.pathname + location.search;
        document.getElementById('install-app-address')!.textContent = address;
        loadQrLibrary().then(function () {
            QRCode!.toCanvas(document.getElementById('install-app-qr') as HTMLCanvasElement, address, { width: 180, margin: 1 });
        }, function () { });
    }

    var qrLoading: Promise<unknown> | null = null;
    function loadQrLibrary() {
        if (window.QRCode) return Promise.resolve();
        return qrLoading || (qrLoading = new Promise(function (resolve, reject) {
            var s = document.createElement('script');
            s.src = '/lib/qrcode/qrcode.js';
            s.onload = resolve;
            s.onerror = function () { qrLoading = null; reject(); };
            document.head.appendChild(s);
        }));
    }

    document.addEventListener('click', function (e) {
        if ((e.target as Element).closest && (e.target as Element).closest('#install-app-now')) promptInstall();
    });

    // ── Forms without a connection ─────────────────────────────────────────
    // A form sent while the server cannot be reached would leave the page for the browser's error page, and
    // what was typed would be gone. So a form is sent only after the server has answered a short question;
    // otherwise it stays on the page and says so. Nothing is sent later. Forms sent by script get their
    // message from apiFetch in site.js.
    var CHECK_MS = 4000;
    var released: HTMLFormElement | null = null;     // the form that passed the check: its next submit goes through untouched

    // The page's own handlers ran on the first submit already (a confirm() among them), so the second one,
    // made here, goes straight to the browser.
    window.addEventListener('submit', function (e) {
        if (released && e.target === released) { released = null; e.stopImmediatePropagation(); }
    }, true);

    // On window, so it runs after every handler of the page and sees whether one stopped the form.
    window.addEventListener('submit', function (e) {
        var form = e.target as PwaForm, submitter = e.submitter as HTMLButtonElement | null || null;
        if (e.defaultPrevented || !form || form.tagName !== 'FORM') return;
        var method = (submitter && submitter.getAttribute('formmethod')) || form.getAttribute('method') || 'get';
        if (method.toLowerCase() !== 'post') return;
        e.preventDefault();
        if (form.pwaBusy) return;                    // a second click while the first one is on its way
        if (navigator.onLine === false) { showToast(noConnection(), 'danger'); return; }
        form.pwaBusy = true;
        serverAnswers().then(function (answers) {
            if (!answers) { form.pwaBusy = false; showToast(noConnection(), 'danger'); return; }
            send(form, submitter);
            // Sent once. If the page stays, the form is free again after a while, or when the back button shows it again.
            setTimeout(function () { form.pwaBusy = false; }, 15000);
        });
    });
    window.addEventListener('pageshow', function () {
        document.querySelectorAll<PwaForm>('form').forEach(function (form) { form.pwaBusy = false; });
    });

    // The page asked before leaving (it has something to lose) and the answer was Cancel: the page stays, so the form is
    // free again at once, on the next tap, key or focus, and not only after a while.
    function freeWhenStaying(form: PwaForm) {
        window.addEventListener('beforeunload', function asked(e) {
            window.removeEventListener('beforeunload', asked);
            if (!e.defaultPrevented) return;
            var free = function () {
                form.pwaBusy = false;
                ['pointerdown', 'keydown', 'focus'].forEach(function (type) { window.removeEventListener(type, free, true); });
            };
            ['pointerdown', 'keydown', 'focus'].forEach(function (type) { window.addEventListener(type, free, true); });
        });
    }

    function serverAnswers() {
        var ctl = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctl) ctl.abort(); }, CHECK_MS);
        return fetch('/health', { cache: 'no-store', credentials: 'same-origin', signal: ctl ? ctl.signal : undefined })
            .then(function (r) { return r.ok; }, function () { return false; })
            .then(function (ok) { clearTimeout(timer); return ok; });
    }

    function send(form: PwaForm, submitter: HTMLButtonElement | null) {
        // It goes now: for the page (site.js forgets what signing out forgets only then)
        var event = document.createEvent('Event');
        event.initEvent('pwa-release', true, false);
        form.dispatchEvent(event);
        freeWhenStaying(form);
        if (form.requestSubmit) {
            released = form;     // the submit event comes at once, inside requestSubmit
            try { form.requestSubmit(submitter && submitter.form === form ? submitter : undefined); released = null; return; }
            catch (err) { released = null; }
        }
        // Older browsers: the button that was pressed goes along as a field of its own.
        if (submitter && submitter.name) {
            var field = document.createElement('input');
            field.type = 'hidden';
            field.name = submitter.name;
            field.value = submitter.value;
            form.appendChild(field);
        }
        HTMLFormElement.prototype.submit.call(form);
    }
}());
