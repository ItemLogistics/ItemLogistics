// Settings > Modules > Audit History (admins only): "Check now". Loaded while the module is on. The server checks the whole history,
// which takes some seconds with a long one, and says what it found in the language of the page.
function checkHistory() {
    var button = document.getElementById('audit-check') as HTMLButtonElement, status = document.getElementById('audit-check-status')!, result = document.getElementById('audit-result')!;
    function time(at: string | null) {
        if (!at) return '—';
        var el = document.createElement('time');
        el.dateTime = at; el.textContent = fmtUtc(at, 'datetime');
        return el;
    }
    function put(id: string, ...content: (string | Node)[]): void;
    function put(id: string) {
        var el = document.getElementById(id)!;
        el.replaceChildren.apply(el, Array.prototype.slice.call(arguments, 1));
    }
    button.disabled = true;
    status.className = 'small';
    status.textContent = t('Checking…');
    apiSend('/api/audit/check', {}).then(function (r) { return r.json() as Promise<AuditChecked>; }).then(function (d) {
        var facts = d.facts, last = facts.last;
        put('audit-entries', facts.entries);
        put('audit-size', facts.size);
        put('audit-first', time(facts.first));
        if (last) put('audit-last', t('No. {0}', last.id) + ' · ', time(last.at)); else put('audit-last', '—');
        put('audit-hash', last ? last.hash : '—');
        put('audit-checked', time(d.checkedAt));
        result.classList.toggle('il-note-alarm', !d.sound);
        result.classList.remove('d-none');
        result.firstElementChild!.className = 'bi ' + (d.sound ? 'bi-check-circle' : 'bi-exclamation-triangle');
        result.lastElementChild!.replaceChildren.apply(result.lastElementChild, d.lines.map(function (line) {
            var el = document.createElement('div');
            el.textContent = line;
            return el;
        }));
        // The result stands below; a screen reader hears it here
        status.className = 'visually-hidden';
        status.textContent = d.lines.join(' ');
    }).catch(function (message) {
        status.className = 'small text-danger';
        status.textContent = String(message);
    }).finally(function () { button.disabled = false; });
}
