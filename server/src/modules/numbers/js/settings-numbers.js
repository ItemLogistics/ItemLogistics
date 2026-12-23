// Settings > Number Templates (admins and managers, while the module is on): the window that edits a template. Loaded by the
// Settings page on that tab only.
function openEditNumberTemplate(data) {
    document.getElementById('edit-template-id').value = data.id;
    document.getElementById('edit-template-next').value = data.next;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('editNumberTemplateModal')).show();
}
