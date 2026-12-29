// The sheet "Email notifications" (Settings > Modules > Email Delivery, admins only; #13), below the mail server. The server
// is ../mail-notify-routes.ts (site.js adds the token). It says who gets mails about what; the server makes every
// check again and says what is wrong. "Send summary now" uses the saved settings. Without a mail server it only says so, and
// draws the form once one is saved above it (mail-settings.js, the event mail-server-changed).
(function () {
    var box = document.getElementById('mail-notify')!;
    if (!box) return;
    var changed = function () { return false; }; // whether the form holds what is not saved yet

    function el<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className?: string, text?: string): HTMLElementTagNameMap[Tag] {
        var e = document.createElement(tag);
        if (className) e.className = className;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    // The empty sheet; returns its body
    function sheet() {
        box.textContent = '';
        var c = box.appendChild(el('section', 'il-sheet il-set-sheet'));
        c.appendChild(el('div', 'il-grp')).appendChild(el('h2', '', t('Email notifications')));
        return c.appendChild(el('div', 'il-set-body'));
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
    function send(path: string, body?: object) {
        var options: RequestInit = { method: 'POST' };
        if (body) {
            options.headers = { 'Content-Type': 'application/json' };
            options.body = JSON.stringify(body);
        }
        return apiFetch(path, options).then(function (r) {
            return (r.json() as Promise<MailNotifyAnswer>).catch(function (): MailNotifyAnswer { return {}; }).then(function (answer) {
                if (r.ok) return answer;
                throw answer.error || (r.status === 403 ? t('You do not have permission to do that.')
                    : r.status === 400 || r.status === 404 ? t('This page is out of date. Reload it and try again.') : t('Something went wrong ({0}).', r.status));
            });
        });
    }

    function group(form: Element, title: string) {
        var set = form.appendChild(el('fieldset', ''));
        set.appendChild(el('legend', '', title));
        return set;
    }

    function tick(parent: Element, id: string, label: string, on: boolean, more?: string) {
        var row = parent.appendChild(el('div', 'form-check' + (more === undefined ? ' form-switch' : '')));
        var input = row.appendChild(el('input', 'form-check-input'));
        input.type = 'checkbox';
        input.id = 'mail-notify-' + id;
        input.checked = on;
        var l = row.appendChild(el('label', 'form-check-label', label));
        l.htmlFor = input.id;
        if (more) {
            l.appendChild(document.createTextNode(' '));
            l.appendChild(el('small', '', more));
        }
        return input;
    }

    function field(form: Element, id: string, label: string, input: HTMLElement, hint: string) {
        var grid = form.appendChild(el('div', 'il-form')), l = grid.appendChild(el('label', '', label)), row = grid.appendChild(el('div', ''));
        l.htmlFor = input.id = 'mail-notify-' + id;
        row.appendChild(input);
        var h = row.appendChild(el('div', 'form-text', hint));
        h.id = input.id + '-hint';
        input.setAttribute('aria-describedby', h.id);
        return input;
    }

    function notReady() {
        sheet().appendChild(el('p', 'mb-0', t('Email is not set up yet.')));
    }

    // How the last mail did, as the form's last line
    function drawLast(form: Element, last: MailSent | null) {
        var old = document.getElementById('mail-notify-last');
        if (old) old.remove();
        if (!last) return;
        form.appendChild(el('p', 'small mt-3 mb-0 ' + (last.error ? 'text-danger' : 'text-muted'),
            last.error || t('Last email sent {0}.', fmtUtc(last.at, 'datetime')))).id = 'mail-notify-last';
    }

    function draw(saved: MailNotify, message?: string) {
        if (!saved.ready) return notReady();
        var form = sheet().appendChild(el('form', ''));
        form.id = 'mail-notify-form';

        var to = group(form, t('Send to'));
        var names: Record<string, string> = { Admin: t('Admin'), Manager: t('Manager'), Viewer: t('Viewer'), Staff: t('Staff') };
        var roles = saved.roles.map(function (r): [string, HTMLInputElement] {
            return [r.role, tick(to, 'role-' + r.role, names[r.role]!, r.on, t('{0} of {1} have an email address', r.withAddress, r.people))];
        });
        var recipients = el('input', 'form-control');
        recipients.type = 'text';
        recipients.maxLength = 8000;
        recipients.value = saved.recipients;
        recipients.readOnly = saved.recipientsLocked;
        recipients.spellcheck = false;
        recipients.autocapitalize = 'off';
        recipients.autocomplete = 'off';
        field(form, 'recipients', t('More addresses'), recipients,
            saved.recipientsLocked ? t('Only the system administrator can change these addresses.') : t('Separate several addresses with commas.'));

        var about = group(form, t('Events'));
        var events = [['checkout', t('Item checked out')], ['checkin', t('Item returned (checked in)')], ['lost', t('Item marked lost')],
            ['lowstock', t('Low stock alert (after consume)')], ['login', t('User login')], ['software', t('Software or licence due')]].filter(function (e) {
            return e[0]! in saved.events; // software only while its module is on
        }).map(function (e): [string, HTMLInputElement] {
            return [e[0]!, tick(about, e[0]!, e[1]!, saved.events[e[0]!]!)];
        });

        var summary = el('select', 'form-select');
        [['off', t('Off')], ['daily', t('Daily at 07:00')], ['weekly', t('Mondays at 07:00')]].forEach(function (o) {
            var option = summary.appendChild(el('option', '', o[1]));
            option.value = o[0]!;
        });
        summary.value = saved.summary;
        field(form, 'summary', t('Summary'), summary, window.modules?.software
            ? t('Lists low stock, due maintenance, expiring items, and software and licences. Without anything to report no email is sent.')
            : t('Lists low stock, due maintenance and expiring items. Without anything to report no email is sent.'));

        var buttons = form.appendChild(el('div', 'il-set-go'));
        var save = buttons.appendChild(el('button', 'btn il-btn il-btn-go', t('Save')));
        save.type = 'submit';
        save.id = 'mail-notify-save';
        var now = buttons.appendChild(el('button', 'btn il-btn', t('Send summary now')));
        now.type = 'button';
        now.id = 'mail-notify-now';
        var unsaved = buttons.appendChild(el('span', 'small text-muted d-none', t('Save first. The summary uses the saved settings.')));
        unsaved.id = 'mail-notify-unsaved';
        var say = alertIn(form);
        drawLast(form, saved.last);

        function values() {
            var v: Record<string, string | boolean> = { roles: roles.filter(function (r) { return r[1].checked; }).map(function (r) { return r[0]; }).join(','),
                recipients: recipients.value, summary: summary.value };
            events.forEach(function (e) { v[e[0]] = e[1].checked; });
            return v;
        }
        var before = JSON.stringify(values());
        changed = function () { return JSON.stringify(values()) !== before; };
        form.addEventListener('input', function () {
            unsaved.classList.toggle('d-none', !changed());
            now.disabled = changed();
        });
        if (message) say('success', message);

        form.addEventListener('submit', function (e) {
            e.preventDefault();
            save.disabled = true;
            say();
            send('/api/mail/notify', values()).then(function () {
                return load(t('Notification settings saved.'));
            }).catch(function (why) {
                save.disabled = false;
                say('danger', String(why));
            });
        });
        now.addEventListener('click', function () {
            now.disabled = true;
            say();
            send('/api/mail/summary').then(function (answer) {
                say(answer.sent ? 'success' : 'info', answer.sent
                    ? tn(answer.sent, 'Summary queued for {0} address.', 'Summary queued for {0} addresses.') : t('Nothing to report.'));
            }, function (why) {
                say('danger', String(why));
            }).then(function () { now.disabled = changed(); });
        });
    }

    function load(message?: string) {
        return apiGet<MailNotify>('/api/mail/notify').then(function (saved) { draw(saved, message); });
    }

    // site.js (apiFetch, apiGet, fillAlert) comes after the page's body
    function start() {
        load().catch(function (why) { alertIn(sheet())('danger', String(why)); });
    }
    // Another mail server, or a test mail that got through: whether mail is set up, and how the last mail did. What is not
    // saved yet stays
    document.addEventListener('mail-server-changed', function () {
        apiGet<MailNotify>('/api/mail/notify').then(function (saved) {
            if (changed()) drawLast(document.getElementById('mail-notify-form')!, saved.last);
            else draw(saved);
        }).catch(function () { });
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
}());
