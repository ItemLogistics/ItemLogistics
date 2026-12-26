// Settings > Public View (admins only): the switch of each item, the pages of the list and the code that embeds the page.
// Loaded by the Settings page on that tab only. The list and the code are there while the public view is on.

if (document.getElementById('pubview-tbody')) pgInit('pubview-pg', 'pubview-tbody', 50);

async function copyEmbedCode(button: HTMLElement): Promise<void> {
    await navigator.clipboard.writeText((document.getElementById('embed-code') as HTMLInputElement).value);
    const show = (icon: string, text: string) => { button.innerHTML = `<i class="bi bi-${icon}" aria-hidden="true"></i>${text}`; };
    show('check', t('Copied'));
    setTimeout(() => show('clipboard', ''), 2000);
}

{
    const switches = [...document.querySelectorAll<HTMLInputElement>('.public-item-toggle')];

    // Goes back when the server did not say that it is saved
    const save = async (item: HTMLInputElement): Promise<void> => {
        const wanted = item.checked, sent = new URLSearchParams({ itemId: item.dataset.itemId!, isPublic: String(wanted) });
        let isSaved = false;
        try {
            const answer = await fetch('/Settings?handler=TogglePublicItem', { method: 'POST', body: sent });
            isSaved = (await answer.json() as SettingsClick).success;
        } catch { /* no answer, or none of ours */ }
        if (!isSaved) item.checked = !wanted;
        document.getElementById('pubview-count')!.textContent = t('{0} of {1} shown', switches.filter((one) => one.checked).length, switches.length);
    };
    for (const item of switches) item.addEventListener('change', () => void save(item));
}
