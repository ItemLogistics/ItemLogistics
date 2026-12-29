// What is agreed with a client (#461, GET /api/clients/{id}/services) in the window of the Clients page, called what an admin chose for it. The page
// loads this only while the module is on and any entry exists. A client without one has nothing here, except for "Add" for Admin and Manager. An entry
// is looked at, changed and added on the page Services.
(function () {
    // box: gets the section. id: the client
    window.clientServices = (box, id, mayAdd) => apiGet<ServiceBrief[] | null>(`/api/clients/${id}/services`).then((found) => {
        const entries = found ?? [];
        if (!entries.length && !mayAdd) return;
        const row = ({ id: entry, name, number, endsOn, state }: ServiceBrief) => {
            const below = [number, endsOn === null ? t('No end') : `${t('End')} ${serviceWords.day(endsOn)}`].filter(Boolean).join(' · ');
            return `<div class="il-ord-row" data-service="${entry}"><span><a href="/Services?open=${entry}">${escHtml(name)}</a><small>${escHtml(below)}</small></span>${serviceWords.state(state)}</div>`;
        };
        const add = `<a class="btn il-btn il-btn-quiet" href="/Services?client=${id}&amp;add=1"><i class="bi bi-plus-lg" aria-hidden="true"></i>${escHtml(t('Add'))}</a>`;
        box.innerHTML = `<div class="il-bar"><h3 class="mb-0">${escHtml(serviceNames.all)}</h3>${mayAdd ? add : ''}</div>${entries.map(row).join('')}`;
    }, (message: unknown) => {
        box.innerHTML = `<p class="text-danger mb-0" role="alert">${escHtml(message)}</p>`;
    });
}());
