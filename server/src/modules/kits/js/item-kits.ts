// Kits in the item window (server/browser/inventory-detail.ts) and the edit window (inventory-edit.ts beside it): checking a
// kit out, marking it lost, the count at its check-in and changing what is in it. The page loads it only while the module is on.
// What is in a kit and its check-in are in the window itself, as a kit that is out can come back while the module is off.
itemParts.push({ module: 'kits', view: setupViewKit, edit: editKit, beforeSave: saveKitMembers, lostButton: kitLostButton, checkOutPanel: kitCheckOutPanel,
    countDialog: countKit });

const kitField = (name: string) => document.getElementById(`kit-${name}`) as HTMLInputElement;

/** The choice of what is agreed with the client (#461), which is there while that module is on */
const kitService = () => document.getElementById('kit-co-service') as HTMLSelectElement | null;

function kitLostButton(k: KitCheckout): string {
    return `<button type="button" class="btn btn-link il-link-risk" onclick="handleKitLost(${k.id})">${t('Mark Lost')}</button>`;
}

function kitCheckOutPanel(): string {
    const hasJobs = window.modules && window.modules.jobs;
    return `<section class="il-work-do">
        <h3>${t('Check Out Kit')}</h3>
        <form id="kit-co-form" class="il-book" novalidate autocomplete="off">
            <div class="il-f il-full"><label for="kit-co-by">${t('Borrower')}</label>
                <div class="position-relative"><input type="text" id="kit-co-by" class="form-control" placeholder="${esc(t('Search by name…'))}" autocomplete="off">
                <input type="hidden" id="kit-co-client-id"><div id="kit-co-dd" class="client-list d-none"></div></div></div>
            ${window.servicePick?.html('kit-co-service', { box: 'il-f il-full', label: '', select: 'form-select' }) ?? ''}
            <div class="il-f${hasJobs ? '' : ' il-full'}"><label for="kit-co-qty">${t('Kits')}</label>
                <div class="il-step"><button type="button" data-step="-1" tabindex="-1" aria-hidden="true"><i class="bi bi-dash-lg"></i></button>
                    <input type="number" id="kit-co-qty" value="1" min="1" inputmode="numeric">
                    <button type="button" data-step="1" tabindex="-1" aria-hidden="true"><i class="bi bi-plus-lg"></i></button></div></div>
            ${hasJobs ? `<div class="il-f"><label for="kit-co-job">${t('Job number')}</label>
                <input type="text" id="kit-co-job" class="form-control" maxlength="50" placeholder="${esc(t('Optional'))}" autocomplete="off"></div>` : ''}
            <div id="kit-shortage" class="il-note il-full d-none" role="alert"></div>
            <button type="submit" class="btn il-btn il-btn-go il-full"><i class="bi bi-box-arrow-up-right"></i>${t('Check Out')}</button>
        </form></section>`;
}

// The form of the panel, which is made anew each time the kit is shown. A Viewer has no panel. While the module of the seals is on, a line below the contents says that a kit has none (#460)
function setupViewKit(s: ItemDetails): void {
    if (s.itemType !== 'Kit') return;
    if (window.unitSeal) document.querySelector('#actions-kit .il-work-in')!.insertAdjacentHTML('beforeend',
        `<p class="il-seal-hint" data-seal-hint>${t('A seal belongs to one case with a serial number, not to a kit.')} <a href="/UserGuide#seals">${t('User Guide')}</a></p>`);
    if (!_canBook) return;
    clientField(kitField('co-by'), kitField('co-client-id'), document.getElementById('kit-co-dd')!,
        { failed: message => showAlert('modal-alert', message, 'danger') });
    window.servicePick?.add(kitService()!, () => parseInt(kitField('co-client-id')?.value) || null, { scan: code => deskTake(code) });
    window.servicePick?.check();
    bookForm(document.getElementById('kit-co-form') as HTMLFormElement, handleKitCheckout);
}

/** What is missing for the kits that were asked for, with what can be done about it. */
function kitShortageHtml(shortages: KitShortage[], below: string): string {
    const missing = shortages.map(({ name, required, available }) => `<li>${t('{0}: need {1}, {2} available', esc(name), required, available)}</li>`);
    return `<i class="bi bi-exclamation-triangle il-st-bad"></i>
        <div><strong>${t('Some items are short')}</strong><ul class="mb-0 ps-3">${missing.join('')}</ul>${below}</div>`;
}

// Runs a kit checkout, handling the "needs confirmation" shortage flow. body() gives the kit's number and the borrower, or null when
// there is nothing to send; after: the booking that asked and goes on now (forItem).
function runKitAction(path: string, body: () => KitOut | null, successMsg: string, after?: BookingKept): Promise<void> {
    return forItem(path, async item => {
        const data = body();
        if (!data) return;
        const isKept = keptClient.isIn(kitField('co-by')), since = keptClient.hand();
        let result: KitCheckoutAnswer;
        try { result = await kitApiPost<KitCheckoutAnswer>(path, { ...data, kitId: item.id }); }
        catch (msg) { item.failed(msg as string || t('Action failed.')); return; }
        if (!result.needsConfirmation) { await item.done(successMsg); return; }
        // Nothing was booked. With another item open there is no place to ask
        if (!item.isOpen()) { item.failed(t('Some items are short')); return; }
        clearAlert('modal-alert');
        const box = kitField('shortage'), hide = () => box.classList.add('d-none');
        box.classList.toggle('il-note-alarm', !result.allowPartial);
        // Whole-only kit: block and explain, cancel is the only way out. Partials allowed: offer to go on with what is there.
        box.innerHTML = kitShortageHtml(result.shortages, !result.allowPartial ? `<div>${t('This kit must be complete to proceed.')}</div>`
            : `<div class="d-flex flex-wrap gap-2 mt-2">
                <button type="button" class="btn il-btn" id="kit-partial-go"><i class="bi bi-check2"></i>${t('Proceed with available')}</button>
                <button type="button" class="btn il-btn il-btn-quiet" id="kit-partial-no">${t('Cancel')}</button></div>`);
        box.classList.remove('d-none');
        if (!result.allowPartial) return;
        kitField('partial-no').onclick = hide;
        kitField('partial-go').onclick = () => {
            hide();
            // It was asked for the client kept, and nobody is kept any more: no name on the page says whom it would be for
            keptClient.expired();
            if (isKept && !keptClient.get()) { if (keptClient.late(since)) handleKitCheckout(); else sayReleased(); return; }
            runKitAction(path, () => ({ ...data, allowPartialFallback: true }), successMsg, item.booking);
        };
    }, { fields: { 'kit-co-by': '', 'kit-co-client-id': '', 'kit-co-job': '', 'kit-co-qty': '1', 'kit-co-service': '' }, after });
}

/** What the form says; without a borrower it asks for one, or for the number of kits, and there is nothing to send. */
function kitFromForm(): KitOut | null {
    const borrower = kitField('co-by'), checkedOutBy = borrower.value.trim();
    if (!checkedOutBy) {
        showAlert('modal-alert', t('Enter a borrower name first.'), 'warning');
        borrower.focus();
        return null;
    }
    const quantity = piecesFrom(kitField('co-qty').value);
    if (quantity === null) { showAlert('modal-alert', noQuantity(), 'danger'); return null; }
    kitField('shortage').classList.add('d-none');    // of the try before
    return { quantity, checkedOutBy, clientId: parseInt(kitField('co-client-id').value) || null, jobNumber: jobNumberFrom('kit-co-job'), serviceId: window.servicePick?.value(kitService()) || undefined };
}
window.handleKitCheckout = () => keptClient.lapsed(kitField('co-by')) ? sayReleased() : runKitAction('checkout', kitFromForm, t('Kit checked out.'));

window.handleKitLost = function (kitCheckoutId) {
    if (!confirm(t('Mark this item as lost?'))) return;
    return forItem(`lost ${kitCheckoutId}`, async item => {
        try { await kitApiPost('lost', { kitCheckoutId }); } catch (msg) { item.failed(msg as string || t('Action failed.')); return; }
        await item.done(t('Kit marked as lost.'));
    }, { lock: `kit ${kitCheckoutId}`, once: true });
};

// ── The count of a kit that comes back ──

// The window that asks how much of each consumable was used, or came back, before a kit is checked in: each starts at 0. "Skip" checks
// in without a count and leaves the kit to the report that asks for it later, so without the reports it is not offered.
function countKit(kitCheckoutId: number, mode: KitCountMode, lines: KitCountLine[]): void {
    document.getElementById('kit-recon-modal')?.remove();
    const isBack = mode === 'remain';
    document.body.insertAdjacentHTML('beforeend', kitCountHtml(isBack ? t('How many came back unused?') : t('How many did you use?'), lines));
    const win = kitField('recon-modal'), fields = win.querySelectorAll<HTMLInputElement>('.kit-recon-input');
    const dialog = bootstrap.Modal.getOrCreateInstance(win);
    win.addEventListener('hidden.bs.modal', () => win.remove());
    holdScans(win, 'kit-recon-alert');
    const checkIn = (usage: KitUsage[] | null) => { dialog.hide(); doKitCheckin(kitCheckoutId, usage); };
    kitField('recon-confirm').addEventListener('click', () => {
        const counts = Array.from(fields, field => piecesFrom(field.value, 0));
        if (counts.includes(null)) { showAlert('kit-recon-alert', noQuantity(), 'danger'); return; }
        checkIn(lines.map(({ consumableItemId, allocatedQuantity: out }, i) => {
            const counted = inKit(counts[i]!, out);    // typed, it can be more than went out
            return { consumableItemId, usedQuantity: isBack ? out - counted : counted };
        }));
    });
    kitField('recon-skip')?.addEventListener('click', () => checkIn(null));
    dialog.show();
}

const inKit = (count: number, most: number) => Math.min(Math.max(count, 0), most);

function kitCountHtml(title: string, lines: KitCountLine[]): string {
    const step = (by: 1 | -1, sign: string) => `<button type="button" class="btn btn-outline-secondary" onclick="kitReconStep(this, ${by})">${sign}</button>`;
    const rows = lines.map(({ name, allocatedQuantity: out }) => `<div class="d-flex align-items-center justify-content-between border-bottom py-2">
        <div class="me-2"><div class="fw-semibold">${esc(name)}</div><div class="text-muted small">${t('{0} went out', out)}</div></div>
        <div class="input-group input-group-sm" style="width:150px">${step(-1, '&minus;')}<input type="number" class="form-control text-center kit-recon-input" aria-label="${esc(name)}" min="0" max="${out}" value="0">${step(1, '+')}</div>
    </div>`);
    const skip = window.modules?.reports === false ? '' : `<button type="button" class="btn btn-outline-secondary" id="kit-recon-skip">${t('Skip for now')}</button>`;
    return `<div class="modal fade" id="kit-recon-modal" tabindex="-1" aria-hidden="true"><div class="modal-dialog modal-dialog-centered"><div class="modal-content">
        <div class="modal-header"><h5 class="modal-title">${title}</h5><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${esc(t('Close'))}"></button></div>
        <div class="modal-body"><div id="kit-recon-alert" class="alert d-none" role="status"></div>${rows.join('')}</div>
        <div class="modal-footer">${skip}<button type="button" class="btn btn-primary" id="kit-recon-confirm">${esc(t('Confirm & check in'))}</button></div>
    </div></div></div>`;
}

window.kitReconStep = (button, by) => {
    const field = button.parentElement!.querySelector('input')!;
    field.value = String(inKit((parseInt(field.value) || 0) + by, Number(field.max)));
};

// ── What is in the kit, in the edit window ──

const kitSearch = () => document.getElementById('edit-kit-search') as HTMLInputElement;
const kitHits = () => document.getElementById('edit-kit-dd')!;

// The window fills the box "Allow checking out / using a partial kit" itself, as saving sends it in any case.
function editKit({ itemType, components }: EditedItem): void {
    const isKit = itemType === 'Kit';
    _kitChanges.clear();
    document.getElementById('edit-kit-block')!.classList.toggle('d-none', !isKit);
    if (!isKit) return;
    endKitSearch();
    drawKitMembers(components ?? []);
}

// The fields of the items in the kit. Each has the stored quantity in its attribute, and what is typed as its value
const kitFields = () => [...document.getElementById('edit-kit-members')!.querySelectorAll('input')];
const storedOf = (field: HTMLInputElement) => Number(field.getAttribute('value'));
const isKitTyped = (field: HTMLInputElement) => piecesFrom(field.value) !== storedOf(field);

/** A line for each item of the kit, with how many of it one kit has and a button that takes it out. What is typed and not stored stays. */
function showKitMembers(members: KitLine[]): void {
    const before = kitFields(), typed = new Map(before.filter(isKitTyped).map(field => [Number(field.dataset.id), field.value]));
    const isSame = before.length > 0 && before.map(field => field.dataset.id).join() === members.map(line => line.componentItemId).join();
    if (!isSame) drawKitMembers(members);    // else the fields stay, and the cursor in them
    kitFields().forEach((field, i) => {
        const { componentItemId, perKitQuantity } = members[i]!;
        field.setAttribute('value', String(perKitQuantity));
        const shown = typed.get(componentItemId) ?? String(perKitQuantity);
        if (field.value !== shown) field.value = shown;
    });
}

function drawKitMembers(members: KitLine[]): void {
    const lines = members.map(({ componentItemId: id, name, itemType, perKitQuantity }) => {
        const [look, word] = itemType === 'Reusable' || itemType === 1 ? ['info', t('Reusable')] : ['secondary', t('Consumable')];
        return `<div class="d-flex align-items-center gap-2 border rounded p-2 mb-1">
            <span class="flex-grow-1">${esc(name)} <span class="badge bg-${look}">${word}</span></span>
            <input type="number" min="1" value="${perKitQuantity}" data-id="${id}" class="form-control form-control-sm" style="width:72px" aria-label="${esc(name)}" onchange="changeKitMemberQty(${id}, this.value)">
            <span class="text-muted small">${t('per kit')}</span>
            <button type="button" class="btn btn-sm btn-outline-danger" onclick="removeKitMember(${id})" title="${esc(t('Remove'))}"><i class="bi bi-x"></i></button>
        </div>`;
    });
    document.getElementById('edit-kit-members')!.innerHTML = lines.join('') || `<div class="text-muted">${t('No items yet. Search above to add some.')}</div>`;
}

// The changes of the kit in the window that are on their way, each with why it was refused, or null
const _kitChanges = new Set<Promise<string | null>>();

function changeKit(path: string, member: KitChange, failed: string): Promise<void> {
    const change = sendKitChange(path, member, failed);
    _kitChanges.add(change);
    return change.then(() => { _kitChanges.delete(change); });
}

// Changes the kit in the edit window and shows its items again, also when refused: another window may have changed them. A quantity that is
// refused stays in its field, and nothing is said of it once another one is typed there.
async function sendKitChange(path: string, member: KitChange, failed: string): Promise<string | null> {
    const kitId = _editItemId, opening = _editOpening, kitName = editField('name').value.trim();
    const fieldOf = () => (opening === _editOpening && member.quantity !== undefined && kitFields().find(({ dataset }) => Number(dataset.id) === member.componentItemId)) || null;
    let refused: string | null = null;
    try {
        await kitApiPost(path, { kitId, ...member });
        fieldOf()?.setAttribute('value', String(member.quantity));    // stored now: the number from before, typed again meanwhile, is a change
    } catch (msg) {
        const field = fieldOf();
        if (!field || piecesFrom(field.value) === member.quantity) editRefused(opening, kitName, refused = msg as string || failed);
    }
    // Without an answer the current list stays
    const kit = await kitApiGet<KitComponents>(`${kitId}/components`).catch(() => null);
    if (kit && opening === _editOpening) showKitMembers(kit.components);
    return refused;
}

const sendKitQuantity = (componentItemId: number, quantity: number) => changeKit('quantity', { componentItemId, quantity }, t('Could not update quantity.'));

// Save, also pressed straight from the field of an item: it waits for what is on its way and sends what is typed and not stored, as after a lost
// connection. A quantity that is none, or that the server refuses, stops it. Once the window has another item it ends, and saveEditItem says so.
async function saveKitMembers(): Promise<void> {
    if (document.getElementById('edit-kit-block')!.classList.contains('d-none')) return;
    const opening = _editOpening;
    for (let isSent = false; ; isSent = true) {
        while (_kitChanges.size) {
            const refused = (await Promise.all(_kitChanges)).find(Boolean);
            if (opening !== _editOpening) return;
            if (refused) throw refused;
        }
        const typed = kitFields().filter(isKitTyped).map(field => ({ id: Number(field.dataset.id), quantity: piecesFrom(field.value) }));
        if (typed.some(({ quantity }) => quantity === null)) throw noQuantity();
        if (isSent || !typed.length) return;
        for (const { id, quantity } of typed) void sendKitQuantity(id, quantity!);
    }
}

let _kitWait: number | undefined;    // the search that starts when nobody types any more

window.onKitSearchInput = () => {
    const text = kitSearch().value.trim();
    clearTimeout(_kitWait);
    if (text.length < 2) kitHits().classList.add('d-none');
    else _kitWait = setTimeout(async () => {
        const found = await findForKit(text);
        if (kitSearch().value.trim() === text) showKitHits(found);    // else something else is typed, or one was taken
    }, 200);
};

/** None without an answer, too. */
async function findForKit(text: string): Promise<ItemRow[]> {
    try {
        const answer = await fetch(`/api/inventory/search?q=${encodeURIComponent(text)}`, { credentials: 'include' });
        return answer.ok ? await answer.json() as ItemRow[] : [];
    } catch { return []; }
}

/** The items that were found, without kits and the kit itself: a kit has neither in it. */
function showKitHits(found: ItemRow[]): void {
    const rows = found.filter(({ id, itemType }) => itemType !== 2 && id !== _editItemId).map(({ id, name, sku }) => {
        const row = document.createElement('div'), mark = (isOn: boolean) => () => { row.classList.toggle('bg-body-secondary', isOn); };
        Object.assign(row, { className: 'px-2 py-1', onmousedown: () => addKitMember(id), onmouseover: mark(true), onmouseout: mark(false) });
        row.style.cursor = 'pointer';
        row.innerHTML = `${esc(name)} <span class="text-muted ms-1">${esc(sku ?? '')}</span>`;
        return row;
    });
    kitHits().replaceChildren(...rows);
    kitHits().classList.toggle('d-none', !rows.length);
}

function endKitSearch(): void {
    kitSearch().value = '';
    kitHits().classList.add('d-none');
}

window.addKitMember = componentItemId => {
    endKitSearch();
    return changeKit('link', { componentItemId, quantity: 1 }, t('Could not add item to kit.'));
};

window.removeKitMember = componentItemId => changeKit('unlink', { componentItemId }, t('Could not remove item.'));

window.changeKitMemberQty = (componentItemId, value) => {
    const quantity = piecesFrom(value);
    if (quantity === null) { showEditAlert(noQuantity(), 'danger'); return Promise.resolve(); }
    return sendKitQuantity(componentItemId, quantity);
};
