// The machines of a client in the window of the Clients page (#11, GET /api/clients/{id}/machines): the client's own, which are not in
// the inventory, then the pieces of the inventory that are on loan to the client with parts inside, each with what is in it. Without
// either there is nothing, except for "Add machine" while the module is on (modules/machines/js/machine-form.ts). Admin and Manager change and delete one of the client's own in its place, not in a second window.
(function () {
    // box: gets the section. id: the client. on: { mayChange, open(itemId, unit): a part or a lent machine was chosen }.
    // A promise that ends once the section is there
    window.clientMachines = function (box, id, on) {
        return apiGet<ClientMachines>('/api/clients/' + id + '/machines').then(function (found) { draw(box, id, on, found); }, function (message) {
            box.innerHTML = '<p class="text-danger mb-0" role="alert">' + escHtml(message) + '</p>';
        });
    };

    // A machine with a form that was not sent stays as it is, with what was typed: another one was saved or deleted meanwhile
    function draw(box: HTMLElement, id: number, on: ClientMachinesOn, found: ClientMachines) {
        var open: Record<string, HTMLElement> = {}, wanted: Element[] = [], at: ChildNode | null, add = window.machineForm ? box.querySelector('[data-add]') || machineForm!.add(id, function () { return clientMachines(box, id, on); }) : null;
        box.querySelectorAll<HTMLElement>('[data-machine]').forEach(function (row) {
            if (row.querySelector('.il-cl-machine-form:not([data-sent])')) open[row.dataset.machine!] = row;
        });
        if (found.client.length || found.lent.length || add) wanted.push(heading('h3', t('Machines')));
        found.client.forEach(function (machine) { wanted.push(open[machine.id] || own(box, id, on, machine)); });
        if (add) wanted.push(add);
        if (found.lent.length) wanted.push(heading('h4', t('On loan to this client')));
        found.lent.forEach(function (machine) {
            var name = '<button type="button" class="btn btn-link" data-open>' + escHtml(machine.name) + '</button>', row = rowOf(on, machine, name, machine.serialNumber, '');
            row.dataset.lent = machine.unitId as unknown as string;    // it is written as text
            row.querySelector('[data-open]')!.addEventListener('click', function () { on.open(machine.itemId, { id: machine.unitId, serialNumber: machine.serialNumber }); });
            wanted.push(row);
        });
        Array.from(box.childNodes).forEach(function (el) { if (wanted.indexOf(el as Element) < 0) el.remove(); });
        // One that stays is not moved: the cursor may be in it
        at = box.firstChild;
        wanted.forEach(function (el) { if (el === at) at = at!.nextSibling; else box.insertBefore(el, at); });
    }
    function heading(tag: string, text: string) {
        var el = document.createElement(tag);
        el.textContent = text;
        return el;
    }

    // One machine: its name and number, then what is in it. name, buttons: markup
    function rowOf(on: ClientMachinesOn, machine: { inside?: MachinePart[] }, name: string, number: string, buttons: string) {
        var row = document.createElement('div');
        row.className = 'il-cl-machine';
        row.innerHTML = '<div class="il-cl-machine-head"><div><i class="bi bi-pc-display" aria-hidden="true"></i>' + name + ' <span class="text-muted">' +
            escHtml(serialText({ unit: { serialNumber: number } })) + '</span></div>' + buttons + '</div>' +
            (machine.inside!.length ? '' : '<div class="text-muted small">' + t('Nothing is installed.') + '</div>');
        if (machine.inside!.length) row.append(insideList(machine.inside!, { row: 'btn il-btn', open: on.open }));
        return row;
    }

    function own(box: HTMLElement, id: number, on: ClientMachinesOn, machine: ClientMachine) {
        function button(act: string, icon: string, text: string, risk: string) {
            var says = escHtml(text + ': ' + machine.name);
            return '<button type="button" class="btn il-btn il-btn-sq' + risk + '" data-act="' + act + '" title="' + says + '" aria-label="' + says + '"><i class="bi bi-' + icon + '" aria-hidden="true"></i></button>';
        }
        var row = rowOf(on, machine, '<b>' + escHtml(machine.name) + '</b>', machine.number,
            on.mayChange ? button('edit', 'pencil', t('Edit machine'), '') + button('delete', 'trash', t('Delete'), ' il-btn-risk') : '');
        row.dataset.machine = machine.id as unknown as string;    // it is written as text
        if (!on.mayChange) return row;
        var head = row.firstChild!;
        row.querySelector<HTMLButtonElement>('[data-act=edit]')!.addEventListener('click', edit);
        row.querySelector<HTMLButtonElement>('[data-act=delete]')!.addEventListener('click', function () { ask(this, deleteForm); });

        // The form shows what is stored now, not when the window was opened: saving writes all of it
        function edit(this: HTMLButtonElement) {
            var button = this;
            button.disabled = true;
            apiFetch('/api/machines/client/' + machine.id).then(function (r) {
                if (r.status === 404) throw t('This machine no longer exists.');
                return throwIfFailed(r);
            }).then(function (r) { return r.json() as Promise<ClientMachine>; }).then(function (now) {
                button.disabled = false;
                if (!head.isConnected) return;
                machine = now;
                ask(button, editForm);
            }, function (message) {
                button.disabled = false;
                showToast(message, 'danger');
                button.focus();
            });
        }

        // The form takes the place of the head until it was sent or left
        function ask(button: HTMLButtonElement, make: (form: HTMLElement) => ClientMachineSend) {
            var form = document.createElement('div'), send = make(form), alert = document.createElement('div'), sending = false;
            form.className = 'il-cl-machine-form';
            form.setAttribute('role', 'group');
            form.setAttribute('aria-label', button.title);
            alert.className = 'alert alert-danger py-2 px-3 mb-3 d-none';
            alert.setAttribute('role', 'alert');
            form.prepend(alert);
            function failed(message: unknown) {
                alert.classList.remove('d-none');
                fillAlert(alert, message);
            }
            var buttons = form.querySelectorAll<HTMLButtonElement>('[data-no], [data-go]'), go = form.querySelector<HTMLButtonElement>('[data-go]')!;
            send.failed = failed;
            form.querySelector('[data-no]')!.addEventListener('click', function () { form.replaceWith(head); button.focus(); });
            go.addEventListener('click', function () {
                var body = sending ? null : send.body();
                if (!body) return;
                sending = true;
                buttons.forEach(function (el) { el.disabled = true; });
                alert.classList.add('d-none');
                apiSend(send.url, body).then<unknown, void>(function () {
                    showToast(send.done);
                    form.dataset.sent = '';
                    // Another client is shown by now
                    return box.isConnected && clientMachines(box, id, on).then(function () {
                        // The cursor was in the form, unless it is in that of another machine by now. In the window Escape closes it, as before
                        if (!document.activeElement!.closest('.il-cl-machine-form')) (box.querySelector<HTMLElement>('[data-machine="' + machine.id + '"] [data-act=edit]') || box.closest<HTMLElement>('.modal'))!.focus();
                    });
                }, function (message) {
                    sending = false;
                    buttons.forEach(function (el) { el.disabled = false; });
                    failed(message);
                    go.focus();
                });
            });
            head.replaceWith(form);
            (form.querySelector('input') || form.querySelector<HTMLElement>('[data-no]'))!.focus();
        }
        function footer(icon: string, text: string, risk: string) {
            return '<div class="il-cl-machine-do"><button type="button" class="btn il-btn" data-no>' + t('Cancel') + '</button>' +
                '<button type="button" class="btn il-btn ' + risk + '" data-go><i class="bi bi-' + icon + '" aria-hidden="true"></i>' + text + '</button></div>';
        }

        function deleteForm(form: HTMLElement) {
            form.innerHTML = '<p class="il-cl-question mb-2">' + escHtml(t('Delete the machine {0}?', machine.name)) + '</p>' + footer('trash', t('Delete'), 'il-btn-risk');
            return { url: '/api/machines/client/delete', done: t('Machine deleted.'), body: function () { return { id: machine.id }; } };
        }
        // No Enter sends it: a scanner ends the number with one
        function editForm(form: HTMLElement) {
            var field = 'client-machine-' + machine.id;
            form.innerHTML = '<div class="il-form">' +
                '<label for="' + field + '-name">' + t('Name') + '</label><input type="text" class="form-control" id="' + field + '-name" autocomplete="off">' +
                '<label for="' + field + '-number">' + t('Number') + '</label><input type="text" class="form-control" id="' + field + '-number" maxlength="100" autocomplete="off">' +
                '<label for="' + field + '-client">' + t('Client') + '</label><div class="position-relative"><input type="text" class="form-control" id="' + field + '-client" autocomplete="off">' +
                '<input type="hidden"><div class="client-list d-none"></div></div></div>' + footer('floppy', t('Save'), 'il-btn-go');
            var fields = form.querySelectorAll('input'), name = fields[0]!, number = fields[1]!, who = fields[2]!, whoId = fields[3]!;
            var send: ClientMachineSend = { url: '/api/machines/client/change', done: t('Saved.'), body: function () {
                if (whoId.value) return { id: machine.id, clientId: +whoId.value, name: name.value, number: number.value };
                send.failed!(t('Pick a client first'));
                who.focus();
                return null;
            } };
            name.value = machine.name;
            number.value = machine.number;
            who.value = machine.client!.name;
            whoId.value = machine.client!.id as unknown as string;    // it is written as text
            // A scan takes the place of the number that is there
            number.addEventListener('focus', function () { number.select(); });
            number.addEventListener('keydown', function (e) { if (e.key === 'Enter') number.select(); });
            clientField(who, whoId, form.querySelector<HTMLElement>('.client-list')!, { failed: function (message) { send.failed!(message); } });
            return send;
        }
        return row;
    }
}());
