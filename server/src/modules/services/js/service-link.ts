// "Assign entry" in the view of an item (inventory-detail.js): what an open checkout, or a kit that is out, belongs to of what is agreed with its client
// (#461) can be set, changed and taken away later. Nothing comes back for it and nothing goes out again, so its days go on. The page has this script only
// while the module is on, and only for those who may book.
//
// The button stands in the row of the checkout; the question comes right below it, like the one which piece is written off (askWhich, inventory-book.js).
(function () {
    window.serviceLink = {
        button({ id, service, mayAssign }, kind) {
            return mayAssign || service ? `<button type="button" class="btn btn-link il-out-assign" onclick="serviceLink.ask(this, '${kind}', ${id})">${escHtml(t('Assign entry'))}</button>` : '';
        },
        ask(button, kind, id) {
            const list = kind === 'kit' ? _currentItemData?.activeKitCheckouts : _currentItemData?.activeCheckouts, out = (list as (CheckoutRecord | KitCheckout)[] | undefined)?.find((one) => one.id === id);
            const row = button.closest<HTMLElement>('.il-out');
            if (!out || !row) return;
            const open = row.querySelector('[data-assign]');
            if (open) { open.remove(); return; }
            return forItem(`entries ${kind} ${id}`, async (item) => {
                let entries: ServiceBrief[];
                try { entries = await apiGet<ServiceBrief[]>(`/api/clients/${out.clientId}/services`); }
                catch (message) { item.failed(typeof message === 'string' ? message : t('Action failed.')); return; }
                if (item.isOpen() && row.isConnected && !row.querySelector('[data-assign]')) row.append(question(out, kind, entries));
            }, { asks: true });
        }
    };

    function question({ id, service }: CheckoutRecord | KitCheckout, kind: 'record' | 'kit', entries: ServiceBrief[]): HTMLElement {
        const box = document.createElement('div'), name = `assign-${kind}-${id}`;
        const offered = servicePick!.names(entries.filter((entry) => entry.state !== 'ended' || entry.id === service?.id));
        box.className = 'il-out-do il-assign mt-2';
        box.dataset.assign = '';
        // The option it has now is marked as selected, or the item would count as one with something typed (isTyped in item-panel.js)
        const option = (value: number | null, text: string) => `<option value="${value ?? ''}"${value === (service?.id ?? null) ? ' selected' : ''}>${escHtml(text)}</option>`;
        box.innerHTML = `<select id="${name}" class="form-select" aria-label="${escHtml(serviceNames.one)}">${option(null, t('No entry'))}${offered.map((entry) => option(entry.id, entry.name)).join('')}</select>
            <button type="button" class="btn il-btn">${escHtml(t('Save'))}</button>
            <button type="button" class="btn il-btn il-btn-quiet">${escHtml(t('Cancel'))}</button>`;
        const select = box.querySelector('select')!, [save, cancel] = box.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement];    // the two of the text above
        servicePick!.hold(select, { scan: (code) => deskTake(code) });
        save.addEventListener('click', () => {
            const serviceId = Number(select.value) || null, rows = [{ recordId: kind === 'record' ? id : null, kitCheckoutId: kind === 'kit' ? id : null }];
            void forItem(`assign ${kind} ${id} ${serviceId}`, async (item) => {
                try { await sendBooking('/api/services/assign', { serviceId, rows }); }
                catch (message) { item.failed(typeof message === 'string' ? message : t('Action failed.')); return; }
                await item.done(t('Changes saved.'));
            }, { lock: `${kind} ${id}`, fields: { [name]: '' } });
        });
        cancel.addEventListener('click', () => {
            const back = box.closest('.il-out')?.querySelector<HTMLElement>('.il-out-assign');
            box.remove();
            itemView.askNoMore();
            back?.focus();
        });
        return box;
    }
}());
