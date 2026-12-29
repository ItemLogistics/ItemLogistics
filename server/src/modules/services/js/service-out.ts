// What is out under an entry (#461), in its window on the page Services (services.js): items and kits that are out, then what was lost there, each with
// the way to the item. Admin, Manager and Staff can also put what is out with the same client under this entry, several at once: that is the way for what
// was out before there was an entry, and for a renewal, which is a new one. Nothing comes back for it, and its days go on.
//
// The report has what ended too. The link to it is there when it has a checkout of the entry: one of a kit without any other item is not in it.
//
// box: gets the section. entry: as the server gives it. on.open(itemId): an item was chosen. on.canReport: who looks may open the reports. on.assign(rows): only for those who may; sends what is ticked
(function () {
    const about = ({ kitCheckoutId, serialNumber, quantity, checkedOutBy, checkedOutAt }: ServiceOut) =>
        [kitCheckoutId !== null && t('Kit'), serialNumber ? `S/N ${serialNumber}` : `x${quantity}`, checkedOutBy, t('since {0}', fmtUtc(checkedOutAt, 'date'))].filter(Boolean).join(' · ');
    const sign = (icon: string, text: string) => `<span class="il-st il-st-bad"><i class="bi ${icon}" aria-hidden="true"></i>${escHtml(text)}</span>`;
    const nameOf = ({ name }: ServiceOut) => name ?? t('Unknown');

    const row = (line: ServiceOut, state: string) => `<div class="il-ord-row"><span><button type="button" class="btn btn-link" data-item="${line.itemId}">${escHtml(nameOf(line))}</button>` +
        `<small>${escHtml(about(line))}</small></span>${state}</div>`;
    const choice = (line: ServiceOut, i: number) => `<label class="il-ord-row"><span><b>${escHtml(nameOf(line))}</b><small>${escHtml([about(line), serviceText(line)].filter(Boolean).join(' · '))}</small></span>` +
        `<span class="il-ord-end"><input type="checkbox" class="form-check-input" data-line="${i}"></span></label>`;

    window.serviceOut = (box, { id, out, lost, others, inReport }, { open, assign, canReport }) => {
        const rows = [...out.map((line) => row(line, line.isOverdue ? sign('bi-exclamation-triangle', t('Overdue')) : '')), ...lost.map((line) => row(line, sign('bi-x-circle', t('Lost'))))];
        // Without a first day of its own the report would begin 30 days ago
        const report = canReport && inReport ? `<a href="/Reports?tab=checkout&amp;show=All&amp;from=&amp;service=${id}">${escHtml(t('Show in the report'))}</a>` : '';
        box.innerHTML = `<div class="il-bar"><h3 class="mb-0">${escHtml(t('Out under it'))}</h3>${report}</div>${rows.join('') || `<p class="text-muted mb-0">${escHtml(t('Nothing is out under it.'))}</p>`}`;
        for (const button of box.querySelectorAll<HTMLElement>('[data-item]')) button.addEventListener('click', () => open(Number(button.dataset.item)));
        if (!assign || !others.length) return;

        const part = document.createElement('div');
        part.className = 'il-srv-assign';
        part.innerHTML = `<button type="button" class="btn il-btn" aria-expanded="false">${escHtml(t('Assign checkouts'))}</button>
            <div class="d-none" role="group" aria-label="${escHtml(t('Assign checkouts'))}">${others.map(choice).join('')}
            <div class="il-srv-do"><button type="button" class="btn il-btn il-btn-quiet">${escHtml(t('Cancel'))}</button><button type="button" class="btn il-btn il-btn-go" disabled>${escHtml(t('Save'))}</button></div></div>`;
        box.append(part);
        const [begin, cancel, save] = part.querySelectorAll('button') as unknown as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement];    // the three of the text above
        const list = part.querySelector<HTMLElement>('[role=group]')!, ticks = [...part.querySelectorAll<HTMLInputElement>('[data-line]')];
        const show = (is: boolean) => {
            list.classList.toggle('d-none', !is);
            begin.classList.toggle('d-none', is);
            begin.setAttribute('aria-expanded', String(is));
            for (const tick of ticks) tick.checked = false;
            save.disabled = true;
            (is ? ticks[0]! : begin).focus();
        };
        begin.addEventListener('click', () => show(true));
        cancel.addEventListener('click', () => show(false));
        list.addEventListener('change', () => { save.disabled = !ticks.some((tick) => tick.checked); });
        save.addEventListener('click', () => {
            const chosen = ticks.filter((tick) => tick.checked).map((tick) => others[Number(tick.dataset.line)]!);
            for (const it of [save, cancel, ...ticks]) it.disabled = true;
            void assign(chosen.map(({ recordId, kitCheckoutId }) => ({ recordId, kitCheckoutId }))).finally(() => { for (const it of [save, cancel, ...ticks]) it.disabled = false; });
        });
    };
}());
