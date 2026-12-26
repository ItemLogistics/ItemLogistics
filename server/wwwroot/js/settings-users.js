// Settings > Users (admins only): the window that edits a user, and the question before a user is suspended or
// reactivated. Loaded by the Settings page on that tab only.
function openUserWindow(btn) {
    const d = btn.dataset;
    document.getElementById('editUserId').value = d.id;
    document.getElementById('editModalUsername').textContent = d.username;
    document.getElementById('editFirstName').value = d.firstname;
    document.getElementById('editLastName').value = d.lastname;
    document.getElementById('editEmail').value = d.email;
    document.getElementById('editRole').value = d.role;
    document.getElementById('editIsActive').checked = d.active === 'true';
    new bootstrap.Modal(document.getElementById('editUserModal')).show();
}

document.querySelectorAll('.js-edit-user').forEach(function (btn) {
    btn.addEventListener('click', function () { openUserWindow(btn); });
});

document.querySelectorAll('.js-suspend-user').forEach(function (form) {
    form.addEventListener('submit', function (e) {
        var question = form.dataset.active === 'true' ? t('Suspend {0}? They will be unable to log in.', form.dataset.name)
            : t('Reactivate {0}?', form.dataset.name);
        if (!confirm(question)) e.preventDefault();
    });
});
