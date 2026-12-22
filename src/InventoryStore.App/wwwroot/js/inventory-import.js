// The import window of /Inventory, for Admin and Manager.
(function () {
    var MAX_MB = 28;    // The server takes 30,000,000 bytes and cuts the connection above that, which would look like a lost answer
    var form = document.getElementById('importForm'), alertEl = document.getElementById('import-alert');

    // The message stays until the next try, also when the window is closed and opened again: after a lost answer the file
    // may have been imported, and a second import makes every item twice.
    form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (form.elements.csvFile.files[0].size > MAX_MB * 1024 * 1024) showInWindow(alertEl, t('The file is larger than {0} MB.', MAX_MB));
        else sendItemForm(form, 'ImportCsv', alertEl);
    });
}());
