// Settings > Certificates (#103): the QR codes that lead a device to the certificates it needs, and a certificate with other names
// (server/src/modules/settings/certificates-names.ts). For that, update-notice.js and update-wait.js come before this one.
//
// The server knows how a request stands, not the page: GET /api/updates/status, as for an update. It is sent once for a click and never
// again by itself. When the address this page was opened with goes, the browser refuses the server after the restart and the page
// never learns the result: so the addresses of the new certificate stand here before that, and lead to this tab.

// The reason of root for each code (server/src/update/web-files.ts CERT_CODES); those an update has too are in update-notice.js
function certificateReason(last: UpdaterAnswer): UpdatePart[] | null {
    switch (last.code ?? null) {
        case 'no-ca': return [t("The certificate in use does not come from the server's own certificate authority.")];
        case 'settings': return [t('HTTPS is off, or it does not use this certificate. Check the tab "Network".')];
        case 'address': return [t('The server no longer has one of these addresses. Load the page again and choose anew.')];
        case 'name': return [t('One of these names is not approved at the server.'), { command: 'sudo itemlogistics-cert issue --dns <name>' }];
        case 'same': return [t('The certificate already has exactly these names.')];
        case 'ca-end': return [t('The certificate authority ends soon. Change it at the server first.')];
        default: return updateReason!(last, 'sudo itemlogistics-cert status');
    }
}

// How a request ended, as { tone, parts } for sayUpdate
window.certificateResult = function (last) {
    const time = [last.started, last.finished].filter(Boolean).map(at => fmtUtc(at, 'datetime')).join(' – ');
    const details = last.message ? [{ details: [time, last.message].filter(Boolean) }] : [];
    const said = (tone: UpdateTone, text: string, reason?: UpdatePart[] | null): UpdateSaid => ({ tone, parts: [text, ...reason ?? [], ...details] });
    const kept = t('The certificate was not changed. The one from before is in use.');
    switch (last.result) {
        case 'changed': return said('success', t('The new certificate is in use. The devices need nothing new.'));
        case 'refused': case 'rolled-back': return said('warning', kept, certificateReason(last));
        case 'failed': return said('danger', t('The certificate change failed.'), certificateReason(last));
        case 'interrupted': return said('warning', t('The certificate change was interrupted. The certificate in use is shown above.'));
        default: return { tone: 'warning', parts: [t('The result could not be read. At the server:'), { command: 'sudo itemlogistics-cert status' }] };
    }
};

(function () {
    const el = (id: string) => document.getElementById(id)!;
    if (window.QRCode) for (const id of ['ca-code', 'ca-new-code']) if (el(id)) QRCode!.toCanvas(el(id) as HTMLCanvasElement, el(id).dataset.address!, { width: 180, margin: 1 });

    const form = el('cert-form'), place = el('cert-say');
    if (!form) return;
    const SECOND = 1000, MINUTE = 60 * SECOND;
    const MOST = 40 * MINUTE;       // so long the page asks for a result
    const LOST = 30 * SECOND;       // so long the server may know nothing of a request
    const SILENT = MINUTE;          // so long a restart takes at most, as a rule
    const SHOWN = 24 * 60 * MINUTE; // so long the last result stands here
    const AT_MOST = 20;             // names and addresses in one certificate (update/web-files.ts MAX_ASKED)

    let turn = 0;                   // one waits at a time: a new step ends the one before
    let before: string | null = null;              // the id of the last answer of root before a click
    let chosen: CertificateNames | null = null;              // { dns, ips } the question is about
    let leaving: UpdatePart[] | null = null;             // what is said when the address of this page goes: parts for sayUpdate

    // ── What is shown ────────────────────────────────────────────────────
    const show = (shown: boolean) => { form.hidden = !shown; };
    const say = (tone: UpdateTone | null | undefined, ...parts: UpdatePart[]) => sayUpdate!(place, { tone, parts });
    const quiet = () => { place.replaceChildren(); place.className = ''; delete place.dataset.said; };
    const working = () => (leaving ? say('info', ...leaving) : say('info', t('The certificate is being changed. This page can stay open.')));

    function signedOut(text: string) {
        turn++;
        show(false);
        sayUpdateSignIn!(place, text);
    }

    // ── The state of the server ──────────────────────────────────────────
    const requestOf = (data: UpdaterStatus) => (data.upload?.kind === 'cert' ? data.upload : null);
    const isRunning = (data: UpdaterStatus, now: number) => updateRuns!('cert', data, now);
    const hasEnded = ({ last }: UpdaterStatus, id: string) => last?.id === id && last.state === 'done';
    const ended = (last: UpdaterAnswer) => { const { tone, parts } = certificateResult(last); say(tone, ...parts); };

    function view(data: UpdaterStatus, now: number) {
        turn++;
        const request = requestOf(data), { last } = data;
        before = last?.id ?? null;
        if (request?.phase === 'requested') { follow(request.id); return; }
        if (isRunning(data, now)) { follow(last!.id!); return; }
        leaving = null;
        quiet();
        show(true);
        if (request?.phase === 'withdrawn') {
            say('warning', t('The server did not begin, so the request was taken back. Nothing was changed. Run this at the server, then start again here:'), { command: UPDATE_START });
        } else if (last?.kind === 'cert' && last.state === 'done' && last.finished && now - Date.parse(last.finished) < SHOWN) ended(last);
    }

    // Root has answered. With another certificate, or perhaps one, this page shows what is no longer so: it is loaded again
    function result(id: string, data: UpdaterStatus, now: number) {
        const { last } = data as UpdaterStatus & { last: UpdaterAnswer };
        if (last.result === 'changed' && leaving) { turn++; say('info', ...leaving); return; }
        if (['changed', 'interrupted'].includes(last.result!)) { location.reload(); return; }
        view(data, now);
        ended(last);
    }

    const long = () => say('warning', t('This takes unusually long. At the server:'), { command: 'sudo itemlogistics-cert status' });

    // Asks until step says that it is over (update-wait.js); tooLong: what is said when that takes longer than the page asks
    function wait(step: UpdateWaiting['step'], tooLong = long) {
        const mine = ++turn;
        waitForUpdates!({
            mine: () => mine === turn, step, tooLong, most: MOST,
            stop: code => {
                if (code === 401) signedOut(t('The sign-in has ended. The result is shown here after signing in again.'));
                else { show(false); say('danger', t('You do not have permission to do that.')); }
            },
        });
    }

    // Without an answer: the server restarts. true: this page cannot reach it any more, and has said where to go on
    let silent = 0;
    function away(passed: number) {
        if (leaving) { say('info', ...leaving); return true; }
        silent += passed;
        if (silent < SILENT) say('info', t('The server is restarting.'));
        else say('warning', t('The server has not answered for a while. Load this page again: the browser may have to accept the new certificate first.'));
        return false;
    }

    // Until the request with this id has ended
    function follow(id: string) {
        let nothing = 0;
        silent = 0;
        show(false);
        working();
        wait(({ data, now }, passed) => {
            if (!data) return away(passed);
            silent = 0;
            const request = requestOf(data), { last } = data;
            if (hasEnded(data, id)) { result(id, data, now); return true; }
            const taken = last?.id === id;
            if (!taken && request?.id === id && request.phase !== 'requested') { view(data, now); return true; }
            if (taken && updateAge!(last, now) >= MOST) { long(); return true; }
            nothing = taken || request?.id === id ? 0 : nothing + passed;
            if (nothing >= LOST) {
                view(data, now);
                if (!isRunning(data, now)) ended({});
                return true;
            }
            // Its answer may be there all the same: root writes it anew with the next request, so nothing is over yet
            if (!taken && data.waiting && last?.state === 'unreadable') ended(last);
            else if (!taken && data.waiting) {
                say('warning', t('The server has not begun yet. At the server:'), { command: UPDATE_START },
                    t('This helps until {0}. After that the request is taken back.', fmtUtc(data.until, 'time')));
            } else working();
            return false;
        });
    }

    // After an answer that did not come: whether the request is there all the same. When the address of this page goes, no answer means
    // either that it has gone or that the network is away: the page says both, and goes on asking. The addresses stay after that, too
    function look() {
        const unsure = () => say('warning', t('The server does not answer, so it is not known yet whether the request arrived. If it did, the result is shown under Settings > Certificates at one of these addresses:'), leaving!.at(-1)!);
        silent = 0;
        if (leaving) unsure(); else working();
        wait(({ data, now }, passed) => {
            if (!data && leaving) { unsure(); return false; }
            if (!data) return away(passed);
            const { last } = data;
            if (last?.kind === 'cert' && last.state === 'done' && last.id !== before) { result(last.id!, data, now); return true; }
            const kept = leaving;
            view(data, now);
            // view goes on with a request that is there, and has forgotten only what no longer counts
            if (requestOf(data)?.phase === 'requested' || isRunning(data, now)) { leaving = kept; working(); } else say('danger', t('The request did not reach the server. Nothing was started.'));
            return true;
        }, leaving ? unsure : long);
    }

    // ── What was asked for ───────────────────────────────────────────────
    // As the browser writes them in an address, an IPv6 one in brackets
    const hostOf = (name: string) => (name.includes(':') ? `[${name}]` : name);

    // The addresses of this tab with the new certificate, when the one this page was opened with is not among them
    function linksWithout({ dns, ips }: CertificateNames) {
        const hosts = [...dns, ...ips].map(hostOf);
        if (location.protocol !== 'https:' || hosts.includes(location.hostname.toLowerCase())) return null;
        return hosts.map(host => `https://${host}${location.port ? ':' + location.port : ''}/Settings?tab=certificates`);
    }

    form.addEventListener('submit', e => {
        e.preventDefault();
        const named = (list: string) => [...form.querySelectorAll<HTMLInputElement>(`[name="${list}"]:checked`)].map(box => box.value);
        const names = { dns: named('dns'), ips: named('ips') }, count = names.dns.length + names.ips.length;
        if (count === 0) { say('danger', t('Choose at least one name or address.')); return; }
        if (count > AT_MOST) { say('danger', t('That is too much for one certificate. Choose at most {0} names and addresses.', AT_MOST)); return; }
        chosen = names;
        const links = linksWithout(names), question = el('cert-leaving');
        leaving = links && [t('This page can no longer reach the server under {0}. The result is shown under Settings > Certificates at one of these addresses:', location.hostname), { links }];
        delete question.dataset.said;
        sayUpdate!(question, { tone: links ? 'warning' : null, parts: links ? [t('This page was opened with {0}. That address will no longer be in the certificate.', location.hostname), t('After that the app is opened at one of these addresses:'), { links }] : [] });
        if (!links) question.className = '';
        bootstrap.Modal.getOrCreateInstance(el('certModal')).show();
    });

    el('cert-ask').addEventListener('submit', async e => {
        e.preventDefault();
        const names = chosen;
        bootstrap.Modal.getInstance(el('certModal'))?.hide();
        if (!names) return;
        // From here on a second click finds nothing to ask for
        chosen = null;
        turn++;
        show(false);
        working();
        const { status, text } = await postUpdates!('/api/certificates/names', JSON.stringify(names), 'application/json');
        if (status === 202) { follow((JSON.parse(text) as { id: string }).id); return; }
        if (status === 401) { signedOut(t('You have been signed out. Nothing was saved.')); return; }
        const error = errorOfUpdates!(status, text);
        if (error === null && [0, 502, 503, 504].includes(status)) { look(); return; }
        leaving = null;
        show(true);
        say('danger', error ?? t('Something went wrong ({0}).', status));
    });

    // ── At the start ─────────────────────────────────────────────────────
    (async function begin() {
        const answer = await askUpdates!();
        if (turn > 0) return;
        if (answer.data) view(answer.data, answer.now);
        else if (answer.code === 401) signedOut(t('You have been signed out. Nothing was saved.'));
        else if (answer.code === 403) say('danger', t('You do not have permission to do that.'));
        else {
            say('warning', t('No connection to the server.'));
            await pauseUpdates!();
            begin();
        }
    }());
}());
