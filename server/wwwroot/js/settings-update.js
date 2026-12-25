// Settings > App Info: installs an update from two files (#103), for an Admin and where the server can do it (server/src/modules/
// settings/info-update.ts). Loaded by the Settings page on that tab only, after update-notice.js, which has the words for how it ended.
//
// The server knows where the update is, not the page: GET /api/updates/status decides what is shown when the page opens, is loaded
// again or is open twice, and after every answer that did not come. Only its answer for the id of the update says that it ended.
// The request to install is sent once for a click and never again by itself.
//
// While the page waits, the server becomes one of another version. So these fields of the status keep their name and meaning in every
// release: version, upload.id, .kind and .phase, waiting, until, and last.id, .kind, .state, .result, .code, .from and .to.
(function () {
    const el = id => document.getElementById(id);
    const lastSheet = el('update-last'), sheet = el('update-sheet');
    if (!lastSheet) return;
    const form = el('update-form'), signature = el('update-signature'), file = el('update-package'), place = el('update-say');
    const SECOND = 1000, MINUTE = 60 * SECOND;
    const EVERY = 2 * SECOND;       // between two questions
    const MOST = 40 * MINUTE;       // so long the page asks for a result
    const LONGEST = 130 * MINUTE;   // an answer that says "running" for longer is of no run any more
    const LOST = 30 * SECOND;       // so long the server may know nothing of an update that was asked for
    const START = 'sudo systemctl start itemlogistics-update.path';
    const DONE = 'il-update-done';  // the id whose result the page says after it was loaded again (sessionStorage)
    const PARTS = ['update-form', 'update-blocked', 'update-about', 'update-sending', 'update-go'];
    const NO_SIGNATURE = t('This is not a signature file of an ItemLogistics release (.sig.json).');

    let accepted = null;            // the upload whose signature file this page sent: { id, from, to, size, notes }
    let offered = null;             // the one that can be installed now
    let turn = 0;                   // one waits at a time: a new step ends the one before
    let sending = null;             // the request with the package

    // ── What is shown ────────────────────────────────────────────────────
    const show = (...parts) => { for (const part of PARTS) if (el(part)) el(part).hidden = !parts.includes(part); };
    const say = (tone, ...parts) => sayUpdate(place, { tone, parts });
    const quiet = () => { place.replaceChildren(); place.className = ''; delete place.dataset.said; };
    const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });

    function signedOut(text) {
        turn++;
        show();
        say('warning', text);
        const link = Object.assign(document.createElement('a'), { className: 'alert-link', textContent: t('Sign In') });
        link.href = '/Auth/Login?ReturnUrl=' + encodeURIComponent(location.pathname + location.search);
        place.append(link);
    }

    function about({ from, to, size, notes, by, at }) {
        const mb = new Intl.NumberFormat(APP_LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(size / 1048576);
        el('update-from').textContent = from;
        el('update-to').textContent = to;
        el('update-size').textContent = `${mb} MB`;
        el('update-notes').textContent = notes;
        el('update-notes').hidden = el('update-notes').previousElementSibling.hidden = !notes;
        el('update-by').textContent = by ? t('{0} uploaded version {1} on {2}.', by, to, fmtUtc(at, 'datetime')) : '';
        el('update-by').hidden = !by;
    }

    // The form; with an accepted signature file only the package is missing
    function choose() {
        if (!form) { show('update-blocked'); return; }
        signature.disabled = false;
        file.value = '';
        file.disabled = !accepted;
        el('update-package-hint').hidden = !!accepted;
        if (accepted) about(accepted); else signature.value = '';
        show('update-form', ...accepted ? ['update-about'] : []);
    }

    function offer(upload) {
        accepted = null;
        offered = upload;
        about(upload);
        el('update-question').textContent = t('Install version {0} now? Everybody who works with the app is interrupted.', upload.to);
        el('update-discard').disabled = false;
        show('update-about', 'update-go');
        say('success', t('The package is complete and genuine.'));
    }

    // What the server says about itself, below the form
    function showLast({ last, run, version }) {
        const known = r => ['updated', 'rolled-back', 'reverted', 'refused', 'failed', 'interrupted'].includes(r?.result);
        const web = last?.state === 'unreadable' || last?.kind === 'update' && last.state === 'done' ? last : null, other = known(run) ? run : null;
        const younger = web && !(other && web.finished && other.finished > web.finished) ? web : other;
        lastSheet.hidden = !younger;
        if (!younger) return;
        const versions = [younger.from, younger.to].filter(Boolean).join(' → ');
        for (const [id, text] of [['update-last-date', younger.finished ? fmtUtc(younger.finished, 'datetime') : ''], ['update-last-versions', versions]]) {
            el(id).textContent = text;
            el(id).hidden = el(id).previousElementSibling.hidden = !text;
        }
        sayUpdate(el('update-last-result'), { parts: updateResult(younger, version).parts });
    }

    // ── The state of the server ──────────────────────────────────────────
    // { code, data, now }: 0 without an answer, also when one came that is none of ours, as from a proxy while the server restarts
    async function ask() {
        try {
            const answer = await fetch('/api/updates/status', { cache: 'no-store', signal: AbortSignal.timeout(10 * SECOND) });
            if (!answer.ok) return { code: answer.status };
            const data = await answer.json();
            return { code: 200, data, now: Date.parse(answer.headers.get('Date')) || Date.now() };
        } catch { return { code: 0 }; }
    }
    const uploadOf = data => (data.upload?.kind === 'update' ? data.upload : null);
    const ageOf = (last, now) => (last.started ? now - Date.parse(last.started) : 0);
    const isRunning = ({ last }, now) => last?.kind === 'update' && last.state === 'running' && ageOf(last, now) < LONGEST;

    // The step the update is at
    function view(data, now) {
        turn++;
        showLast(data);
        if (!sheet) return;
        const upload = uploadOf(data);
        offered = null;
        if (upload?.phase === 'requested') { follow(upload.id); return; }
        if (isRunning(data, now)) { follow(data.last.id); return; }
        if (upload?.id !== accepted?.id) accepted = null;
        quiet();
        if (form && upload?.phase === 'checked') offer(upload);
        else if (form && upload?.phase === 'uploading') watch(upload);
        else {
            choose();
            if (upload?.phase === 'withdrawn') {
                if (data.last?.state === 'unreadable') ended(data);
                else say('warning', t('The server did not begin, so the request was taken back. Nothing was changed. Run this at the server, then start again here:'), { command: START });
            }
        }
    }

    // How it ended, above the form for the next one
    const ended = ({ last, version }) => { const { tone, parts } = updateResult(last?.state === 'done' ? last : {}, version); say(tone, ...parts); };

    // The server has the result for this id. After an update this page is one of the version before, so it is loaded again
    function result(id, data, now) {
        if (data.last.result === 'updated') {
            try { sessionStorage.setItem(DONE, id); } catch { /* the sheet "Last update" says it, too */ }
            location.reload();
            return;
        }
        view(data, now);
        ended(data);
    }
    const hasEnded = ({ last }, id) => last?.id === id && last.state === 'done';

    // Asks every two seconds until step says that it is over. A computer that slept has not waited for that time
    async function wait(step, tooLong) {
        const mine = ++turn;
        for (let waited = 0, before = Date.now(); ;) {
            const answer = await ask();
            if (mine !== turn) return;
            const passed = Math.min(Date.now() - before, 15 * SECOND);
            waited += passed;
            before = Date.now();
            if (answer.code === 401) { signedOut(t('The sign-in has ended. The result is shown here after signing in again.')); return; }
            if (answer.code === 403) { show(); say('danger', t('You do not have permission to do that.')); return; }
            if (step(answer, passed)) return;
            if (waited >= MOST) { tooLong(); return; }
            await pause(EVERY);
            if (mine !== turn) return;
        }
    }

    const long = () => say('warning', t('The update takes unusually long. At the server:'), { command: UPDATE_STATUS });

    // Until the update with this id has ended
    function follow(id) {
        let nothing = 0;
        show();
        say('info', t('The update is being installed. This page can stay open.'));
        wait(({ code, data, now }, passed) => {
            if (!data) {
                // A version that does not know the question, put back at the terminal
                if (code === 404) { ended({}); return true; }
                say('info', t('The server is restarting.'));
                return false;
            }
            const upload = uploadOf(data), { last } = data;
            if (hasEnded(data, id)) { result(id, data, now); return true; }
            const taken = last?.id === id;
            if (!taken && upload?.id === id && upload.phase !== 'requested') { view(data, now); return true; }
            if (taken && ageOf(last, now) >= MOST) { long(); return true; }
            nothing = taken || upload?.id === id ? 0 : nothing + passed;
            if (nothing >= LOST) {
                view(data, now);
                if (offered === null && !isRunning(data, now)) ended({});
                return true;
            }
            // Its answer may be there all the same: root writes it anew with the next request, so nothing is over yet
            if (!taken && data.waiting && last?.state === 'unreadable') ended(data);
            else if (!taken && data.waiting) {
                say('warning', t('The server has not begun yet. At the server:'), { command: START },
                    t('This helps until {0}. After that the request is taken back.', fmtUtc(data.until, 'time')));
            } else say('info', t('The update is being installed. This page can stay open.'));
            return false;
        }, long);
    }

    // While somebody else, or this page before it was loaded again, sends a package
    function watch({ id, by, to }) {
        show();
        say('info', t('{0} is uploading version {1}.', by ?? '—', to));
        wait(({ data, now }) => {
            if (!data || uploadOf(data)?.id === id && uploadOf(data).phase === 'uploading') return false;
            view(data, now);
            return true;
        }, () => {});
    }

    // ── What was asked for ───────────────────────────────────────────────
    // The sentence of an answer that is an error; null: it has none of ours, as one of a proxy
    function errorOf(status, text) {
        try { if (JSON.parse(text).error) return JSON.parse(text).error; } catch { /* no answer of ours */ }
        if (status === 400) return t('This page is out of date. Reload it and try again.');
        if (status === 403) return t('You do not have permission to do that.');
        if (status === 413) return t('The file is too large for the proxy in front of the app.');
        return null;
    }
    const other = status => (status === 0 ? t('The upload was not complete. Nothing was changed.') : t('Something went wrong ({0}).', status));

    // After an answer that was refused or did not come: where the update is now, and why. began: it may be under way. Until the
    // server says that the package is there all the same, it is not
    function look(id, error, began = false) {
        const lost = t('The upload was not complete. Nothing was changed.');
        if (began) say('info', t('The update is being installed. This page can stay open.')); else { choose(); say('danger', error ?? lost); }
        wait(({ code, data, now }) => {
            if (!data) { if (began && (code === 0 || code >= 500)) say('info', t('The server is restarting.')); return false; }
            const upload = uploadOf(data);
            // It still counts what came
            if (!began && upload?.id === id && upload.phase === 'uploading') return false;
            if (hasEnded(data, id)) { result(id, data, now); return true; }
            view(data, now);
            if (upload?.phase === 'requested' || isRunning(data, now)) return true;
            if (error === null && !began && offered !== null) return true;
            say('danger', error ?? (upload?.id !== id ? t('This upload is no longer there. Choose the files again.')
                : began ? t('The request did not reach the server. Nothing was started.') : lost));
            return true;
        }, began ? long : () => {});
    }

    async function post(address, body) {
        try {
            const answer = await fetch(address, { method: 'POST', ...body && { body, headers: { 'Content-Type': 'application/octet-stream' } }, signal: AbortSignal.timeout(MINUTE) });
            return { status: answer.status, text: await answer.text() };
        } catch { return { status: 0, text: '' }; }
    }
    const NOT_SAVED = t('You have been signed out. Nothing was saved.');

    signature?.addEventListener('change', async () => {
        const [chosen] = signature.files;
        turn++;
        accepted = null;
        quiet();
        file.disabled = true;
        el('update-package-hint').hidden = false;
        show('update-form');
        if (!chosen) return;
        const refuse = text => { choose(); say('danger', text); };
        // As the server has it: a file of another kind, the package itself for example, is not sent at all
        if (chosen.size > 4096) { refuse(NO_SIGNATURE); return; }
        signature.disabled = true;
        const { status, text } = await post('/api/updates/signature', chosen);
        if (status === 401) { signedOut(NOT_SAVED); return; }
        if (status !== 200) { refuse(errorOf(status, text) ?? other(status)); return; }
        accepted = JSON.parse(text);
        about(accepted);
        signature.disabled = false;
        file.disabled = false;
        el('update-package-hint').hidden = true;
        show('update-form', 'update-about');
        file.focus();
    });

    file?.addEventListener('change', () => {
        const [chosen] = file.files, upload = accepted;
        if (!chosen || !upload || sending) return;
        const back = text => { choose(); say('danger', text); };
        if (chosen.size !== upload.size) { back(t('The package does not belong to this signature file.')); return; }
        const bar = el('update-sent');
        const progress = percent => { bar.value = percent; el('update-sent-text').textContent = t('Uploading: {0} %', percent); };
        turn++;
        quiet();
        progress(0);
        show('update-about', 'update-sending');
        el('update-cancel').focus();

        // Not fetch: it does not tell how much was sent
        const request = sending = new XMLHttpRequest();
        request.open('POST', `/api/updates/package/${upload.id}`);
        request.setRequestHeader('Content-Type', 'application/octet-stream');
        request.setRequestHeader('RequestVerificationToken', el('af-token').value);
        request.upload.addEventListener('progress', p => { if (p.lengthComputable) progress(Math.floor(p.loaded / p.total * 100)); });
        // The package may be there, and only the answer is missing, also when "Cancel" was pressed at the last moment
        for (const end of ['abort', 'error']) request.addEventListener(end, () => look(upload.id, null));
        request.addEventListener('load', () => {
            const { status, responseText } = request;
            if (status === 200) offer(upload);
            else if (status === 401) signedOut(NOT_SAVED);
            // Taken away by another Admin, or something else is under way
            else if (status === 409) look(upload.id, errorOf(status, responseText));
            else back(errorOf(status, responseText) ?? other(status));
        });
        request.addEventListener('loadend', () => { sending = null; });
        request.send(chosen);
    });
    el('update-cancel')?.addEventListener('click', () => sending?.abort());

    el('update-ask')?.addEventListener('submit', async e => {
        e.preventDefault();
        const upload = offered;
        bootstrap.Modal.getInstance(el('updateModal'))?.hide();
        if (!upload) return;
        // From here on a second click finds nothing to install
        offered = null;
        turn++;
        show();
        say('info', t('The update is being installed. This page can stay open.'));
        const { status, text } = await post(`/api/updates/${upload.id}/install`);
        if (status === 202) follow(upload.id);
        else if (status === 401) signedOut(NOT_SAVED);
        // Without an answer, or with one of a proxy that got none, it did not arrive when the status still says so
        else look(upload.id, errorOf(status, text) ?? ([0, 502, 503, 504].includes(status) ? null : other(status)), true);
    });

    el('update-discard')?.addEventListener('click', async () => {
        const upload = offered;
        if (!upload) return;
        el('update-discard').disabled = true;
        const { status, text } = await post(`/api/updates/${upload.id}/discard`);
        if (status === 401) signedOut(NOT_SAVED);
        else if (status !== 204) look(upload.id, status === 0 ? t('No connection to the server.') : errorOf(status, text) ?? other(status));
        else { offered = accepted = null; quiet(); choose(); signature.focus(); }
    });

    // ── At the start ─────────────────────────────────────────────────────
    (async function begin() {
        const answer = await ask();
        if (!answer.data) {
            if (!sheet || turn > 0) return;
            if (answer.code === 401) signedOut(NOT_SAVED);
            else if (answer.code === 403) say('danger', t('You do not have permission to do that.'));
            else {
                say('warning', t('No connection to the server.'));
                await pause(EVERY);
                begin();
            }
            return;
        }
        view(answer.data, answer.now);
        let id = null;
        try { id = sessionStorage.getItem(DONE); sessionStorage.removeItem(DONE); } catch { /* nothing is kept */ }
        if (sheet && id && answer.data.last?.id === id && !offered) ended(answer.data);
    }());
}());
