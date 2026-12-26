// Settings > Users (admins only): the window that edits a user, and the question before a user is suspended or
// reactivated. Loaded by the Settings page on that tab only.

for (const button of document.querySelectorAll<HTMLElement>('.js-edit-user')) button.addEventListener('click', () => openUserWindow(button.dataset));

// The button of a row has the values of its user (server/src/modules/settings/users-view.ts)
function openUserWindow({ id, username, firstname, lastname, email, role, active }: DOMStringMap): void {
    const values = { editUserId: id, editFirstName: firstname, editLastName: lastname, editEmail: email, editRole: role };
    for (const [field, value] of Object.entries(values)) (document.getElementById(field) as HTMLInputElement | HTMLSelectElement).value = value!;
    (document.getElementById('editIsActive') as HTMLInputElement).checked = active === 'true';
    document.getElementById('editModalUsername')!.textContent = username!;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('editUserModal')!).show();
}

for (const form of document.querySelectorAll<HTMLFormElement>('.js-suspend-user')) form.addEventListener('submit', (e) => {
    const { name, active } = form.dataset;
    if (!confirm(active === 'true' ? t('Suspend {0}? They will be unable to log in.', name) : t('Reactivate {0}?', name))) e.preventDefault();
});
