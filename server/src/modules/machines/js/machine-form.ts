// A machine without an entry gets one in the step that needs it (#11), once the module is on: a client's machine from "Where to" of
// "Scan several" or from the window of its client, and an own machine by its missing number, from the card of its item. Then it is
// the target of the list (install.js, which comes before this file). For those who may book.
window.machineForm = (function () {
    var FIRST = 20;    // pieces to choose from that are shown at once
    var h = scanListCore.h, icon = scanListCore.icon, forms = 0;

    function button(look: string | undefined, text: string, name?: string | null, more?: ElementAttributes) {
        return h('button', Object.assign({ type: 'button', class: look }, more), name && icon(name + ' me-1'), text);
    }
    function alertBox() { return h('div', { class: 'alert alert-danger py-2 px-3 mb-3 d-none', role: 'alert' }); }
    function say(box: Element, message: unknown) {
        box.classList.remove('d-none');
        fillAlert(box, typeof message === 'string' ? message : t('Action failed.'));
    }
    function disable(all: HTMLButtonElement[], is: boolean) { all.forEach(function (el) { el.disabled = is; }); }

    // The form for a client's machine. set: { look: { btn, chosen, input }, number: what is filled in, note: a line above it, client:
    // { id, name } or null, isFixed: that client and no other, saved(machine), left(): without saving, isGone(): optional, another place was
    // scanned while it was sent, so that a refusal is said in the corner, byHand(): optional, the client was changed by hand }. No Enter sends it: a scanner ends the number with one. A scan
    // into the number or the client stays there, one into the name is a scan like any other
    function clientForm(set: MachineFormSet): MachineFormOpen {
        var look = set.look, id = 'new-machine-' + (++forms), sending: number | null = null, alert = alertBox();
        function field(key: string, own?: boolean) {
            return h('input', Object.assign({ type: 'text', class: look.input, id: id + '-' + key, autocomplete: 'off' }, own && { 'data-own-scans': true }) as ElementAttributes);
        }
        function label(key: string, text: string) { return h('label', { for: id + '-' + key }, text); }
        var name = field('name'), number = field('number', true), who = field('client', true), whoId = h('input', { type: 'hidden' }), list = h('div', { class: 'client-list d-none' });
        var no = button(look.btn, t('Cancel'), null, { 'data-no': true }), go = button(look.chosen, t('Add machine'), 'bi-plus-lg', { 'data-go': true });
        number.setAttribute('maxlength', '100');
        number.value = set.number || '';
        function setClient(client: MachineFormSet['client']) { who.value = client ? client.name || '' : ''; whoId.value = client ? client.id as /* a field writes it as text */ never : ''; }
        setClient(set.client);
        var el = h('div', { class: 'il-cl-machine-form', role: 'group', 'aria-label': t('Add machine') }, set.note && h('p', { class: 'fw-semibold mb-2' }, set.note), alert,
            h('div', { class: 'il-form' }, label('name', t('Name')), name, label('number', t('Number')), number,
                set.isFixed ? null : label('client', t('Client')), set.isFixed ? null : h('div', { class: 'position-relative' }, who, whoId, list)),
            h('div', { class: 'il-cl-machine-do' }, no, go));

        // A scan takes the place of the number that is there
        number.addEventListener('focus', function () { number.select(); });
        number.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); number.select(); } });
        var whoField = set.isFixed ? null : clientField(who, whoId, list, { chosen: set.byHand, failed: function (message) { say(alert, message); } });
        if (!set.isFixed) who.addEventListener('input', set.byHand!);
        no.addEventListener('click', set.left);
        go.addEventListener('click', function () {
            if (sending) return;
            if (!whoId.value) { say(alert, t('Pick a client first')); who.focus(); return; }
            sending = +whoId.value;
            disable([no, go], true);
            alert.classList.add('d-none');
            apiSend('/api/machines/client/add', { clientId: +whoId.value, name: name.value, number: number.value }).then(function (r) { return r.json() as Promise<ClientMachine>; }).then(set.saved, function (message) {
                if (set.isGone && set.isGone()) { showToast(typeof message === 'string' ? message : t('Action failed.'), 'danger'); return; }
                sending = null;
                disable([no, go], false);
                say(alert, message);
                go.focus();
            });
        });
        return {
            el: el,
            focus: function () { name.focus(); },
            // The id of the client the machine is being saved for, else null
            sendsFor: function () { return sending; },
            // Another client was scanned: a reason that named the one before goes
            setClient: function (client) { whoField!.close(); setClient(client); alert.classList.add('d-none'); }
        };
    }

    // "Client's machine" beside "Where to", and its form in the place of that field (scan-list.js). An unknown number scanned or typed
    // there opens it too. While it is open the list cannot be booked: nobody has said yet where it goes. list: { who, whoId, label, person,
    // look, into, byHand(), failed, busy(), target(), set(machine), search(), draw(), rows(), send, changed() }
    function whereTo(list: MachineFormList) {
        var back = partsInto.question(list), form: MachineFormOpen | null = null, shown: ScanTarget | null = null, open = button(list.look.btn + ' px-3', t("Client's machine"), 'bi-pc-display', { 'data-new-machine': true });
        var head = h('div', { class: 'd-flex align-items-center justify-content-between gap-2 mt-2 mb-1' });
        list.label.replaceWith(head);
        list.label.className = 'form-label fs-6 fw-semibold mb-0';
        head.appendChild(list.label);
        head.appendChild(open);
        open.addEventListener('click', function () {
            var text = list.who.value.trim();
            if (list.busy()) { list.failed(list.busy()); return; }
            show(!list.whoId.value && isNumber(text) ? text : '');
        });
        // The number of a machine typed by hand. It is looked up in its turn, as a scan is; typedIn of the list takes the answer
        list.who.addEventListener('keydown', function (e) {
            var text = list.who.value.trim();
            if (e.key !== 'Enter' || e.isComposing || !text || list.whoId.value || list.who.hasAttribute('aria-activedescendant') || list.off?.()) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (list.busy()) { list.failed(list.busy()); return; }
            list.into(partsInto.numbered(text), text);
        });

        function close() {
            form!.el.remove();
            form = null;
            list.person.hidden = false;
        }
        function clientOf(target: ScanTarget | null) { return target && target.clientId ? { id: target.clientId, name: target.person } : null; }
        function isSet(target: ScanTarget | null) { return !!target && !!(target.place || target.machine); }
        // asked: by hand or by a scan: the number is unknown, else the button was pressed
        function show(number: string, asked?: 'typed' | 'scanned') {
            shown = list.target();
            var mine: MachineFormOpen = form = clientForm({ look: list.look, number: number, note: asked ? t("This number is not in the inventory. Is it a client's machine?") : '',
                client: clientOf(shown), byHand: list.byHand, isGone: function () { return form !== mine; },
                saved: function (machine) {
                    // Another place was scanned meanwhile, or a booking waits: that stays
                    if (form !== mine) { showToast(t('Saved.')); return; }
                    list.set(partsInto.target({ machine: machine })!);
                },
                left: function () {
                    close();
                    list.draw();
                    // A name with a digit: "Create" as before, unless a client was scanned instead
                    if (asked === 'typed' && !clientOf(list.target())) { list.who.focus(); list.search(); } else if (asked !== 'scanned') open.focus();
                } });
            list.person.after(form.el);
            list.person.hidden = true;
            list.draw();
            form.focus();
        }
        return {
            isOpen: function () { return !!form || back.isOpen(); },
            // An unknown number (scan-several.js). False if there is another one in the form, or if it is known by now where the list goes
            ask: function (number: string, isTyped: boolean) {
                if (form || isSet(list.target())) return false;
                show(number, isTyped ? 'typed' : 'scanned');
                return true;
            },
            // With the list: a place or a machine that was set meanwhile takes the place of the form. A client scanned meanwhile is the
            // client in it, unless it is being saved for another one
            draw: function () {
                var target = list.target(), client = target !== shown && clientOf(target);
                shown = target;
                back.draw();
                if (form && (isSet(target) || list.off?.() || list.busy() || client && form.sendsFor() && form.sendsFor() !== client.id)) close();
                else if (form && client) form.setClient(client);
                open.classList.toggle('d-none', isSet(target) || !!form || !!list.busy() || !!list.off?.());
            }
        };
    }

    // What looks like a number and not like a name: one word with a digit in it
    function isNumber(text: string) { return /^\S*\d\S*$/.test(text); }
    // A number typed into "Where to" that nobody and nothing has, or null. A client may still have it in the name or the phone number
    function unknown(found: ScanAnswer, code: string) {
        if (found.client || found.location || found.locationGone || found.items.length || (found.machines || []).length || !isNumber(code)) return null;
        return apiGet<ClientRow[]>('/api/clients/search?q=' + encodeURIComponent(code)).then(function (clients) { return clients.length ? null : { unknown: code }; });
    }

    // "Add machine" in the window of a client (client-machines.js): name and number, the client is known. saved(): draws the section again
    function add(clientId: number, saved: () => Promise<unknown>) {
        var el = h('div', { class: 'il-cl-machine', 'data-add': true }), open = button('btn il-btn', t('Add machine'), 'bi-plus-lg');
        function close() { el.replaceChildren(open); }
        open.addEventListener('click', function () {
            var form = clientForm({ look: { btn: 'btn il-btn', chosen: 'btn il-btn il-btn-go', input: 'form-control' }, client: { id: clientId }, isFixed: true,
                left: function () { close(); open.focus(); },
                saved: function () {
                    showToast(t('Saved.'));
                    close();
                    if (el.isConnected) saved().then(function () { if (el.isConnected && !document.activeElement!.closest('.il-cl-machine-form')) open.focus(); });    // else another client is shown
                } });
            el.replaceChildren(form.el);
            form.focus();
        });
        close();
        return el;
    }

    // "Install parts" on the card of a reusable item without a piece: which of its pieces is the machine, or the number of one that has
    // none yet. before: the part of the card it goes before. look: { btn, chosen, input }. saved(): a number was saved
    function card(item: ItemStatus, before: Element, look: MachineLook, saved: () => void) {
        var old = before.parentNode!.querySelector('[data-which]'), el = h('div', { class: 'mt-3', 'data-which': true });
        if (old) old.remove();
        var open = !item.unit && item.itemType === 1 && item.quantity > 0 && partsInto.button(look.btn + ' w-100', function () {
            (open as HTMLButtonElement).disabled = true;
            pieces().then(function (all) { (open as HTMLButtonElement).disabled = false; which(all); }, function (message) { (open as HTMLButtonElement).disabled = false; showToast(message, 'danger'); });
        });
        if (!open) return;
        el.appendChild(open);
        before.before(el);
        if (asked === item.id) open.click();
        asked = null;

        function pieces() {
            return apiGet<UnitList | null>('/api/inventory/units/' + item.id).then(function (units) {
                return (units ? units.pieces : []).filter(function (unit) { return unit.state !== 'removed' && unit.state !== 'lost'; });
            });
        }
        // Not when another item or the list is shown by now
        function isShown() { return el.isConnected && el.getClientRects().length > 0; }

        function which(all: UnitRow[]) {
            var alert = alertBox(), rows = h('div', { class: 'd-grid gap-2' }), id = 'which-machine', sending = false, answers: { recordId?: number; sameOnEvery?: boolean } = {}, asked: string | null = null;
            var number = h('input', { type: 'text', class: look.input, id: id, maxlength: '100', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'data-own-scans': true });
            var question = h('div', { role: 'status' }), no = button(look.btn, t('Cancel'), null, { 'data-no': true }), go = button(look.chosen, partsInto.text(), 'bi-pc-display', { 'data-go': true });
            var another = h('div', { class: 'fw-semibold mt-3 mb-1' }, t('Another one'));
            el.replaceChildren(h('div', { class: 'border rounded p-3', role: 'group', 'aria-label': t('Which machine is it?') }, h('div', { class: 'fw-semibold mb-2' }, t('Which machine is it?')), alert, rows, another,
                h('label', { class: 'form-label mb-1', for: id }, t('Serial or asset number')), number, question, h('div', { class: 'il-cl-machine-do' }, no, go)));
            draw(all, FIRST);
            no.addEventListener('click', function () { el.replaceChildren(open as HTMLButtonElement); (open as HTMLButtonElement).focus(); });
            go.addEventListener('click', send);
            // Typed anew: another question
            number.addEventListener('input', function () { withdraw(); alert.classList.add('d-none'); });
            number.addEventListener('keydown', function (e) {
                if (e.key !== 'Enter' || e.isComposing) return;
                e.preventDefault();
                // Some scanners send two: a question is answered with its buttons only, which never have the cursor by themselves
                if (!e.repeat && !sending && asked !== number.value) send();
                number.select();
            });
            // The next scan is the number; no keyboard of a screen opens until the field is tapped
            number.setAttribute('inputmode', 'none');
            ['pointerdown', 'blur'].forEach(function (left) { number.addEventListener(left, function () { number.removeAttribute('inputmode'); }); });
            number.focus();

            function draw(some: UnitRow[], first: number) {
                all = some;
                another.classList.toggle('d-none', !all.length);
                rows.replaceChildren.apply(rows, all.slice(0, first).map(function (unit) {
                    var row = button(look.btn + ' text-start justify-content-start', '', null, { 'data-piece': unit.id });
                    row.innerHTML = '<b class="text-break">' + escHtml(serialText({ unit: unit })) + '</b> <span>' + unitState(unit) + '</span>' + (unit.record ? ' <span class="text-break">' + escHtml(holderText(unit.record)) + '</span>' : '');
                    row.addEventListener('click', function () { if (!sending) take(unit.id); });
                    return row;
                }));
                if (all.length <= first) return;
                var more = button('btn btn-link px-0 text-start', t('Show all {0}', all.length));
                more.addEventListener('click', function () { draw(all, Infinity); (rows.children[first] as HTMLElement).focus(); });
                rows.appendChild(more);
            }
            function withdraw() {
                answers = {};
                asked = null;
                question.replaceChildren();
                go.disabled = false;
            }
            function wait(is: boolean) {
                sending = is;
                number.readOnly = is;
                disable(Array.from(el.querySelectorAll('button')), is);
            }
            // Somebody else may have numbered or taken one meanwhile
            function failed(message: unknown) {
                withdraw();
                wait(false);
                say(alert, message);
                pieces().then(function (now) { if (!sending) draw(now, Math.max(FIRST, rows.children.length)); }, function () {});
            }

            // The machine is the target, with who has it now
            function take(id: number) {
                wait(true);
                alert.classList.add('d-none');
                return itemStatus(item.id, { id: id }).then(function (found) {
                    var machine = partsInto.target(found);
                    if (!machine) throw t('No item found.');
                    if (isShown()) partsInto.start(machine);
                }).catch(failed);
            }
            function send() {
                var text = number.value.trim(), known = all.find(function (unit) { return unit.serialNumber.toUpperCase() === text.toUpperCase(); });
                if (known) { take(known.id); return; }
                wait(true);
                alert.classList.add('d-none');
                apiFetch('/api/machines/number', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ itemId: item.id, number: text }, answers)) }).then(function (r) {
                    if (r.status !== 409) return Promise.resolve(throwIfFailed(r)).then(function (r) { return r.json() as Promise<UnitName>; }).then(function (unit) {
                        saved();
                        if (!isShown()) showToast(t('Saved.'));
                        return take(unit.id);
                    });
                    return (r.json() as Promise<UnitQuestion>).then(function (q) {
                        if (!q.ask) throw q.error;
                        wait(false);
                        ask(q);
                    });
                }).catch(failed);
            }
            // The same number again with every answer so far
            function ask(q: UnitQuestion) {
                function answer(text: string, more: typeof answers) {
                    var el = button(look.btn, text);
                    el.addEventListener('click', function () { if (sending) return; Object.assign(answers, more); question.replaceChildren(); send(); });
                    return el;
                }
                var not = button(look.btn, t('Do not add'));
                not.addEventListener('click', function () { withdraw(); number.focus(); number.select(); });
                asked = number.value;
                go.disabled = true;
                var choices = q.ask === 'product' ? [answer(t('Add anyway'), { sameOnEvery: true }), not] : q.choices!.map(function (c) {
                    var text = !c.recordId ? t('It was on the shelf') + (c.holder ? ' · ' + c.holder : '') : c.check ? t('It was in check at {0}', c.holder) : t('This is the one from {0}', machineChoice({ machine: c.holder, comesBack: c.comesBack }));
                    return answer(text + (c.quantity > 1 ? ' (x' + c.quantity + ')' : ''), { recordId: c.recordId });
                });
                question.replaceChildren(h('div', { class: 'il-note il-note-alarm mt-2' }, h('div', null, h('p', { class: 'mb-2' }, h('b', { class: 'text-break' }, number.value.trim()), ' ', q.error),
                    choices.reduce(function (box, el) { box.appendChild(el); return box; }, h('div', { class: 'd-flex flex-wrap gap-2' })))));
                question.scrollIntoView({ block: 'nearest' });
            }
        }
    }

    // The same button in the view of an item (inventory-detail.js), while some of its pieces have no number: those that have one have a
    // button of their own there (rows in install.js). The question comes in the scan window, which has the camera and the list
    var asked: number | null = null;    // the item whose card asks at once
    function view(item: ItemDetails) {
        var section = document.getElementById('serials-section')!, old = section.parentNode!.querySelector('[data-into]:not([data-piece] *)');
        if (old) old.remove();
        if (item.itemType !== 'Reusable' || item.quantity <= (item.serials ? item.serials.active : 0)) return;
        var el = partsInto.button('btn il-btn mt-3', function () {
            scanWindowThen!(function () {
                if (scans!.on()) scans!.toggle();
                asked = item.id;
                lookupById!(item.id);
                // The window gives its own field the cursor once it is open, which can be after the question came
                document.getElementById('scannerModal')!.addEventListener('shown.bs.modal', function () {
                    var number = document.querySelector<HTMLInputElement>('#scannerModal [data-which] input');
                    if (number) number.focus();
                }, { once: true });
            });
        });
        if (el) section.after(el);
    }
    // The Terminal has no such view
    if (typeof itemParts !== 'undefined') itemParts.push({ module: 'machines', view: view });

    return { whereTo: whereTo, unknown: unknown, add: add, card: card };
}());
