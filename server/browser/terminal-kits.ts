// Kits on the Terminal. What is scanned and picked is in terminal.ts, which comes after this file: here are only functions.

// Hands out a kit as a whole, with its members to look at, and takes back those that are out. While the kits module is off only
// the kits that are out are listed, to check them in.
function kitsOn() { return !!(window.modules && window.modules.kits); }

/** The element with this id, or null: for what a role, a module or the kind of the item leaves out, and for the onclick below. */
window.$id = (id) => document.getElementById(id);

/** What one kit needs of a member, and how much of that is there. */
function memberRow(part: KitLine): string {
    const look = part.availableQuantity < part.perKitQuantity ? 'text-danger fw-semibold' : 'text-muted';
    return `<div class="d-flex justify-content-between border-bottom py-1"><span>${esc(part.name)}</span><span class="${look}">${t('{0} needed · {1} avail', part.perKitQuantity, part.availableQuantity)}</span></div>`;
}

/** A kit that is out, with the button that brings it back. */
function kitOutRow(out: KitCheckout): string {
    return `
        <div class="d-flex align-items-center justify-content-between border rounded p-2 mb-2 term-co-item">
            <div><span class="fw-semibold">${esc(out.checkedOutBy)}</span><span class="text-muted ms-1">×${out.quantity}</span></div>
            <button class="btn btn-success term-btn px-3" onclick="termKitCheckin(${out.id})"><i class="bi bi-box-arrow-in-down me-1"></i>${t('Check In')}</button>
        </div>`;
}

/** The choice of what is agreed with the client (#461), as the page has it for an item (modules/terminal/view.ts) */
const SERVICE_LOOK: ServicePickLook = { box: 'mb-2', label: 'form-label fs-6 fw-semibold mb-1', select: 'form-select term-input' };

/** The members, and the form that hands the kit out: to whom, for which job and how many. */
function kitForm(kit: ItemStatus): string {
    const job = esc(t('Job number')), members = (kit.components || []).map(memberRow).join('');
    const step = (by: number, sign: string) => `<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termStep('term-kit-co-qty',${by})">${sign}</button>`;
    return `
        <div class="mb-2">${members || `<span class="text-muted">${t('This kit has no items.')}</span>`}</div>
        <div id="term-kit-client"><label class="form-label fs-6 fw-semibold mb-1" for="term-kit-by">${t('Borrower')}</label>
            <div class="position-relative mb-2">
                <input type="text" id="term-kit-by" class="form-control term-input" placeholder="${esc(t('Search name…'))}" autocomplete="off">
                <input type="hidden" id="term-kit-client-id"><div id="term-kit-dd" class="client-list d-none"></div>
            </div></div>
        ${window.servicePick?.html('term-kit-service', SERVICE_LOOK) ?? ''}
        ${window.modules && window.modules.jobs ? `<input type="text" id="term-kit-job" class="form-control term-input mb-2" maxlength="50" placeholder="${esc(t('Job number (optional)'))}" aria-label="${job}" autocomplete="off">` : ''}
        <label class="form-label fs-6 fw-semibold mb-1" for="term-kit-co-qty">${t('Number of kits')}</label>
        <div class="d-flex align-items-center gap-2 mb-2"><div class="input-group" style="max-width:280px">
            ${step(-1, '−')}<input type="number" id="term-kit-co-qty" class="form-control term-step-input" value="1" min="1">${step(1, '+')}
        </div></div>
        <button class="btn btn-primary term-btn term-btn-lg w-100" onclick="termKitCheckout()"${kit.availableQuantity > 0 ? '' : ' disabled'}>
            <i class="bi bi-box-arrow-up-right me-1"></i> <span id="term-kit-text" class="text-break"></span></button>`;
}

function renderKitTerminal(kit: ItemStatus) {
    const out = kit.activeKitCheckouts || [], hasForm = kitsOn();
    $('term-kit').innerHTML = `<div id="term-kit-alert" class="alert d-none py-2 px-3 fs-6"></div>${hasForm ? kitForm(kit) : ''}${
        out.length ? `<div class="mt-3"><div class="fw-semibold fs-6 mb-1">${t('Kits out')}</div>${out.map(kitOutRow).join('')}</div>` : ''}`;
    if (hasForm) clientField(inputOf('term-kit-by'), inputOf('term-kit-client-id'), $('term-kit-dd'), { scan: scanIntoField, failed: (message) => kitAlert(kit, message) });
    showPicked();
    addServices('term-kit-service', 'term-kit-client-id');
}

function isShown(kit: ItemStatus) { return !!currentItem && currentItem.id === kit.id; }

/** Opens the message of the kit in this colour, for the caller to fill. */
function openKitAlert(type: string): HTMLElement {
    const box = $('term-kit-alert');
    box.className = `alert py-2 px-3 fs-6 alert-${type}`;
    return box;
}

function kitAlert(kit: ItemStatus, message: unknown, type = 'danger') {
    // The next item may have been scanned before the answer came
    if (isShown(kit)) fillAlert(openKitAlert(type), message);
    else showAlert(kit.name + ': ' + message, type);
}

/** What is missing, each part with how many are needed and how many are there. */
function shortParts(answer: KitCheckoutAnswer): string[] {
    return (answer.shortages || []).map((part) => t('{0}: need {1}, {2} avail', part.name, part.required, part.available));
}

/**
 * Hands out the kit on the card. When parts are missing nothing is booked: then it says which, and offers to take what is there
 * if this kit may go out so. The offer is for the client of before, so it does nothing once another one is picked.
 */
async function handOutKit(order: { kitId: number; quantity: number; checkedOutBy: string; clientId: number | null; jobNumber: string; serviceId?: number; allowPartialFallback?: true }) {
    const kit = currentItem!, client = picked.get(), before = unbooked, no = lookupNo;
    const send = (button: HTMLButtonElement | null) => apiPost('/api/inventory/kit/checkout', order, button);
    const isOut = () => { window.servicePick?.check(); showAlert(t('Kit checked out to {0}.', order.checkedOutBy), 'success'); refresh(no); };
    const failed = (message: unknown) => kitAlert(kit, message || t('Action failed.'));
    try {
        const answer = await (await send($('term-kit').querySelector<HTMLButtonElement>('.term-btn-lg'))).json() as KitCheckoutAnswer;
        if (!answer.needsConfirmation) { isOut(); return; }
        if (isShown(kit)) unbooked = before;
        const missing = shortParts(answer), intro = t('Some items are short:');
        if (!isShown(kit) || picked.get() !== client) { failed(`${t('Action failed.')} ${intro} ${missing.join('; ')}`); return; }
        const list = `<div class="fw-semibold mb-1">${intro}</div><ul class="mb-0">${missing.map((part) => `<li>${esc(part)}</li>`).join('')}</ul>`;
        if (!answer.allowPartial) {
            openKitAlert('danger').innerHTML = `${list}<div class="mt-1">${t('This kit must be complete.')}</div>`;
            return;
        }
        openKitAlert('warning').innerHTML = `${list}
            <div class="mt-2 d-flex gap-2"><button class="btn btn-warning" id="term-kit-partial">${t("Use what's available")}</button>
                <button class="btn btn-outline-secondary" onclick="$id('term-kit-alert').classList.add('d-none')">${t('Cancel')}</button></div>`;
        const partial = $('term-kit-partial') as HTMLButtonElement;
        partial.onclick = () => {
            if (picked.get() !== client) return;
            order.allowPartialFallback = true;
            send(partial).then(isOut).catch(failed);
        };
    } catch (message) {
        failed(message);
    }
}

window.termKitCheckout = () => {
    if (!currentItem) return;
    const to = borrower('term-kit-by', 'term-kit-client-id'), quantity = piecesFrom(inputOf('term-kit-co-qty').value);
    if (!to.name) {
        kitAlert(currentItem, t('Enter a borrower name first.'), 'warning');
        $('term-kit-by').focus();
        return;
    }
    if (quantity === null) { kitAlert(currentItem, noQuantity()); return; }
    handOutKit({ kitId: currentItem.id, quantity, checkedOutBy: to.name, clientId: to.id, jobNumber: jobNumberFrom('term-kit-job'), serviceId: window.servicePick?.value($id('term-kit-service')) || undefined });
};

/** usage: what was used of its consumables, null when that was not counted */
function doKitCheckin(kit: ItemStatus, kitCheckoutId: number, usage: KitUsage[] | null) {
    var no = isShown(kit) ? lookupNo : -1;
    return (isShown(kit) ? apiPost : apiSend)('/api/inventory/kit/checkin', { kitCheckoutId, ...(usage && { usage }) })
        .then(function () { showAlert(t('Kit checked in.'), 'success'); refresh(no); })
        .catch(function (m) { kitAlert(kit, m || t('Check in failed.')); });
}

// The server says whether what was used is counted for this kit, and of what. Without an answer it comes back uncounted.
window.termKitCheckin = async (kitCheckoutId) => {
    const kit = currentItem;
    if (!kit) return;
    let count: KitCount | null = null;
    try {
        const answer = await fetch(`/api/inventory/kit/reconcile/meta/${kitCheckoutId}`);
        if (answer.ok) count = await answer.json() as KitCount | null;
    } catch { /* uncounted */ }
    if (count?.enabled && count.lines?.length) askForCount(kit, kitCheckoutId, count);
    else doKitCheckin(kit, kitCheckoutId, null);
};

/** One consumable to count, from zero: its buttons are as large as those of the card, so the name stands above them. */
function countRow(line: KitCountLine): string {
    const step = (by: number, sign: string) => `<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termReconStep(this,${by})">${sign}</button>`;
    return `
        <div class="border-bottom py-3" data-id="${line.consumableItemId}" data-alloc="${line.allocatedQuantity}">
            <div class="d-flex justify-content-between align-items-baseline mb-2"><span class="fw-semibold fs-5">${esc(line.name)}</span>
                <span class="text-muted">${t('{0} went out', line.allocatedQuantity)}</span></div>
            <div class="input-group">${step(-1, '−')}<input type="number" class="form-control term-step-input term-recon-input" aria-label="${esc(line.name)}" value="0" min="0" max="${line.allocatedQuantity}">${step(1, '+')}</div>
        </div>`;
}

// A window that asks for each consumable what got used, or what came back unused (mode). A skipped count is made from the reports,
// so without them there is no Skip.
function askForCount(kit: ItemStatus, kitCheckoutId: number, { mode, lines }: KitCount) {
    const cameBack = mode === 'remain', canSkip = !(window.modules && window.modules.reports === false);
    $id('term-recon-modal')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<div class="modal fade" id="term-recon-modal" tabindex="-1" aria-hidden="true"><div class="modal-dialog modal-dialog-centered modal-lg"><div class="modal-content">
        <div class="modal-header"><h5 class="modal-title fs-4">${cameBack ? t('How many came back unused?') : t('How many did you use?')}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${esc(t('Close'))}"></button></div>
        <div class="modal-body"><div id="term-recon-alert" class="alert alert-danger fs-5 d-none" role="alert"></div>${lines.map(countRow).join('')}</div>
        <div class="modal-footer">${canSkip ? `<button type="button" class="btn btn-outline-secondary term-btn" id="term-recon-skip">${t('Skip for now')}</button>` : ''}
            <button type="button" class="btn btn-primary term-btn" id="term-recon-confirm">${esc(t('Confirm & check in'))}</button></div>
    </div></div></div>`);
    const asked = $('term-recon-modal'), popup = bootstrap.Modal.getOrCreateInstance(asked);
    const book = (usage: KitUsage[] | null) => { popup.hide(); doKitCheckin(kit, kitCheckoutId, usage); };
    const counted = () => [...asked.querySelectorAll<HTMLElement>('[data-id]')].map((row) => {
        const wentOut = Number(row.dataset.alloc), typed = piecesFrom(row.querySelector('input')!.value, 0);
        const number = Math.min(typed ?? NaN, wentOut);    // typed, it can be more than went out
        return { consumableItemId: Number(row.dataset.id), usedQuantity: cameBack ? wentOut - number : number };
    });
    asked.addEventListener('hidden.bs.modal', () => asked.remove());
    $('term-recon-confirm').onclick = () => {
        const usage = counted();
        if (!usage.some(({ usedQuantity }) => Number.isNaN(usedQuantity))) { book(usage); return; }
        fillAlert($('term-recon-alert'), noQuantity());
        showIf('term-recon-alert', true);
    };
    if (canSkip) $('term-recon-skip').onclick = () => book(null);
    popup.show();
}

window.termReconStep = (button, by) => {
    const field = button.parentElement!.querySelector('input')!, next = (parseInt(field.value, 10) || 0) + by;
    field.value = String(Math.min(Math.max(next, 0), Number(field.max)));
};
