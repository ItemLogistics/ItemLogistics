// Settings > Number Templates (admins and managers, while the module is on): the window that edits a template. Loaded by the
// Settings page on that tab only.
function openEditNumberTemplate(data: { readonly id: string; readonly next: string }) {
    (document.getElementById('edit-template-id') as HTMLInputElement).value = data.id;
    (document.getElementById('edit-template-next') as HTMLInputElement).value = data.next;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('editNumberTemplateModal')!).show();
}
