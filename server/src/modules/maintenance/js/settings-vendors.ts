// Settings > Vendors (admins and managers, while the maintenance module is on): the list with its search, and the windows that add,
// change and delete a vendor (../vendors/tab.ts). Loaded by the Settings page on that tab only.

const VENDOR_FIELDS = ['name', 'phone', 'email', 'address', 'notes'] as const;

const vendorPart = (name: string) => document.getElementById(`vendor-${name}`)!;
const vendorField = (name: typeof VENDOR_FIELDS[number]) => vendorPart(name) as HTMLInputElement | HTMLTextAreaElement;
const vendorRows = () => document.getElementById('vendors-tbody') as HTMLTableSectionElement;
const vendorSave = () => vendorPart('save-btn') as HTMLButtonElement;
const vendorWindow = (kind: 'Edit' | 'Delete') => bootstrap.Modal.getOrCreateInstance(document.getElementById(`vendor${kind}Modal`)!);

// What the two windows are open for; null in the first: a new vendor
let editedVendor: number | null = null, vendorToDelete: number | null = null;
// Counts how often the first was opened, so that a late answer for the vendor before is known as one
let vendorEditOpened = 0;

// ── The list ──
function vendorRow({ id, name, phone, email }: VendorRow): string {
    const cell = (from: string, value: string | null) => `<td class="d-none d-${from}-table-cell">${escHtml(value || '—')}</td>`;
    const button = (what: string, icon: string, title: string, risk = '') =>
        `<button type="button" class="btn il-btn il-btn-quiet il-btn-sq${risk}" ${what} title="${escHtml(title)}"><i class="bi bi-${icon}" aria-hidden="true"></i></button>`;
    return `<tr data-search="${escHtml(`${name} ${phone ?? ''} ${email ?? ''}`.toLowerCase())}"><td class="fw-semibold">${escHtml(name)}</td>${cell('md', phone)}${cell('lg', email)}`
        + `<td class="il-set-acts">${button(`onclick="openVendorEdit(${id})"`, 'pencil', t('Edit'))}`
        + `${button(`data-name="${escHtml(name)}" onclick="confirmDeleteVendor(${id}, this.dataset.name)"`, 'trash', t('Delete'), ' il-btn-risk')}</td></tr>`;
}

async function loadVendors(): Promise<void> {
    const instead = (look: string, text: string) => `<tr><td colspan="4" class="text-center ${look} py-4">${text}</td></tr>`;
    let rows = instead('text-danger', t('Failed to load vendors.'));
    try {
        const answer = await fetch('/api/vendors');
        if (answer.ok) rows = (await answer.json() as VendorRow[]).map(vendorRow).join('') || instead('text-muted', t('No vendors yet.'));
    } catch { /* it says so */ }
    vendorRows().innerHTML = rows;
    filterVendorRows();    // the list is new, the search is still there
}

// Only vendors are searched: a sentence in place of the list stays whatever is typed
function filterVendorRows(): void {
    const search = vendorPart('search') as HTMLInputElement, wanted = search.value.trim().toLowerCase();
    const rows = [...vendorRows().rows].filter((row) => row.dataset.search !== undefined);
    let found = 0;
    for (const row of rows) {
        const fits = row.dataset.search!.includes(wanted);
        row.style.display = fits ? '' : 'none';
        if (fits) found++;
    }
    showNoMatch(vendorRows().closest('.table-responsive')!, rows.length > 0 && found === 0, () => {
        search.value = '';
        filterVendorRows();
        search.focus();
    });
}

// ── Added and changed ──
function vendorEditSays(failure: string): void {
    vendorPart('edit-alert').className = 'alert alert-danger';
    vendorPart('edit-alert').textContent = failure;
}

// Saving writes all five fields. A vendor can therefore be saved only once its values are in the form: before, the empty fields would
// take the place of what is stored.
async function openVendorEdit(id: number | null): Promise<void> {
    const opened = ++vendorEditOpened;
    const fill = (vendor?: VendorRow) => { for (const name of VENDOR_FIELDS) vendorField(name).value = vendor?.[name] ?? ''; };
    editedVendor = id;
    fill();
    vendorPart('edit-title').textContent = id === null ? t('Add Vendor') : t('Edit Vendor');
    for (const message of ['edit-alert', 'name-err']) vendorPart(message).classList.add('d-none');
    vendorSave().disabled = id !== null;
    vendorWindow('Edit').show();
    if (id === null) return;
    let vendor: VendorRow | undefined;
    try {
        const answer = await fetch(`/api/vendors/${id}`);
        if (answer.ok) vendor = await answer.json() as VendorRow;
    } catch { /* it says so */ }
    if (opened !== vendorEditOpened) return;
    if (!vendor) { vendorEditSays(t('Failed to load vendors.')); return; }
    fill(vendor);
    vendorSave().disabled = false;
}

async function saveVendor(): Promise<void> {
    const id = editedVendor, opened = vendorEditOpened;
    // An empty field is sent as none
    const typed = Object.fromEntries(VENDOR_FIELDS.map((name) => [name, vendorField(name).value.trim() || null]));
    vendorPart('name-err').classList.toggle('d-none', typed.name !== null);
    if (typed.name === null) { vendorField('name').focus(); return; }

    let failure = '';
    vendorSave().disabled = true;
    try {
        const { ok, status } = await fetch(id === null ? '/api/vendors' : `/api/vendors/${id}`,
            { method: id === null ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(typed) });
        if (!ok) failure = status === 403 ? t('You do not have permission to do that.') : t('Server error {0}', status);
    } catch {
        failure = t('Failed to save.');
    }
    // The window may have been opened for another vendor meanwhile: then it is left alone
    const here = opened === vendorEditOpened;
    if (here) vendorSave().disabled = false;
    if (failure) {
        if (here) vendorEditSays(failure); else showToast(failure, 'danger');
        return;
    }
    if (here) vendorWindow('Edit').hide();
    showToast(id === null ? t('Vendor added.') : t('Vendor saved.'));
    await loadVendors();
}

// ── Deleted ──
function confirmDeleteVendor(id: number, name: string): void {
    vendorToDelete = id;
    vendorPart('delete-name').textContent = name;
    vendorWindow('Delete').show();
}

async function deleteVendor(): Promise<void> {
    if (vendorToDelete === null) return;
    let failure = '';
    try {
        const { ok } = await apiFetch(`/api/vendors/${vendorToDelete}`, { method: 'DELETE' });
        if (!ok) failure = t('Delete failed.');
    } catch (why) {
        failure = String(why);
    }
    if (failure) { showToast(failure, 'danger'); return; }
    vendorWindow('Delete').hide();
    showToast(t('Vendor deleted.'), 'secondary');
    await loadVendors();
}

void loadVendors();
