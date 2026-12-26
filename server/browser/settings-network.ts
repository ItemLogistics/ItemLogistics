// Settings (admins only): removes the certificate and restarts the service. Loaded on the tab Network, and on the tab App Info
// while only a restart is missing for updates in the browser: there the page has the restart button, but nothing else of Network.

// While the certificate file comes from the server's own authority, the page says what goes with it: before each question here
function withLocalCa(question: string): string {
    var note = document.getElementById('local-ca');
    return note ? note.textContent + '\n\n' + question : question;
}

document.addEventListener('submit', function (e) {
    var form = e.target as HTMLFormElement;
    if (!document.getElementById('local-ca') || !form.matches('[action$="=SaveHttps"], [action$="=SaveLetsEncrypt"]')) return;
    var file = form.querySelector<HTMLInputElement>('[name="certFile"]'), on = form.querySelector<HTMLInputElement>('[name="httpsEnabled"], [name="leEnabled"]')!.checked;
    // As saved: whether HTTPS uses the file. If not, only another file in its place takes something away
    var used = (document.getElementById('https-enabled') as HTMLInputElement).defaultChecked;
    var question = (file && file.files!.length > 0) || (used && !file && on) ? t('Replace the certificate?') : used && !on ? t('Switch off HTTPS?') : '';
    if (question && !confirm(withLocalCa(question))) e.preventDefault();
});

// Sends a form that has nothing but the token of the page
function clearHttpsCert(): void {
    if (!confirm(withLocalCa(t('Remove the uploaded certificate? HTTPS will be disabled.')))) return;
    const form = Object.assign(document.createElement('form'), { method: 'post', action: '/Settings?handler=ClearHttpsCert' });
    form.append(Object.assign(document.createElement('input'), { type: 'hidden', name: '__RequestVerificationToken', value: (document.getElementById('af-token') as HTMLInputElement).value }));
    document.body.append(form);
    form.submit();
}

// The page comes back once the service answers again; after a minute without, it says so
async function restartService(): Promise<void> {
    const button = document.querySelector<HTMLButtonElement>('[onclick="restartService()"]')!, line = document.getElementById('restart-status')!;
    const say = (text: string, tone: 'muted' | 'danger') => { line.textContent = text; line.className = `small text-${tone}`; };
    const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

    button.disabled = true;
    say(t('Restarting...'), 'muted');
    const answer = await fetch('/api/admin/restart', { method: 'POST' }).catch(() => null);
    if (!answer?.ok) {
        say(answer?.status === 409 ? t('Nothing would start the program again. Restart it by hand.') : t('Restart failed.'), 'danger');
        button.disabled = false;
        return;
    }

    say(t('Service stopping - page will reload shortly...'), 'muted');
    const end = Date.now() + 60000;
    // The first question waits until the service has stopped
    for (let wait = 3000; ; wait = 1000) {
        await pause(wait);
        if (await fetch('/health', { cache: 'no-store' }).then((health) => health.ok, () => false)) { location.reload(); return; }
        if (Date.now() >= end) break;
    }
    say(t('The service did not start again. Start it by hand.'), 'danger');
}
