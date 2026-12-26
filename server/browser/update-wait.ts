// How a page waits for the updater (#103), for an update (settings-update.js) and for a certificate with other names
// (settings-certificates.js): it asks GET /api/updates/status, whose fields keep their names in every release, as the server may become
// one of another version meanwhile.
const UPDATE_EVERY = 2000;                      // between two questions
const UPDATE_LONGEST = 130 * 60000;             // an answer that says "running" for longer is of no run any more
const UPDATE_START = 'sudo systemctl start itemlogistics-update.path';

// { code, data, now }: 0 without an answer, also when one came that is none of ours, as from a proxy while the server restarts
window.askUpdates = async function () {
    try {
        const answer = await fetch('/api/updates/status', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!answer.ok) return { code: answer.status };
        const data = await answer.json() as UpdaterStatus;
        return { code: 200, data, now: Date.parse(answer.headers.get('Date')!) || Date.now() };
    } catch { return { code: 0 }; }
};

window.pauseUpdates = () => new Promise((resolve: (value: void) => void) => { setTimeout(resolve, UPDATE_EVERY); });

window.updateAge = (last, now) => (last?.started ? now - Date.parse(last.started) : 0);
// Whether the updater works at a request of this kind
window.updateRuns = (kind, { last }, now) => last?.kind === kind && last.state === 'running' && updateAge(last, now) < UPDATE_LONGEST;

// Asks until step says that it is over, or for `most` ms: then tooLong. mine: false ends it, as another one waits now.
// stop: what to do without a sign-in (401) or the role (403). A computer that slept has not waited for that time
window.waitForUpdates = async function ({ mine, step, stop, tooLong, most }) {
    for (let waited = 0, before = Date.now(); ;) {
        const answer = await askUpdates();
        if (!mine()) return;
        const passed = Math.min(Date.now() - before, 15000);
        waited += passed;
        before = Date.now();
        if (answer.code === 401 || answer.code === 403) { stop(answer.code); return; }
        if (step(answer, passed)) return;
        if (waited >= most) { tooLong(); return; }
        await pauseUpdates();
        if (!mine()) return;
    }
};

// { status, text }: 0 without an answer
window.postUpdates = async function (address, body, type) {
    try {
        const answer = await fetch(address, { method: 'POST', ...body && { body, headers: { 'Content-Type': type! } }, signal: AbortSignal.timeout(60000) });
        return { status: answer.status, text: await answer.text() };
    } catch { return { status: 0, text: '' }; }
};

// The sentence of an answer that is an error; null: it has none of ours, as one of a proxy
window.errorOfUpdates = function (status, text) {
    try { if ((JSON.parse(text) as { error?: string }).error) return (JSON.parse(text) as { error: string }).error; } catch { /* no answer of ours */ }
    if (status === 400) return t('This page is out of date. Reload it and try again.');
    if (status === 403) return t('You do not have permission to do that.');
    return null;
};

// In the place of what the page said: the sign-in has ended, and the link to a new one
window.sayUpdateSignIn = function (place, text) {
    sayUpdate(place, { tone: 'warning', parts: [text] });
    const link = Object.assign(document.createElement('a'), { className: 'alert-link', textContent: t('Sign In') });
    link.href = '/Auth/Login?ReturnUrl=' + encodeURIComponent(location.pathname + location.search);
    place.append(link);
};
