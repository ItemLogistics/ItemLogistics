// The sign-in form: sends the form with fetch and goes where the answer says, or shows the answer's message.
// Loaded by Pages/Auth/Login.cshtml in section Scripts.
document.getElementById('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = document.getElementById('login-btn');
    var errorEl = document.getElementById('login-error');

    btn.disabled = true;
    btn.textContent = t('Signing in…');
    errorEl.classList.add('d-none');

    var body = new URLSearchParams({
        username: document.getElementById('username').value,
        password: document.getElementById('password').value,
        returnUrl: document.getElementById('returnUrl').value,
        stay: document.getElementById('stay').checked ? 'true' : '',
        __RequestVerificationToken: document.getElementById('af-token').value
    });

    try {
        var response = await fetch('/Auth/Login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
            credentials: 'include'
        });

        if (response.ok) {
            var data = await response.json().catch(function () { return {}; });
            window.location.href = data.redirect || '/';
        } else {
            var msg = await response.text();
            errorEl.textContent = msg || t('Login failed. Please try again.');
            errorEl.classList.remove('d-none');
            btn.disabled = false;
            btn.textContent = t('Sign In');
        }
    } catch (err) {
        // Signing in again does no harm, so the plain message is enough.
        errorEl.textContent = navigator.onLine === false ? noConnection() : noServer();
        errorEl.classList.remove('d-none');
        btn.disabled = false;
        btn.textContent = t('Sign In');
    }
});
