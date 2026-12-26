// The mail settings (Settings > Modules > Email Delivery, admins only; #12): the mail server, the sender, and a test mail.
// The server is ../mail-routes.ts (site.js adds the token). The page never gets the stored password, only whether there
// is one; an empty field keeps it, but not for another server name. The checks here only help with the form: the server
// makes them all again and says what is wrong. The test mail uses the saved settings, so changes not saved yet are named
// beside its button. The sheet below (mail-notify.js) hears of a save and of a test mail that got through.
(function () {
    var box = document.getElementById('mail-settings')!;
    if (!box) return;
    var baseUrl = box.firstElementChild!; // the line about the public base URL, with its link
    var PORTS: Record<string, string> = { starttls: '587', tls: '465', none: '25' };

    function el<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className?: string, text?: string): HTMLElementTagNameMap[Tag] {
        var e = document.createElement(tag);
        if (className) e.className = className;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    // A sheet with its name; "body" is what goes below that
    function sheet(title: string) {
        var c = el('section', 'il-sheet il-set-sheet') as MailSheet;
        c.appendChild(el('div', 'il-grp')).appendChild(el('h2', '', title));
        c.body = c.appendChild(el('div', 'il-set-body'));
        return c;
    }

    // A label and its field in the grid of the form, with an optional line under the field
    function field<Input extends HTMLElement>(grid: Element, id: string, label: string, input: Input, hint?: string): Input {
        var l = grid.appendChild(el('label', '', label)), cell = hint ? grid.appendChild(el('div', '')) : grid;
        l.htmlFor = input.id = 'mail-' + id;
        cell.appendChild(input);
        if (hint) {
            var h = cell.appendChild(el('div', 'form-text', hint));
            h.id = input.id + '-hint';
            input.setAttribute('aria-describedby', h.id);
        }
        return input;
    }

    function text(type: string, value: string, max?: number, placeholder?: string) {
        var input = el('input', 'form-control');
        input.type = type;
        input.value = value;
        if (max) input.maxLength = max;
        if (placeholder) input.placeholder = placeholder;
        return input;
    }

    // role=status is in the page before its text, so a screen reader says it
    function alertIn(parent: Element) {
        var status = parent.appendChild(el('div', ''));
        status.setAttribute('role', 'status');
        return function (kind?: string, message?: string) {
            status.textContent = '';
            if (!message) return;
            var alert = status.appendChild(el('div', 'alert alert-' + kind + ' mt-3 mb-0 text-break'));
            fillAlert(alert, message);
        };
    }

    // The answer of a POST as an object; a refusal's sentence is in its "error". 404: the module was switched off since
    function send(path: string, body: object) {
        return apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
            if (r.status === 403) throw t('You do not have permission to do that.');
            return (r.json() as Promise<MailSettingsAnswer>).catch(function (): MailSettingsAnswer { return {}; }).then(function (answer) {
                if (r.ok) return answer;
                throw answer.error || (r.status === 400 || r.status === 404 ? t('This page is out of date. Reload it and try again.') : t('Something went wrong ({0}).', r.status));
            });
        });
    }

    function draw(saved: MailSettings, message?: string) {
        var smtp = saved.smtp;
        box.textContent = '';
        var settings = box.appendChild(sheet(t('Email Delivery')));
        settings.body.appendChild(el('p', 'il-set-say', t("Sends emails through your own mail server or your provider's: password reset links, notifications and the summary.")));
        var form = settings.body.appendChild(el('form', ''));
        form.id = 'mail-form';
        var grid = form.appendChild(el('div', 'il-form'));

        var host = field(grid, 'host', t('Server'), text('text', smtp.host, 253, 'mail.example.com'));
        host.required = true;
        host.spellcheck = false;
        host.autocapitalize = 'off';
        var security = el('select', 'form-select');
        [['starttls', t('STARTTLS (port 587)')], ['tls', t('TLS (port 465)')], ['none', t('None, only for a relay in your own network')]].forEach(function (o) {
            var option = el('option', '', o[1]);
            option.value = o[0]!;
            security.appendChild(option);
        });
        security.value = smtp.security;
        field(grid, 'security', t('Encryption'), security);
        var port = field(grid, 'port', t('Port'), text('number', String(smtp.port)));
        port.min = '1';
        port.max = '65535';
        port.required = true;
        var user = field(grid, 'user', t('User name (optional)'), text('text', smtp.user, 320), t('Leave the user name empty for a server without a login.'));
        user.autocomplete = 'off';
        user.spellcheck = false;
        user.autocapitalize = 'off';
        var password = field(grid, 'password', t('Password'), text('password', '', 1024),
            t('The password is stored as plain text and is part of every backup. Use an account that can only send.'));
        password.autocomplete = 'new-password';
        var from = field(grid, 'from', t('From address'), text('email', saved.fromAddress, 320, 'no-reply@example.com'));
        from.required = true;
        var name = field(grid, 'name', t('From name') + ' ' + t('(optional)'), text('text', saved.fromName, 200, 'ItemLogistics'));
        baseUrl.classList.remove('d-none');
        grid.appendChild(baseUrl);
        var save = form.appendChild(el('div', 'il-set-go')).appendChild(el('button', 'btn il-btn il-btn-go', t('Save')));
        save.type = 'submit';
        save.id = 'mail-save';
        var say = alertIn(form);

        var test = box.appendChild(sheet(t('Send test email')));
        var testForm = test.body.appendChild(el('form', 'il-set-add'));
        var to = testForm.appendChild(text('email', '', 320, 'you@example.com'));
        to.id = 'mail-to';
        to.required = true;
        to.setAttribute('aria-label', t('Send test email'));
        var go = testForm.appendChild(el('button', 'btn il-btn', t('Send test')));
        go.type = 'submit';
        go.id = 'mail-test';
        var unsaved = testForm.appendChild(el('span', 'small text-muted d-none', t('Save first. The test uses the saved settings.')));
        unsaved.id = 'mail-unsaved';
        var sayTest = alertIn(test.body);

        function values() {
            return { host: host.value.trim(), port: port.valueAsNumber, security: security.value, user: user.value.trim(), password: password.value,
                fromAddress: from.value.trim(), fromName: name.value.trim() };
        }
        var before = JSON.stringify(values());
        // The stored password belongs to the stored server name: with another one it is asked for again
        function changed() {
            var kept = smtp.passwordSet && host.value.trim().toLowerCase() === smtp.host.toLowerCase();
            password.placeholder = kept ? t('•••••••••••••••• (unchanged)') : '';
            password.required = user.value.trim() !== '' && !kept;
            unsaved.classList.toggle('d-none', JSON.stringify(values()) === before);
        }
        form.addEventListener('input', changed);
        security.addEventListener('change', function () {
            var usual = Object.keys(PORTS).some(function (key) { return PORTS[key] === port.value; });
            if (usual) port.value = PORTS[security.value]!;
            changed();
        });
        changed();
        if (message) say('success', message);

        form.addEventListener('submit', function (e) {
            e.preventDefault();
            save.disabled = true;
            say();
            send('/api/mail/settings', values()).then(function () {
                document.dispatchEvent(new Event('mail-server-changed'));
                return load(t('Email settings saved.'));
            }).catch(function (why) {
                save.disabled = false;
                say('danger', String(why));
            });
        });
        testForm.addEventListener('submit', function (e) {
            e.preventDefault();
            go.disabled = true;
            sayTest();
            send('/api/mail/test', { to: to.value }).then(function (answer) {
                sayTest(answer.ok ? 'success' : 'danger', answer.message);
                if (answer.ok) document.dispatchEvent(new Event('mail-server-changed')); // the server counts as reachable again
            }, function (why) {
                sayTest('danger', String(why));
            }).then(function () { go.disabled = false; });
        });
    }

    function load(message?: string) {
        return apiGet<MailSettings>('/api/mail/settings').then(function (saved) { draw(saved, message); });
    }

    // site.js (apiFetch, apiGet, fillAlert) comes after the page's body
    function start() {
        load().catch(function (why) { alertIn(box)('danger', String(why)); });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
}());
