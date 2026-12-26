// How an update ended, in words (#103): for the line on the overview below, and for Settings > App Info (settings-update.js). What the
// updater answered comes with GET /api/updates/status: a result, a code for the reason (server/src/update/web-files.ts), and its own
// English sentence, which stands under "Details". Nothing of that is ever markup.
//
// What is said is { tone, parts }: a part is a sentence, { command } for the server's terminal, { details }, some lines to fold out, or
// { links }, addresses of this app. The sentences for a certificate with other names are in settings-certificates.js.
const UPDATE_STATUS = 'sudo itemlogistics-update status';

// The reason for each code; null: the result says it all. status: the command that says more
function updateReason(last: UpdaterAnswer, status = UPDATE_STATUS): UpdatePart[] | null {
    const atServer = [t('The server could not carry out the request. At the server:'), { command: status }];
    switch (last.code ?? null) {
        case null: return null;
        case 'signature': return [t('The signature does not fit. The file was changed or does not come from the publisher.')];
        case 'older': return [t('The update does not fit the installed version any more.')];
        case 'package': return [t('The package does not belong to this signature file.')];
        case 'failed-before': return [t('An update to this version did not succeed here before. It can only be installed again at the server.')];
        case 'space': return last.freeMb == null || last.needMb == null ? atServer
            : [t('There is not enough room on the server: {0} MB are free, {1} MB are needed.', last.freeMb, last.needMb)];
        case 'database': return [t('The database is damaged, so it was not updated. The installed version runs again. Restore a backup or have the database repaired first.')];
        case 'busy': return [t('Another update or certificate change was running at the server. Try again when it is done.')];
        case 'open': return [t('An earlier update has not ended. At the server:'), { command: UPDATE_STATUS }];
        // The minute in which the pause is over: at the time that is named it has to work
        case 'wait': return last.next ? [t('The server takes the next request from {0} on.', fmtUtc(new Date(Math.ceil(Date.parse(last.next) / 60000) * 60000), 'time'))] : atServer;
        case 'off': return [t('Requests from the browser are switched off at the server.')];
        case 'stopped': return [t('The app was being stopped at the server.')];
        case 'process': return [t("Another program is using the app's data on the server. End it and try again.")];
        case 'kept': return [t('The data in the PostgreSQL database stays as it is. What was entered is still there.')];
        case 'request': case 'unknown': case 'inbox': case 'start': case 'other': return atServer;
        default: return atServer;    // of a newer updater
    }
}

// last: the answer to a request, or the last run at the terminal; version: the one that runs now
window.updateResult = function (last, version) {
    const time = [last.started, last.finished].filter(Boolean).map(at => fmtUtc(at, 'datetime')).join(' – ');
    const details = last.message ? [{ details: [time, last.message].filter(Boolean) }] : [];
    const said = (tone: UpdateTone, text: string, reason?: UpdatePart[] | null): UpdateSaid => ({ tone, parts: [text, ...reason ?? [], ...details] });
    switch (last.result) {
        case 'updated': return said('success', t('Version {0} is installed.', last.to));
        case 'reverted': return said('info', t('Version {1} was put back at the server; version {0} ran before.', last.from, last.to));
        case 'rolled-back': return said('warning', last.code === 'kept' ? t('Version {0} did not start. Version {1} runs again.', last.to, last.from)
            : t('Version {0} did not start. Version {1} runs again with the data from before the update.', last.to, last.from),
            last.code === 'start' ? null : updateReason(last));
        case 'refused': return said('warning', t('The update was refused. Nothing was changed.'), updateReason(last));
        case 'failed': return said('danger', t('The update failed.'), updateReason(last));
        case 'interrupted': return said('warning', t('The update was interrupted. The app runs version {0}.', version));
        default: return { tone: 'warning', parts: [t('The result could not be read. At the server:'), { command: UPDATE_STATUS }] };
    }
};

// Writes it into a place, and only when it changed: a screen reader reads out what is new
window.sayUpdate = function (place, { tone, parts }) {
    const now = JSON.stringify([tone, parts]);
    if (place.dataset.said === now) return;
    place.dataset.said = now;
    if (tone) place.className = `alert alert-${tone}`;
    place.replaceChildren(...(parts as (string & { command?: string; details?: string[]; links?: string[] })[]).map(part => {
        const el = document.createElement(part.command ? 'code' : part.details ? 'details' : part.links ? 'ul' : 'p');
        if (part.command) { el.className = 'il-upd-cmd'; el.textContent = part.command; }
        else if (part.details) {
            el.append(Object.assign(document.createElement('summary'), { textContent: t('Details') }));
            for (const line of part.details) el.append(Object.assign(document.createElement('p'), { textContent: line }));
        } else if (part.links) {
            el.className = 'il-upd-links';
            for (const href of part.links) {
                const row = document.createElement('li');
                // In a window of its own: this one goes on saying how it stands
                row.append(Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noopener', textContent: href }));
                el.append(row);
            }
        } else el.textContent = part;
        return el;
    }));
};

// ── The line on the overview ─────────────────────────────────────────
// The server has it for seven days; closed is closed on this device
(function () {
    const SEEN = 'il-update-seen', note = document.getElementById('update-notice');
    if (!note) return;
    const last = JSON.parse(note.dataset.last!) as UpdaterAnswer & { id: string };
    try { if (localStorage.getItem(SEEN) === last.id) return; } catch { /* not kept here: shown each time */ }
    const { parts } = updateResult(last, note.dataset.version);
    sayUpdate(document.getElementById('update-notice-text')!, { parts });
    note.classList.toggle('il-note-alarm', last.result !== 'updated');
    note.hidden = false;
    note.querySelector('.btn-close')!.addEventListener('click', () => {
        try { localStorage.setItem(SEEN, last.id); } catch { /* as above */ }
        note.remove();
    });
}());
