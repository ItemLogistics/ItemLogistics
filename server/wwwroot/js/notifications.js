// Settings > Notifications (admins only): the two buttons of the push form, and the card "Email notifications" (#13).
// The card's server is Node (notify/mail-notify-routes.ts) behind the .NET app's sign-in and token check (site.js adds the
// token). It says who gets mails about what; the server makes every check again and says what is wrong. "Send summary
// now" uses the saved settings. Without a mail server there is only the way to its settings.
function testNtfy() {
    var btn = document.getElementById('btn-test-ntfy');
    var res = document.getElementById('ntfy-test-result');
    btn.disabled = true;
    res.textContent = t('Sending…');
    fetch('/api/ntfy/test', { method: 'POST', headers: { 'RequestVerificationToken': document.getElementById('af-token').value } })
        .then(function (r) { return r.json(); })
        .then(function (d) {
            res.textContent = d.ok ? t('✓ Sent (HTTP {0})', d.code) : t('✗ Failed (HTTP {0})', d.code);
            res.className = 'ms-1 small ' + (d.ok ? 'text-success' : 'text-danger');
        })
        .catch(function () { res.textContent = t('✗ Network error'); res.className = 'ms-1 small text-danger'; })
        .finally(function () { btn.disabled = false; });
}

function clearToken() {
    if (!confirm(t('Clear the stored ntfy auth token?'))) return;
    var form = document.createElement('form');
    form.method = 'post';
    form.action = '/Settings?handler=ClearNtfyToken';
    var tok = document.createElement('input');
    tok.type = 'hidden';
    tok.name = '__RequestVerificationToken';
    tok.value = document.getElementById('af-token').value;
    form.appendChild(tok);
    document.body.appendChild(form);
    form.submit();
}

(function () {
    var box = document.getElementById('mail-notify');
    if (!box) return;

    function el(tag, className, text) {
        var e = document.createElement(tag);
        if (className) e.className = className;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    // The empty card; returns its body
    function card() {
        box.textContent = '';
        var c = box.appendChild(el('div', 'card mb-3')), head = c.appendChild(el('div', 'card-header fw-semibold'));
        head.appendChild(el('i', 'bi bi-envelope me-2'));
        head.appendChild(document.createTextNode(t('Email notifications')));
        return c.appendChild(el('div', 'card-body'));
    }

    // role=status is in the page before its text, so a screen reader says it
    function alertIn(parent) {
        var status = parent.appendChild(el('div', ''));
        status.setAttribute('role', 'status');
        return function (kind, message) {
            status.textContent = '';
            if (!message) return;
            var alert = status.appendChild(el('div', 'alert alert-' + kind + ' py-2 small mt-3 mb-0 text-break'));
            fillAlert(alert, message);
        };
    }

    // The answer of a POST as an object; a refusal's sentence is in its "error". 404: the module was switched off since
    function send(path, body) {
        var options = { method: 'POST' };
        if (body) {
            options.headers = { 'Content-Type': 'application/json' };
            options.body = JSON.stringify(body);
        }
        return apiFetch(path, options).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (answer) {
                if (r.ok) return answer;
                throw answer.error || (r.status === 403 ? t('You do not have permission to do that.')
                    : r.status === 400 || r.status === 404 ? t('This page is out of date. Reload it and try again.') : t('Something went wrong ({0}).', r.status));
            });
        });
    }

    function group(form, title) {
        var set = form.appendChild(el('fieldset', 'mb-3'));
        set.appendChild(el('legend', 'form-label fs-6', title));
        return set;
    }

    function tick(parent, id, label, on, more) {
        var row = parent.appendChild(el('div', 'form-check mb-1' + (more === undefined ? ' form-switch' : '')));
        var input = row.appendChild(el('input', 'form-check-input'));
        input.type = 'checkbox';
        input.id = 'mail-notify-' + id;
        input.checked = on;
        var l = row.appendChild(el('label', 'form-check-label', label));
        l.htmlFor = input.id;
        if (more) {
            l.appendChild(document.createTextNode(' '));
            l.appendChild(el('span', 'text-muted small ms-1', more));
        }
        return input;
    }

    function field(form, id, label, input, hint) {
        var row = form.appendChild(el('div', 'mb-3')), l = row.appendChild(el('label', 'form-label', label));
        l.htmlFor = input.id = 'mail-notify-' + id;
        row.appendChild(input);
        var h = row.appendChild(el('div', 'form-text', hint));
        h.id = input.id + '-hint';
        input.setAttribute('aria-describedby', h.id);
        return input;
    }

    function notReady() {
        var body = card(), line = body.appendChild(el('p', 'mb-0', t('Emails need Email Delivery.') + ' '));
        var link = line.appendChild(el('a', '', t('Email Delivery')));
        link.href = '/Settings?tab=modules&section=email';
    }

    function draw(saved, message) {
        if (!saved.ready) return notReady();
        var form = card().appendChild(el('form', ''));
        form.id = 'mail-notify-form';

        var to = group(form, t('Send to'));
        var names = { Admin: t('Admin'), Manager: t('Manager'), Viewer: t('Viewer'), Staff: t('Staff') };
        var roles = saved.roles.map(function (r) {
            return [r.role, tick(to, 'role-' + r.role, names[r.role], r.on, t('{0} of {1} have an email address', r.withAddress, r.people))];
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
            ['lowstock', t('Low stock alert (after consume)')], ['login', t('User login')]].map(function (e) {
            return [e[0], tick(about, e[0], e[1], saved.events[e[0]])];
        });

        var summary = el('select', 'form-select');
        [['off', t('Off')], ['daily', t('Daily at 07:00')], ['weekly', t('Mondays at 07:00')]].forEach(function (o) {
            var option = summary.appendChild(el('option', '', o[1]));
            option.value = o[0];
        });
        summary.value = saved.summary;
        field(form, 'summary', t('Summary'), summary,
            t('Lists low stock, due maintenance and expiring items. Without anything to report no email is sent.'));

        var buttons = form.appendChild(el('div', 'd-flex flex-wrap gap-2 align-items-center'));
        var save = buttons.appendChild(el('button', 'btn btn-primary', t('Save')));
        save.type = 'submit';
        save.id = 'mail-notify-save';
        var now = buttons.appendChild(el('button', 'btn btn-outline-secondary', t('Send summary now')));
        now.type = 'button';
        now.id = 'mail-notify-now';
        var unsaved = buttons.appendChild(el('span', 'small text-muted d-none', t('Save first. The summary uses the saved settings.')));
        unsaved.id = 'mail-notify-unsaved';
        var say = alertIn(form);
        if (saved.last) {
            var last = form.appendChild(el('p', 'small mt-3 mb-0 ' + (saved.last.error ? 'text-danger' : 'text-muted'),
                saved.last.error || t('Last email sent {0}.', fmtUtc(saved.last.at, 'datetime'))));
            last.id = 'mail-notify-last';
        }

        function values() {
            var v = { roles: roles.filter(function (r) { return r[1].checked; }).map(function (r) { return r[0]; }).join(','),
                recipients: recipients.value, summary: summary.value };
            events.forEach(function (e) { v[e[0]] = e[1].checked; });
            return v;
        }
        var before = JSON.stringify(values());
        form.addEventListener('input', function () {
            var changed = JSON.stringify(values()) !== before;
            unsaved.classList.toggle('d-none', !changed);
            now.disabled = changed;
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
            }).then(function () { now.disabled = JSON.stringify(values()) !== before; });
        });
    }

    function load(message) {
        return apiGet('/api/mail/notify').then(function (saved) { draw(saved, message); });
    }

    // site.js (apiFetch, apiGet, fillAlert) comes after the page's body
    function start() {
        if (box.dataset.module !== 'on') return notReady();
        load().catch(function (why) { alertIn(card())('danger', String(why)); });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
}());
