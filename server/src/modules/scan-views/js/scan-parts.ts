// The view Parts (#462): parts go into a device (Install), come out of one (Take Out), and the software on that device. A device is a piece with a
// serial number or a client's machine. What a scan is in it is in scan-views.js, what a row does in scan-machines.js and scan-pieces.js.
//
// Install and Take Out are two views of the list with one tile. first(): where that tile leads. While Installed Parts is off only Take Out is left, and
// with Software on the device alone, without a list (isSoftwareOnly). offered(answer): something is installed, so there is something to take out.
//
// Install: the device that is set is the target of the list (scan-list.js). start(): where an empty list goes: into the device that stayed. That is only an
// offer (isOffer in scan-machines.js), as the next scan can be another device, and it ends after 10 minutes without a scan, as a kept client does.
// Take Out: what is in the device is shown, and each part has a button that puts it into the list.
//
// The device is read again whenever the view opens, after a booking and when it is scanned again, as anybody can have done something with it meanwhile (isOld).
//
// take(found): the device, or the one whose parts are shown; null: not now, as rows wait for another one. set(machine): the same without a scan.
window.scanParts = function ({ list, look, page, sound, wait }, tiles, on) {
    const { h, icon, groupsOf } = scanListCore, FIRST = 20, alert = (message: unknown, type = 'danger') => page.alert(typeof message === 'string' ? message : t('Action failed.'), type);
    const mayInstall = window.partsInto !== undefined, mayChange = tiles.some((tile) => tile.dataset.software !== undefined);    // mayInstall: Installed Parts is on; mayChange: the software on a device
    let device: ScanDevice | null = null, isInstalled = false, failed: string | null = null;
    let used = Date.now(), timer: ReturnType<typeof setTimeout> | undefined, readNo = 0, isReading = false;

    const isSide = (view: string | null) => view === 'install' || view === 'takeout';
    const isSoftwareOnly = () => !mayInstall && list.view() === 'install' && list.size() === 0 && list.locked() === '';
    /** The sides there are, and the one that is open, which a list that waits can have brought along */
    const sides = () => (['install', 'takeout'] as const).filter((side) => side === list.view() || mayInstall || (side === 'install' ? mayChange : isInstalled || !mayChange));
    function offered(answer: Pick<ScanViewsOffered, 'installed'>) {
        isInstalled = answer.installed;
        for (const tile of tiles) {
            tile.classList.toggle('d-none', !(mayInstall || mayChange || isInstalled || isSide(list.view())));
            if (!mayInstall && mayChange) tile.querySelector('span')!.textContent = isInstalled ? t('Parts and software') : t('Software');
        }
        draw();
    }

    // ── The device ──
    const machineOf = (found: Found): ScanMachine => (mayInstall ? partsInto!.target(found)! : found.machine
        ? { clientMachineId: found.machine.id, text: scanPieces.title({ name: found.machine.name, unit: { serialNumber: found.machine.number } }), itemId: null, client: null }
        : { unitId: found.unit!.id, text: scanPieces.title(found as FoundItem), itemId: found.id!, client: null });
    const isSame = (machine: ScanMachine) => device !== null && scanMachines.key(device.machine) === scanMachines.key(machine);
    /** What is still being read about it does not count any more. */
    function forget() {
        readNo++;
        isReading = false;
        failed = null;
    }
    /** What is known of it now. Whether its parts stay there was answered about whoever had it then. */
    function renewed(machine: ScanMachine, { text, client, asks }: ScanMachine) {
        if (machine.client?.id !== client?.id) delete machine.comesBack;
        Object.assign(machine, { text, client, asks });
    }
    function put(next: ScanDevice | null) {
        device = next;
        forget();
        used = Date.now();
        if (list.view() !== 'install' || isSoftwareOnly()) list.draw(); else if (next) list.setMachine(next.machine); else list.aim(null);
    }
    /** Reads it again. What is in it or on it can have changed, and it can have gone to a client. */
    async function read() {
        const its = device!, { machine } = its, no = ++readNo;
        isReading = true;
        failed = null;
        delete its.isOld;
        try {
            const found = machine.unitId ? await itemStatus(machine.itemId!, { id: machine.unitId }) : { machine: await apiGet<ClientMachine>(`/api/machines/client/${machine.clientMachineId}`) } as FoundMachine;
            if (no !== readNo || device !== its) return;
            isReading = false;
            if (!found) throw t('No item found.');
            // No device any more; while its booking waits it stays
            if (found.unit && (found.unit.state === 'lost' || found.unit.state === 'removed') && list.locked() === '') { put(null); return; }
            if (found.unit && (found.unit.state === 'lost' || found.unit.state === 'removed')) { its.is = found as FoundItem; return; }
            renewed(machine, machineOf(found));
            its.is = found.machine ?? found as FoundItem;
        } catch (message) {
            if (no !== readNo || device !== its) return;
            isReading = false;
            failed = typeof message === 'string' ? message : t('Action failed.');
        }
        list.draw();
    }
    /** An offer goes after 10 minutes without a scan. Rows that wait keep it: the button that books names it. */
    function expire() {
        clearTimeout(timer);
        const left = used + clientPick.IDLE - Date.now();
        if (!device?.machine.isOffer || list.size() > 0 || list.locked() !== '') return;
        if (left > 0) timer = setTimeout(expire, left); else put(null);
    }
    function set(machine: ScanMachine, is: ScanDevice['is'] = null): boolean {
        const isSet = device !== null && (list.view() !== 'install' || isSoftwareOnly() || !!list.target()?.machine);
        if (isSet && isSame(machine)) {
            // The first scan after a booking was the device itself: it is meant
            if (list.size() === 0) delete device!.machine.isOffer;
            // It can be somewhere else by now. A scan says everything but what is in a client's machine, a card not even that it is up to date
            renewed(device!.machine, machine);
            if (is || !machine.unitId) { forget(); device!.is = is; delete device!.isOld; } else void read();
            list.draw();
            return true;
        }
        if (isSet && list.view() === 'install' && list.size() > 0) return false;
        put({ machine, is });
        return true;
    }

    // ── What is on it and in it ──
    const software = h('div'), inside = h('div');
    let drawnUnit: ItemUnit | null | undefined = null, drawnParts = '', drawnHead = '', isAll = false;
    const canRun = mayChange && window.unitSoftware !== undefined;
    /** Its software is booked at once by its own routes and is never a row. */
    const handlers: UnitSoftwareHandlers = {
        run(_what, send) {
            const its = device, isIts = () => its !== null && isSame(its.machine), lock = (is: boolean) => { for (const button of software.querySelectorAll('button')) button.disabled = is; };
            used = Date.now();
            lock(true);
            send().then((said) => {
                page.alert(said, 'success');
                page.done?.();
                if (!isIts()) return;    // another device is set by now
                software.replaceChildren();    // the form has done its work
                void read();
            }, (message) => { if (isIts()) lock(false); alert(message); });
        },
        scan: on.scan
    };
    function drawSoftware(item: FoundItem | null) {
        const unit = item?.unit;
        // A form in it keeps what was typed while something else is drawn
        if (unit === drawnUnit || unit && drawnUnit && unit.id === drawnUnit.id && software.querySelector('.il-usw-form')) return;
        drawnUnit = unit;
        const card = unit && window.unitSoftware ? unitSoftware!.card(unit, canRun ? handlers : null) : null;
        const none = !card && item && canRun && !mayInstall ? h('div', { class: 'text-muted mt-2' }, item.categoryName
            ? t('Software is not switched on for the category {0} (Settings > Categories).', item.categoryName) : t('{0} has no category, so it cannot have software.', item.name)) : card;
        software.replaceChildren(...none ? [none] : []);
    }

    const linesOf = (parts: MachinePart[], under: string, depth = 0): ScanPartLine[] => parts.flatMap((part) =>
        [{ part, under, depth }, ...part.inside ? linesOf(part.inside, `own ${part.unitId}`, depth + 1) : []]);
    const inList = ({ itemId, unitId }: MachinePart) => list.has({ id: itemId, unit: unitId ? { id: unitId } : null });
    const pending = new Set<MachinePart>();
    /** The list of parts names no record, as a line can stand for several: what the part says about itself does. */
    async function takeOut({ part, under }: ScanPartLine) {
        const its = device!, name = scanPieces.title({ name: part.name, unit: part.unitId ? { serialNumber: part.serialNumber! } : null });
        if (list.locked()) { page.alert(list.locked(), 'warning'); return; }
        used = Date.now();
        pending.add(part);
        wait(1);    // like a scan: the list is not booked without it
        draw();
        try {
            const item = await itemStatus(part.itemId, part.unitId ? { id: part.unitId } : null);
            if (inList(part)) return;
            if (!isSame(its.machine) || list.view() !== 'takeout' || list.locked()) { page.alert(`${name}: ${t('Not taken. Scan it again.')}`, 'warning'); sound('bad'); return; }
            const isIn = (record: ScanGroup | CheckoutRecord) => !!record.installed && scanMachines.key(record.installed) === under;
            const record = !item ? null : part.unitId ? item.unit?.record && isIn(item.unit.record) ? item.unit.record : null
                : groupsOf(item).find((group) => isIn(group) && !!group.installed!.comesBack === !!part.comesBack);
            if (!item || !record) {
                page.alert(t('{0} is not installed.', name), 'warning');
                sound('bad');
                void read();
                return;
            }
            const isTaken = list.add(item, null, { quantity: part.unitId ? 1 : Math.min(part.quantity, record.quantity), recordId: record.id });
            if (isTaken) on.taken(item);
            sound(isTaken ? 'ok' : 'bad');
        } catch (message) { alert(message); } finally {
            pending.delete(part);
            wait(-1);
            draw();
        }
    }
    function drawInside(its: ScanDevice | null) {
        const parts = !its?.is ? [] : 'unit' in its.is ? its.is.unit?.inside ?? [] : (its.is as ClientMachine).inside ?? null;
        const lines = parts && its ? linesOf(parts, scanMachines.key(its.machine)) : [], locked = list.locked() !== '';
        const now = JSON.stringify([its && scanMachines.key(its.machine), !!its?.is, lines.map(({ part }) => [part, inList(part), pending.has(part)]), locked, isAll, isReading && lines.length === 0]);
        if (now === drawnParts) return;
        const focused = document.activeElement as HTMLElement | null, at = focused !== null && inside.contains(focused) ? Number(focused.dataset.part ?? FIRST) : null;
        drawnParts = now;
        if (!its?.is) { inside.replaceChildren(); return; }
        if (lines.length === 0 && isReading) { inside.replaceChildren(h('div', { class: 'text-muted mt-2', role: 'status' }, t('Loading…'))); return; }
        if (lines.length === 0) { inside.replaceChildren(h('div', { class: 'text-muted mt-2' }, t('Nothing is installed in {0}.', its.machine.text))); return; }
        const rows = lines.slice(0, isAll ? undefined : FIRST).map((line, i) => {
            const { part, depth } = line, name = scanPieces.title({ name: part.name, unit: part.unitId ? { serialNumber: part.serialNumber! } : null }), isListed = inList(part);
            const button = part.lost ? null : h('button', { type: 'button', class: look.btn, 'data-part': i, 'aria-label': `${t('Take Out')}: ${name}` }, isListed ? icon('bi-check-lg me-1') : null, t('Take Out'));
            if (button) button.disabled = locked || isListed || pending.has(part);
            button?.addEventListener('click', () => { void takeOut(line); });
            const badge = (tone: string, name: string, text: string) => h('span', { class: `il-st il-st-${tone}` }, icon(name), text);
            return h('li', { class: 'scan-part', style: depth ? `margin-left:${Math.min(depth, 4) * 16}px` : null }, h('div', { class: 'text-break' }, h('span', { class: 'fw-semibold' }, name), part.quantity > 1 ? ` ×${part.quantity}` : null,
                part.lost ? badge('bad', 'bi-x-circle', t('Lost')) : null, part.comesBack ? badge('info', 'bi-arrow-return-left', t('Expected back')) : null), button);
        });
        const more = lines.length > rows.length ? h('button', { type: 'button', class: 'btn btn-link px-0' }, t('Show all {0}', lines.length)) : null;
        more?.addEventListener('click', () => { isAll = true; draw(); });
        inside.replaceChildren(h('div', { class: 'fw-semibold mt-2' }, t('Installed parts')), h('ul', { class: 'scan-inside' }, ...rows), more ?? '');
        // By keyboard it goes on with the next part that can come out
        if (at !== null) { const all = Array.from(inside.querySelectorAll<HTMLButtonElement>('[data-part]')); (all.find((button) => !button.disabled && Number(button.dataset.part) >= at) ?? all.find((button) => !button.disabled) ?? page.field).focus(); }
    }

    // ── The two sides, and the device below them ──
    const sidesBox = h('div', { class: 'scan-sides d-none' }), head = h('div'), box = h('div', { class: 'scan-device d-none' }, head, software, inside);
    function drawSides() {
        const all = sides(), now = list.view();
        sidesBox.classList.toggle('d-none', !isSide(now) || all.length < 2);
        if (!isSide(now) || sidesBox.dataset.sides === `${all} ${now}`) return;
        const had = sidesBox.contains(document.activeElement);
        sidesBox.dataset.sides = `${all} ${now}`;
        sidesBox.setAttribute('role', 'group');
        sidesBox.setAttribute('aria-label', t('Parts'));
        sidesBox.replaceChildren(...all.map((side) => {
            const button = h('button', { type: 'button', class: 'scan-one', 'data-side': side, 'aria-pressed': String(side === now) }, side === 'install' ? mayInstall || !mayChange ? t('Install parts') : t('Software') : t('Take Out'));
            button.addEventListener('click', () => on.open(side));
            return button;
        }));
        if (had) sidesBox.querySelector<HTMLElement>('[aria-pressed="true"]')!.focus();
    }
    function drawHead(its: ScanDevice | null) {
        const now = JSON.stringify([its && scanMachines.title(its.machine), failed, isReading && !its?.is, isSoftwareOnly()]);
        if (now === drawnHead) return;
        drawnHead = now;
        if (!its) { head.replaceChildren(h('div', { class: 'text-muted' }, t('Scan the device'))); return; }
        const off = h('button', { type: 'button', class: look.close, 'data-device-off': true, title: t('Remove'), 'aria-label': `${t('Remove')}: ${its.machine.text}` }, icon('bi-x-lg'));
        off.addEventListener('click', () => { if (list.locked()) page.alert(list.locked(), 'warning'); else { put(null); on.focus(); } });
        const again = failed === null ? null : h('button', { type: 'button', class: look.btn, 'data-device-again': true }, t('Try again'));
        again?.addEventListener('click', () => { void read(); list.draw(); });
        head.replaceChildren(h('div', { class: 'scan-device-name' }, icon('bi-pc-display'), h('div', { class: 'text-break' }, scanMachines.title(its.machine)), off),
            failed === null ? '' : h('div', { class: 'text-danger mt-2', role: 'alert' }, failed), again ?? '', isReading && !its.is ? h('div', { class: 'text-muted mt-2', role: 'status' }, t('Loading…')) : '');
    }
    function draw() {
        const view = list.view(), target = list.target()?.machine ?? null;
        if (isSoftwareOnly()) on.root.dataset.scanAlone = ''; else delete on.root.dataset.scanAlone;
        if (isSide(view)) for (const tile of tiles) tile.classList.remove('d-none');
        drawSides();
        box.classList.toggle('d-none', !isSide(view) || device === null && !target && !isSoftwareOnly());
        if (!isSide(view)) return;
        // Set by a row of the list, or by a booking that was kept
        if (view === 'install' && !isSoftwareOnly() && target !== (device?.machine ?? null)) {
            device = target && { machine: target, is: null };
            forget();
        }
        const its = device;
        if (list.locked() !== '') used = Date.now();
        // A scan says everything of a piece, but of a client's machine only how many parts are in it
        if (its && !isReading && failed === null && (its.isOld || !its.is && (view === 'takeout' || its.machine.unitId))) void read();
        if (its?.machine.isOffer) expire();
        drawHead(its);
        drawSoftware(view === 'install' && its?.is && 'unit' in its.is ? its.is as FoundItem : null);
        drawInside(view === 'takeout' ? its : null);
    }

    // ── The two labels of a box, for a hand scanner. The camera knows them by the time and the picture (sameBox in scan-camera.js) ──
    let last: { id: number; isPiece: boolean; isRow: boolean; view: ScanView | null } | null = null;    // what was read just before, if it was an item. Also typed by hand: a scanner whose Enter comes late looks the same
    function boxOf(found: Found | FoundNothing | null, is: ScanJudged, from: ScanFrom) {
        const was = last, view = list.view(), isRead = !from.camera && !from.chosen, item = found?.id && !found.displayName && !found.contents ? found as FoundItem : null;
        last = item && isRead && item.unit?.state !== 'removed' ? { id: item.id, isPiece: !!item.unit, isRow: is.is === 'row', view } : null;
        if (!last || !was || was.id !== last.id || was.view !== view || was.isPiece === last.isPiece || (was.isPiece ? was : last).isRow) return null;
        last = null;    // this box is done
        return was.isPiece ? 'after' : 'before';
    }

    return {
        boxOf,
        boxes: [sidesBox, box], offered, set, draw, isSoftwareOnly,
        first: () => (mayInstall || mayChange ? 'install' : 'takeout'),
        judge: (view, found) => (isSoftwareOnly() ? scanViews.judgeSoftware(found) : scanViews.judge(view, found, list.target()?.machine)),
        start() {
            if (!mayInstall || list.view() !== 'install') return null;
            forget();
            if (!device || Date.now() - used >= clientPick.IDLE) { device = null; return null; }
            const { comesBack: _, ...machine } = device.machine;    // asked anew
            device = { machine: { ...machine, isOffer: true }, is: device.is, isOld: true };
            return { machine: device.machine };
        },
        scanned() { if (isSide(list.view())) { expire(); used = Date.now(); } },
        take(found) {
            const machine = machineOf(found), wasSame = isSame(machine);
            return !set(machine, found.machine ? null : found as FoundItem) ? null : wasSame ? 'same' : 'new';
        },
        booked() { used = Date.now(); if (isSide(list.view()) && device) { if (!isReading) void read(); draw(); } },
        renew(id) { if (device?.machine.itemId === id) void read(); }
    };
};
