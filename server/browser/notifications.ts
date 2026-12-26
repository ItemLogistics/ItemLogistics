// Settings > Notifications (admins only): the two buttons of the push form.

async function testNtfy(): Promise<void> {
    const button = document.getElementById('btn-test-ntfy') as HTMLButtonElement, result = document.getElementById('ntfy-test-result')!;
    const say = (text: string, tone: 'success' | 'danger') => { result.textContent = text; result.className = `small text-${tone}`; };
    button.disabled = true;
    result.textContent = t('Sending…');
    try {
        const answer = await fetch('/api/ntfy/test', { method: 'POST' }), { ok, code } = await answer.json() as NtfyTested;
        if (ok) say(t('✓ Sent (HTTP {0})', code), 'success'); else say(t('✗ Failed (HTTP {0})', code), 'danger');
    } catch {
        say(t('✗ Network error'), 'danger');
    }
    button.disabled = false;
}

// Sends a form that has nothing but the token of the page: the other fields are not saved with it
function clearToken(): void {
    if (!confirm(t('Clear the stored ntfy auth token?'))) return;
    const form = Object.assign(document.createElement('form'), { method: 'post', action: '/Settings?handler=ClearNtfyToken' });
    form.append(Object.assign(document.createElement('input'), { type: 'hidden', name: '__RequestVerificationToken', value: (document.getElementById('af-token') as HTMLInputElement).value }));
    document.body.append(form);
    form.submit();
}
