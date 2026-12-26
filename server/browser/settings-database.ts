// Settings > Database (admins only). Loaded by the Settings page on that tab only. Sends the chosen backup as the plain body of
// the request, with its progress, and goes to the page the answer names. The form asks its question first (onsubmit); without
// data-max-bytes on it, the form is sent as it is.
(function () {
    const form = document.querySelector<DatabaseBackupForm>('form[data-max-bytes]');
    if (!form) return;
    const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const note = document.createElement('div');
    note.setAttribute('role', 'status');
    form.appendChild(note);

    function show(kind: 'info' | 'warning' | 'danger', text: string) {
        note.className = 'alert alert-' + kind + ' mt-3 mb-0';
        note.textContent = text;
    }
    function failed(text: string) {
        button.disabled = false;
        show('danger', text);
    }

    form.addEventListener('submit', function (e) {
        // The question was answered with no
        if (e.defaultPrevented) return;
        e.preventDefault();
        const file = form.elements.backupFile.files![0];
        const limit = Number(form.dataset.maxBytes);
        if (!file || button.disabled) return;
        if (file.size > limit) return failed(t('The file is larger than {0} MB.', Math.floor(limit / 1048576)));

        const notComplete = t('The upload was not complete. Nothing was changed.');
        const lost = t('The connection was lost while the backup was being restored. Sign in again and check whether the data is the restored one.');
        let sent = false;
        // The name of this sending (not randomUUID, which a page without HTTPS does not have)
        const name = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
        button.disabled = true;
        show('info', t('Uploading: {0} %', 0));

        // Not fetch: it does not tell how much was sent
        const request = new XMLHttpRequest();
        request.open('POST', form.action + '&sending=' + name);
        request.setRequestHeader('Content-Type', 'application/octet-stream');
        request.setRequestHeader('Accept', 'application/json');
        request.setRequestHeader('RequestVerificationToken', form.elements.__RequestVerificationToken.value);
        request.upload.addEventListener('progress', function (p) {
            if (p.lengthComputable) show('info', t('Uploading: {0} %', Math.floor(p.loaded / p.total * 100)));
        });
        request.upload.addEventListener('load', function () {
            sent = true;
            show('warning', t('The backup is being checked and restored. Do not close this page.'));
        });
        // The server closes the connection when it says no while the file is still on its way, as for lack of room, and the
        // browser does not get to read why: asked for here. Without an answer the sending broke off, and until everything was
        // sent, nothing can have been changed
        async function broken() {
            let answer: RestoreAnswer | null = null;
            try {
                const asked = await fetch('/Settings?handler=RestoreAnswer&sending=' + name, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
                answer = await asked.json() as RestoreAnswer | null;
            } catch { /* no connection, or signed out */ }
            if (answer && answer.location) location.assign(answer.location);
            else failed(sent ? lost : notComplete);
        }
        request.addEventListener('error', broken);
        request.addEventListener('abort', broken);
        request.addEventListener('load', function () {
            let answer: RestoreAnswer | null = null;
            try { answer = JSON.parse(request.responseText) as RestoreAnswer | null; } catch { /* no answer of the restore */ }
            if (request.status === 200 && answer && answer.location) location.assign(answer.location);
            // Signed out meanwhile: the request ended at the sign-in page
            else if (request.status === 200 && new URL(request.responseURL).pathname !== location.pathname) location.assign(request.responseURL);
            // Refused before it reached the restore
            else if (request.status >= 400 && request.status < 500) failed(notComplete);
            // As from a reverse proxy to which the server closed the connection
            else broken();
        });
        request.send(file);
    });
})();
