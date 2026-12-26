// The import window of /Inventory, for Admin and Manager.
(function () {
    var MAX_MB = 2;    // as the server (modules/inventory/import-route.ts)
    var form = document.getElementById('importForm') as HTMLFormElement, alertEl = document.getElementById('import-alert')!;

    // Answers with the page that shows the result
    async function importItems() {
        var res = await apiFetch('/api/inventory/import', { method: 'POST', body: new FormData(form) });
        await throwIfFailed(res);
        return '/Inventory?importResult=' + encodeURIComponent((await res.json() as { result: string }).result);
    }

    // The message stays until the next try, also when the window is closed and opened again: after a lost answer the file
    // may have been imported, and a second import makes every item twice.
    form.addEventListener('submit', function (e) {
        e.preventDefault();
        if ((form.elements as HTMLFormControlsCollection & { csvFile: HTMLInputElement }).csvFile.files![0]!.size > MAX_MB * 1024 * 1024) showInWindow(alertEl, t('The file is larger than {0} MB.', MAX_MB));
        else sendFromWindow(form, alertEl, importItems);
    });
}());
