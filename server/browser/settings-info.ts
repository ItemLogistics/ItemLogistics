// Settings > About: asks the server whether there is a newer version. Loaded by the Settings page on that tab only.

async function checkForUpdates(): Promise<void> {
    const button = document.getElementById('btn-check-updates') as HTMLButtonElement, result = document.getElementById('update-check-result')!;
    const label = button.innerHTML;
    const say = (text: string, look: string) => { result.textContent = text; result.className = look; };
    button.disabled = true;
    button.innerHTML = `<span class="spinner-border spinner-border-sm"></span>${t('Checking…')}`;
    say('', 'small');
    try {
        const answer = await fetch('/api/updates/check', { method: 'POST' });
        // Turned off in the meantime. The page then comes without this button.
        if (answer.status === 403) { location.reload(); return; }
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        const { hasUpdate, latestVersion, releaseUrl, currentVersion } = await answer.json() as ReleaseCheck;
        if (hasUpdate) result.innerHTML = `<a href="${escHtml(releaseUrl)}" target="_blank" class="il-st il-st-info"><i class="bi bi-download" aria-hidden="true"></i>${t('v{0} available', escHtml(latestVersion))}</a>`;
        else say(t('v{0} is up to date.', currentVersion), 'small text-muted');
    } catch {
        say(t('Check failed — ensure internet access is available.'), 'small text-danger');
    }
    button.innerHTML = label;
    button.disabled = false;
}
