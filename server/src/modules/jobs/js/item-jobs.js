// Job numbers in the item window (server/wwwroot/js/inventory-detail.js): every job this item has been used on. Kits hold no
// history of their own. The page loads it only while the module is on.
itemParts.push({ module: 'jobs', view: setupViewJobs });

let _jobHistory = [];

async function setupViewJobs(s) {
    setTabVisible('view-tab-jobs', false);
    if (s.itemType === 'Kit') return;
    setTabVisible('view-tab-jobs', true);
    const filter = document.getElementById('jobs-filter');
    if (filter.dataset.itemId !== String(s.id)) {
        filter.value = '';
        filter.dataset.itemId = s.id;
    }
    _jobHistory = [];
    document.getElementById('jobs-summary').innerHTML = '';
    document.getElementById('jobs-list').innerHTML = `<p class="text-muted">${t('Loading...')}</p>`;
    const res = await fetch('/api/jobs/item/' + s.id), jobs = res.ok ? await res.json() : null;
    if (s.id !== _currentItemId) return;
    if (!jobs) {
        document.getElementById('jobs-list').innerHTML = `<p class="text-danger">${t('Could not load job history.')}</p>`;
        return;
    }
    _jobHistory = jobs;
    renderJobHistory();
}

window.filterJobHistory = function (jobNumber) {
    document.getElementById('jobs-filter').value = jobNumber;
    renderJobHistory();
};

window.renderJobHistory = function () {
    const query = document.getElementById('jobs-filter').value.trim().toLowerCase();
    const jobs = [...new Set(_jobHistory.map(e => e.jobNumber))];
    const summary = document.getElementById('jobs-summary');
    summary.innerHTML = jobs.map(j =>
        `<button type="button" class="btn btn-sm btn-outline-secondary" data-job="${esc(j)}">${esc(j)}</button>`).join('');
    summary.querySelectorAll('button').forEach(b => b.onclick = () => filterJobHistory(b.dataset.job));

    const rows = _jobHistory.filter(e => !query || `${e.jobNumber} ${e.who} ${e.serialNumber ?? ''}`.toLowerCase().includes(query));
    document.getElementById('jobs-list').innerHTML = rows.length
        ? `<table class="table table-sm mb-0">
            <thead><tr><th>${t('Job')}</th><th>${t('Date')}</th><th>${t('Who')}</th><th>${t('Action')}</th><th class="text-end">${t('Qty')}</th></tr></thead>
            <tbody>${rows.map(e => `<tr><td>${esc(e.jobNumber)}</td><td>${window.fmtUtc(e.at, 'date')}</td>
                <td>${esc(e.who)}${e.serialNumber ? `<div class="text-muted small text-break">S/N ${esc(e.serialNumber)}</div>` : ''}</td><td>${esc(t(e.action))}</td><td class="text-end">${e.quantity}</td></tr>`).join('')}</tbody>
          </table>`
        : `<p class="text-muted">${_jobHistory.length ? t('No matching entries.') : t('No job numbers recorded for this item yet.')}</p>`;
};
