// Job numbers in the item window (inventory-detail): every job this item has been used on. Kits hold no history of their own. The
// page loads it only while the module is on.
itemParts.push({ module: 'jobs', view: showItemJobs });

let _itemJobs: ItemJob[] = [];

const jobsFilter = () => document.getElementById('jobs-filter') as HTMLInputElement;
const jobsPlace = (name: 'summary' | 'list') => document.getElementById(`jobs-${name}`)!;
/** A sentence in the place of the list */
const sayJobs = (text: string, look = 'muted') => { jobsPlace('list').innerHTML = `<p class="text-${look}">${text}</p>`; };

async function showItemJobs({ id, itemType }: ItemDetails): Promise<void> {
    const isKit = itemType === 'Kit', filter = jobsFilter();
    setTabVisible('view-tab-jobs', !isKit);
    if (isKit) return;
    // What is typed is for this item: it stays when the item is read again
    if (filter.dataset.itemId !== String(id)) { filter.dataset.itemId = String(id); filter.value = ''; }
    _itemJobs = [];
    jobsPlace('summary').replaceChildren();
    sayJobs(t('Loading...'));
    const answer = await fetch(`/api/jobs/item/${id}`).catch(() => null), found = answer?.ok ? await answer.json() as ItemJob[] : null;
    if (id !== _currentItemId) return;
    if (!found) { sayJobs(t('Could not load job history.'), 'danger'); return; }
    _itemJobs = found;
    renderJobHistory();
}

window.filterJobHistory = jobNumber => {
    jobsFilter().value = jobNumber ?? '';
    renderJobHistory();
};

/** A button for each job, and below them the entries that have what is typed in their job, their name or their serial number. */
window.renderJobHistory = () => {
    const wanted = jobsFilter().value.trim().toLowerCase(), numbers = new Set(_itemJobs.map(({ jobNumber }) => jobNumber));
    jobsPlace('summary').replaceChildren(...[...numbers].map(number => {
        const button = document.createElement('button');
        Object.assign(button, { type: 'button', className: 'btn btn-sm btn-outline-secondary', textContent: number, onclick: () => filterJobHistory(number) });
        return button;
    }));
    const has = ({ jobNumber, who, serialNumber = '' }: ItemJob) => [jobNumber, who, serialNumber].join(' ').toLowerCase().includes(wanted);
    const rows = _itemJobs.filter(has).map(jobRowHtml);
    if (rows.length === 0) { sayJobs(_itemJobs.length ? t('No matching entries.') : t('No job numbers recorded for this item yet.')); return; }
    const heads = [t('Job'), t('Date'), t('Who'), t('Action')].map(head => `<th>${head}</th>`).join('');
    jobsPlace('list').innerHTML = `<table class="table table-sm mb-0"><thead><tr>${heads}<th class="text-end">${t('Qty')}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
};

function jobRowHtml({ jobNumber, at, who, action, quantity, serialNumber }: ItemJob): string {
    const piece = serialNumber ? `<div class="text-muted small text-break">S/N ${esc(serialNumber)}</div>` : '';
    return `<tr><td>${esc(jobNumber)}</td><td>${window.fmtUtc(at, 'date')}</td><td>${esc(who)}${piece}</td><td>${esc(t(action))}</td><td class="text-end">${quantity}</td></tr>`;
}
