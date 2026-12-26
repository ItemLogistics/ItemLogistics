// The sign-in form (server/src/signin/pages/views.ts, which loads this below it): it is sent by script, so that a refusal is
// shown beside what was typed. After signing in the page goes where the answer says.
(function () {
    const form = document.getElementById('login-form')!, problem = document.getElementById('login-error')!;
    const button = document.getElementById('login-btn') as HTMLButtonElement;
    const input = (id: string) => document.getElementById(id) as HTMLInputElement;

    function wait(on: boolean) {
        button.disabled = on;
        button.textContent = on ? t('Signing in…') : t('Sign In');
        if (on) problem.classList.add('d-none');
    }

    function refuse(message: string) {
        problem.textContent = message;
        problem.classList.remove('d-none');
        wait(false);
    }

    /** The address to go on to; fails with an Error when no answer came, and gives null after a refusal, which is shown. */
    async function signIn() {
        const fields = new URLSearchParams({
            username: input('username').value, password: input('password').value, returnUrl: input('returnUrl').value,
            stay: input('stay').checked ? 'true' : '', __RequestVerificationToken: input('af-token').value,
        });
        const answer = await fetch('/Auth/Login', {
            method: 'POST', credentials: 'include', body: String(fields), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        if (!answer.ok) {
            refuse(await answer.text() || t('Login failed. Please try again.'));
            return null;
        }
        const { redirect } = await answer.json().catch(() => ({})) as { redirect?: string };
        return redirect || '/';
    }

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        wait(true);
        signIn().then((address) => { if (address !== null) location.href = address; },
            // Nothing is lost by signing in once more, so it does not say that the first try may have arrived
            () => refuse(navigator.onLine ? noServer() : noConnection()));
    });
}());
