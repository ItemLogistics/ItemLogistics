// Reports > Kit Reconciliation: the window that books what came back of a kit checked in without a count. Loaded by
// server/src/modules/reports/view/page.ts on that tab only. The kit is back by then, so what is counted is always what is left,
// also while the check-in itself asks for what was used.
(() => {
    let kit: KitToCount | null = null, isSending = false;
    const part = (name: string) => document.getElementById(`rec-${name}`)!;

    // The server books what a count does not name as used up, and a kit is counted only once: nothing is sent without its lines
    function allowConfirm(): void { (part('confirm') as HTMLButtonElement).disabled = isSending || !kit?.lines; }

    function sayError(message: unknown): void {
        fillAlert(part('error'), message);
        part('error').classList.remove('d-none');
    }

    const stepButton = (by: number, sign: string) => `<button type="button" onclick="recStep(this,${by})">${sign}</button>`;
    const lineHtml = ({ consumableItemId, name, allocatedQuantity }: KitCountLine) => `
        <div class="d-flex justify-content-between align-items-center mb-2" data-id="${consumableItemId}">
            <div><div class="fw-semibold">${escHtml(name)}</div><div class="text-muted small">${t('{0} went out', allocatedQuantity)}</div></div>
            <div class="il-step" style="width:140px">${stepButton(-1, '&minus;')}<input type="number" class="rec-input" aria-label="${escHtml(name)}" value="0" min="0" max="${allocatedQuantity}" />${stepButton(1, '+')}</div>
        </div>`;

    window.openReconcile = async id => {
        const opened: KitToCount = kit = { id, lines: null }, box = part('lines');
        allowConfirm();
        part('error').classList.add('d-none');
        box.innerHTML = `<div class="text-muted small">${t('Loading…')}</div>`;
        bootstrap.Modal.getOrCreateInstance(document.getElementById('reconcileModal')!).show();
        let lines: KitCountLine[] = [], failure: unknown = null;
        try { ({ lines } = await apiGet<KitCount>(`/api/inventory/kit/reconcile/meta/${id}`)); }
        // Signed out, the alert has the way back in; any other failure has one text
        catch (message) { failure = message === t('You have been signed out. Nothing was saved.') ? message : t('Could not load the kit.'); }
        if (kit !== opened) return;    // another kit is open by now
        if (failure) { box.innerHTML = ''; sayError(failure); return; }
        box.innerHTML = lines.length === 0 ? `<div class="text-muted">${t('No consumables to reconcile.')}</div>`
            : `${lines.map(lineHtml).join('')}<div class="form-text">${t('Enter how many of each item came back unused.')}</div>`;
        opened.lines = lines;
        allowConfirm();
    };

    window.recStep = (button, by) => {
        const field = button.parentElement!.querySelector<HTMLInputElement>('.rec-input')!;
        field.value = String(Math.min(Number(field.max), Math.max(0, (parseInt(field.value, 10) || 0) + by)));
    };

    window.submitReconcile = async () => {
        if (!kit?.lines || isSending) return;
        const counts = Array.from(part('lines').querySelectorAll<HTMLInputElement>('.rec-input'), field => piecesFrom(field.value, 0));
        if (counts.includes(null)) { sayError(noQuantity()); return; }
        // Typed, it can be more than went out
        const usage = kit.lines.map(({ consumableItemId, allocatedQuantity }, i): KitUsage => ({ consumableItemId, usedQuantity: allocatedQuantity - Math.min(counts[i]!, allocatedQuantity) }));
        isSending = true;
        allowConfirm();
        try {
            await apiSend('/api/inventory/kit/reconcile', { kitCheckoutId: kit.id, usage });
            location.reload();
        } catch (message) {
            isSending = false;
            sayError(message || t('Could not reconcile.'));
            allowConfirm();
        }
    };
})();
